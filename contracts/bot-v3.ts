import { z } from "zod";
import { botV3Hash } from "./bot-v3-hash.ts";

// Independent protocol: never widen bot/1 or bot/2 to accept these messages.
const chips = z.number().int().min(0).max(1_000_000);
const count = z.number().int().nonnegative();
const ms = z.number().finite().nonnegative();
const sha = z.string().regex(/^[0-9a-f]{64}$/);
const id = z.string().min(1).max(128);
const card = z.string().regex(/^[2-9TJQKA][cdhs]$/);
const seat = z.number().int().min(0).max(5);
const street = z.number().int().min(0).max(3);
export const computeProfiles = {
  fast: { endToEndMs: 500, processTreeMemoryMiB: 512 },
  standard: { endToEndMs: 2000, processTreeMemoryMiB: 1024 },
  deep: { endToEndMs: 8000, processTreeMemoryMiB: 2048 },
} as const;
const provider = z.enum(["hu-equilibrium/1", "sixmax-equilibrium/1"]);
const binding = z
  .object({
    requestId: z.string().uuid(),
    sessionId: z.string().uuid(),
    handId: z.string().uuid(),
    revision: count,
    sequence: count.max(300),
    generation: count,
  })
  .strict();
export const policyActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fold") }).strict(),
  z.object({ kind: z.literal("check") }).strict(),
  z.object({ kind: z.literal("call"), amount: chips.positive() }).strict(),
  z.object({ kind: z.literal("raise"), raiseTo: chips.positive() }).strict(),
]);
const legalSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fold") }).strict(),
  z.object({ kind: z.literal("check") }).strict(),
  z.object({ kind: z.literal("call"), amount: chips.positive() }).strict(),
  z
    .object({
      kind: z.literal("raise"),
      minRaiseTo: chips.positive(),
      maxRaiseTo: chips.positive(),
    })
    .strict(),
]);
const budgetSchema = z
  .object({
    profile: z.enum(["fast", "standard", "deep"]),
    issuedAtUnixMs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    deadlineAtUnixMs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    endToEndMs: z.number().int().positive().max(8000),
    processTreeMemoryMiB: z.number().int().positive().max(2048),
    activeSearchSlots: z.literal(1),
  })
  .strict();
const publicStateSchema = z
  .object({
    originPlayers: z.union([z.literal(2), z.literal(6)]),
    mode: z.enum(["fixed-stack", "hu-sng"]),
    actor: seat,
    dealerSeat: seat,
    street,
    board: z.array(card).max(5),
    smallBlind: chips.positive(),
    bigBlind: chips.min(2),
    ante: z.literal(0),
    rake: z.literal("zero"),
    handIndex: count.positive(),
    // All arrays retain physical seats, including folded players.
    startingStacks: z.array(chips.positive()).min(2).max(6),
    stacks: z.array(chips).min(2).max(6),
    streetBets: z.array(chips).min(2).max(6),
    totalContributions: z.array(chips).min(2).max(6),
    active: z.array(z.boolean()).min(2).max(6),
    raiseRights: z.array(z.boolean()).min(2).max(6),
    lastFullRaiseIncrement: chips.positive(),
    pot: chips, // Includes all current bets; excludes already returned chips.
    history: z
      .array(
        z.discriminatedUnion("kind", [
          z
            .object({
              kind: z.literal("action"),
              actor: seat,
              street,
              action: policyActionSchema,
            })
            .strict(),
          z
            .object({
              kind: z.literal("deal"),
              street,
              cards: z.array(card).min(1).max(3),
            })
            .strict(),
          z
            .object({
              kind: z.literal("refund"),
              actor: seat,
              street,
              amount: chips.positive(),
            })
            .strict(),
        ]),
      )
      .max(300),
    sng: z
      .object({
        scheduleId: z.literal("hu-ten-hands/1"),
        level: count.positive(),
        handsUntilNextLevel: count.max(9),
        totalChips: z.literal(20000),
      })
      .strict()
      .nullable(),
  })
  .strict();
export const botV3RequestSchema = binding
  .extend({
    contract: z.literal("riverline-bot/3"),
    type: z.literal("decide"),
    provider,
    policyReleaseSha256: sha,
    registrationSha256: sha,
    publicState: publicStateSchema,
    ownCards: z.array(card).length(2),
    legal: z.array(legalSchema).min(1).max(4),
    // Hashes use canonical sorted-key JSON, UTF-8, SHA256 (runtime/store.ts).
    publicStateSha256: sha,
    decisionInputSha256: sha,
    random: z
      .object({
        algorithm: z.literal("sha256-counter/1"),
        seed: id,
        counter: count,
      })
      .strict(),
    budget: budgetSchema,
  })
  .strict()
  .superRefine((v, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    const s = v.publicState,
      n = s.originPlayers;
    const arrays = [
      s.startingStacks,
      s.stacks,
      s.streetBets,
      s.totalContributions,
      s.active,
      s.raiseRights,
    ];
    if (
      arrays.some((a) => a.length !== n) ||
      s.actor >= n ||
      s.dealerSeat >= n
    ) {
      fail("physical-seat dimensions");
      return;
    }
    if (
      !s.active[s.actor] ||
      !s.stacks[s.actor] ||
      s.active.filter(Boolean).length < 2
    )
      fail("actor must be live and able to act");
    if (v.provider !== (n === 2 ? "hu-equilibrium/1" : "sixmax-equilibrium/1"))
      fail("sixmax-to-HU retains sixmax provider");
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    if (
      sum(s.startingStacks) !== sum(s.stacks) + s.pot ||
      sum(s.totalContributions) !== s.pot ||
      s.startingStacks.some(
        (a, i) => a !== s.stacks[i] + s.totalContributions[i],
      ) ||
      s.streetBets.some((a, i) => a > s.totalContributions[i])
    )
      fail("chip ledger conservation");
    const allCards = [...s.board, ...v.ownCards];
    if (
      s.board.length !== [0, 3, 4, 5][s.street] ||
      new Set(allCards).size !== allCards.length
    )
      fail("card identity or street");
    if (s.smallBlind * 2 !== s.bigBlind) fail("nominal blinds must be 1:2");
    if (s.lastFullRaiseIncrement < s.bigBlind)
      fail("full raise increment cannot be smaller than nominal BB");
    const dealCards: string[] = [];
    let previousStreet = 0;
    for (const event of s.history) {
      if (
        event.street < previousStreet ||
        event.street > s.street ||
        ("actor" in event && event.actor >= n)
      )
        fail("public history order or actor");
      previousStreet = event.street;
      if (event.kind === "deal") {
        if (
          event.street !==
            (dealCards.length === 0 ? 1 : dealCards.length - 1) ||
          event.cards.length !== (event.street === 1 ? 3 : 1)
        )
          fail("deal sequence");
        dealCards.push(...event.cards);
      } else if (event.street !== [0, 0, 0, 1, 2, 3][dealCards.length])
        fail("action before public deal");
    }
    if (dealCards.join() !== s.board.join())
      fail("history must contain exactly current board");
    if (s.mode === "hu-sng") {
      const level = Math.floor((s.handIndex - 1) / 10) + 1;
      const blinds = [
        100, 150, 200, 300, 400, 600, 800, 1200, 1600, 2400, 3200, 4800, 6400,
        9600, 12800, 20000,
      ];
      if (
        n !== 2 ||
        !s.sng ||
        s.sng.level !== level ||
        s.sng.handsUntilNextLevel !== 9 - ((s.handIndex - 1) % 10) ||
        s.bigBlind !== blinds[Math.min(level - 1, blinds.length - 1)] ||
        sum(s.startingStacks) !== 20000
      )
        fail("SNG clock or chips");
    } else if (s.sng !== null) fail("fixed-stack cannot carry SNG clock");
    const cfg = computeProfiles[v.budget.profile];
    if (
      v.budget.endToEndMs !== cfg.endToEndMs ||
      v.budget.processTreeMemoryMiB !== cfg.processTreeMemoryMiB ||
      v.budget.deadlineAtUnixMs - v.budget.issuedAtUnixMs !== cfg.endToEndMs
    )
      fail("budget profile mismatch");
    if (new Set(v.legal.map((a) => a.kind)).size !== v.legal.length)
      fail("duplicate legal action");
    const highest = Math.max(...s.streetBets),
      actorBet = s.streetBets[s.actor];
    const call = Math.min(s.stacks[s.actor], Math.max(0, highest - actorBet));
    const minimumRaiseTo = Math.min(
      highest + s.lastFullRaiseIncrement,
      actorBet + s.stacks[s.actor],
    );
    for (const a of v.legal) {
      if (a.kind === "call" && (call === 0 || a.amount !== call))
        fail("call must be effective incremental cost");
      if (a.kind === "check" && call !== 0) fail("cannot check facing a price");
      if (a.kind === "fold" && call === 0) fail("fold only facing a price");
      if (
        a.kind === "raise" &&
        (!s.raiseRights[s.actor] ||
          a.minRaiseTo !== minimumRaiseTo ||
          a.minRaiseTo <= highest ||
          a.minRaiseTo > a.maxRaiseTo ||
          a.maxRaiseTo > actorBet + s.stacks[s.actor] ||
          !s.active.some(
            (active, i) => active && i !== s.actor && s.stacks[i] > 0,
          ))
      )
        fail("raise-to boundary");
    }
    if (
      call > 0
        ? !v.legal.some((a) => a.kind === "call") ||
          !v.legal.some((a) => a.kind === "fold")
        : !v.legal.some((a) => a.kind === "check")
    )
      fail("missing mandatory legal action");
  });
export type BotV3Request = z.infer<typeof botV3RequestSchema>;
export type PolicyAction = z.infer<typeof policyActionSchema>;

export function botV3DrawForRequest(r: BotV3Request) {
  const digest = botV3Hash([
    r.provider,
    r.policyReleaseSha256,
    r.sessionId,
    r.handId,
    r.sequence,
    r.random.seed,
    r.random.counter,
  ]);
  return Number(BigInt(`0x${digest.slice(0, 14)}`) >> 3n) / 2 ** 53;
}

const policyIdentitySchema = z
  .object({
    sourceSha256: sha,
    engineSha256: sha,
    policyReleaseSha256: sha,
    treeSha256: sha,
    rangeStateSha256: sha,
    boundarySha256: sha.nullable(),
    valueModelSha256: sha.nullable(),
    utility: z.literal("current-hand-chip-ev/1"),
    coverageManifestSha256: sha,
    registrationSha256: sha,
  })
  .strict();
const qualitySchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("hu-certified-bound"),
      domainSha256: sha,
      // NashConv/2, normalized by the nominal current BB, never pot or initial BB.
      exploitabilityUpperBoundBb: ms.max(0.01),
      errorBudgetUpperBoundBb: ms.max(0.005),
      compositionCertified: z.literal(true),
      certificateSha256: sha,
    })
    .strict(),
  z
    .object({
      kind: z.literal("sixmax-empirical"),
      domainSha256: sha,
      deviationUpperConfidenceBb: ms.max(0.02),
      certificateSha256: sha,
      releaseGateSha256: sha,
    })
    .strict(),
  z.object({ kind: z.literal("rule-determined") }).strict(),
]);
const usageSchema = z
  .object({
    elapsedMs: ms,
    queueMs: ms,
    serializationMs: ms,
    searchMs: ms,
    validationMs: ms,
    processTreePeakRssBytes: count,
    iterations: count,
    cache: z.enum(["miss", "cold-hit", "warm-hit", "not-applicable"]),
  })
  .strict();
const evidenceSchema = z
  .object({
    publicStateSha256: sha,
    decisionInputSha256: sha,
    identity: policyIdentitySchema,
    origin: z.enum(["pack", "cache", "resolve", "only-legal"]),
    quality: qualitySchema,
    usage: usageSchema,
    random: z
      .object({ algorithm: z.literal("sha256-counter/1"), counter: count })
      .strict(),
  })
  .strict();
const distributionEntry = z
  .object({
    action: policyActionSchema,
    probability: z.number().finite().min(0).max(1),
  })
  .strict();
const pauseReason = z.enum([
  "coverage-missing",
  "off-tree",
  "quality-insufficient",
  "budget-exhausted",
  "memory-limit",
  "artifact-invalid",
  "not-ready",
  "cancelled",
  "internal-error",
]);
export const botV3ResultSchema = z.discriminatedUnion("status", [
  binding
    .extend({
      contract: z.literal("riverline-bot/3"),
      type: z.literal("result"),
      provider,
      status: z.literal("action"),
      action: policyActionSchema,
      distribution: z.array(distributionEntry).min(1).max(128),
      evidence: evidenceSchema,
    })
    .strict(),
  binding
    .extend({
      contract: z.literal("riverline-bot/3"),
      type: z.literal("result"),
      provider,
      status: z.literal("paused"),
      reason: pauseReason,
      detail: z.string().max(240),
      publicStateSha256: sha,
      decisionInputSha256: sha,
      usage: usageSchema,
    })
    .strict(),
]);
export type BotV3Result = z.infer<typeof botV3ResultSchema>;
export const botV3CancelSchema = binding
  .extend({
    contract: z.literal("riverline-bot/3"),
    type: z.literal("cancel"),
    reason: z.enum(["user", "superseded", "deadline", "shutdown"]),
  })
  .strict();
export const botV3CancelAckSchema = binding
  .extend({
    contract: z.literal("riverline-bot/3"),
    type: z.literal("cancel-ack"),
    outcome: z.enum(["cancelled", "already-finished", "unknown-request"]),
    releasedSearchSlot: z.boolean(),
  })
  .strict();

function sameAction(a: PolicyAction, b: PolicyAction) {
  return (
    a.kind === b.kind &&
    (a.kind === "raise"
      ? b.kind === "raise" && a.raiseTo === b.raiseTo
      : a.kind === "call"
        ? b.kind === "call" && a.amount === b.amount
        : true)
  );
}
export function sampleBotV3Action(
  request: BotV3Request,
  distribution: { action: PolicyAction; probability: number }[],
) {
  const order = { fold: 0, check: 1, call: 2, raise: 3 };
  const sorted = [...distribution].sort(
    (a, b) =>
      order[a.action.kind] - order[b.action.kind] ||
      (a.action.kind === "raise" && b.action.kind === "raise"
        ? a.action.raiseTo - b.action.raiseTo
        : 0),
  );
  const total = sorted.reduce((sum, a) => sum + a.probability, 0),
    target = botV3DrawForRequest(request) * total;
  let cumulative = 0;
  for (const item of sorted) {
    cumulative += item.probability;
    if (target < cumulative) return item.action;
  }
  throw Error("empty executable distribution");
}
export function actionIsLegal(request: BotV3Request, action: PolicyAction) {
  return request.legal.some(
    (a) =>
      a.kind === action.kind &&
      (a.kind === "raise"
        ? action.kind === "raise" &&
          action.raiseTo >= a.minRaiseTo &&
          action.raiseTo <= a.maxRaiseTo
        : a.kind === "call"
          ? action.kind === "call" && action.amount === a.amount
          : true),
  );
}
/** Cross-message gate for future supervisors. This does NOT register a provider or submit an action.
 * elapsedAtReceiptMs must come from the supervisor's monotonic clock, including queue and validation.
 * Revocation/cancellation generations and certificate trust are owned by that supervisor (N06).
 */
export function validateBotV3Result(
  requestInput: unknown,
  resultInput: unknown,
  elapsedAtReceiptMs: number,
  cancelled = false,
): BotV3Result {
  const request = botV3RequestSchema.parse(requestInput),
    result = botV3ResultSchema.parse(resultInput);
  const { publicStateSha256, decisionInputSha256, ...payload } = request;
  if (
    publicStateSha256 !== botV3Hash(request.publicState) ||
    decisionInputSha256 !== botV3Hash(payload)
  )
    throw Error("input hash mismatch");
  if (!Number.isFinite(elapsedAtReceiptMs) || elapsedAtReceiptMs < 0)
    throw Error("invalid supervisor clock");
  for (const key of [
    "requestId",
    "sessionId",
    "handId",
    "revision",
    "sequence",
    "generation",
    "provider",
  ] as const)
    if (request[key] !== result[key]) throw Error("stale result binding");
  const e = result.status === "action" ? result.evidence : result;
  if (
    e.publicStateSha256 !== request.publicStateSha256 ||
    e.decisionInputSha256 !== request.decisionInputSha256
  )
    throw Error("result input mismatch");
  if (result.status === "paused") return result;
  if (cancelled || elapsedAtReceiptMs >= request.budget.endToEndMs)
    throw Error("cancelled or late action");
  const { evidence, distribution } = result;
  if (
    evidence.identity.policyReleaseSha256 !== request.policyReleaseSha256 ||
    evidence.identity.registrationSha256 !== request.registrationSha256
  )
    throw Error("policy identity mismatch");
  if (
    evidence.usage.elapsedMs > elapsedAtReceiptMs ||
    evidence.usage.processTreePeakRssBytes >
      request.budget.processTreeMemoryMiB * 1048576 ||
    evidence.usage.queueMs +
      evidence.usage.serializationMs +
      evidence.usage.searchMs +
      evidence.usage.validationMs >
      evidence.usage.elapsedMs + 1e-6
  )
    throw Error("invalid resource accounting");
  if (evidence.random.counter !== request.random.counter)
    throw Error("random counter mismatch");
  const only = request.legal.length === 1 && request.legal[0].kind !== "raise";
  if (evidence.origin === "only-legal") {
    if (
      !only ||
      evidence.quality.kind !== "rule-determined" ||
      distribution.length !== 1 ||
      distribution[0].probability !== 1
    )
      throw Error("not rule-determined");
  } else if (
    evidence.quality.kind === "rule-determined" ||
    evidence.quality.kind !==
      (request.publicState.originPlayers === 2
        ? "hu-certified-bound"
        : "sixmax-empirical")
  )
    throw Error("wrong quality domain");
  if (
    evidence.origin === "resolve" &&
    (evidence.usage.iterations === 0 || !evidence.identity.boundarySha256)
  )
    throw Error("resolve requires iterations and boundary identity");
  if (
    evidence.quality.kind === "hu-certified-bound" &&
    evidence.quality.errorBudgetUpperBoundBb >
      evidence.quality.exploitabilityUpperBoundBb
  )
    throw Error("error budget must be included in total certified bound");
  if (
    Math.abs(distribution.reduce((sum, a) => sum + a.probability, 0) - 1) >
      1e-9 ||
    distribution.some(
      (a, i) =>
        !actionIsLegal(request, a.action) ||
        distribution.slice(0, i).some((b) => sameAction(a.action, b.action)),
    ) ||
    !distribution.some(
      (a) => a.probability > 0 && sameAction(a.action, result.action),
    )
  )
    throw Error("invalid executable distribution");
  if (!sameAction(sampleBotV3Action(request, distribution), result.action))
    throw Error("action differs from registered random draw");
  return result;
}

export const botV3JsonSchemas = {
  request: botV3RequestSchema,
  result: botV3ResultSchema,
  cancel: botV3CancelSchema,
  "cancel-ack": botV3CancelAckSchema,
};

export const policyCoverageSchema = z
  .object({
    contract: z.literal("riverline-policy-coverage/1"),
    provider,
    status: z.enum(["candidate", "qualified"]),
    policyReleaseSha256: sha,
    sourceSha256: sha,
    engineSha256: sha,
    rules: z
      .object({
        originPlayers: z.union([z.literal(2), z.literal(6)]),
        modes: z
          .array(z.enum(["fixed-stack", "hu-sng"]))
          .min(1)
          .max(2),
        rake: z.literal("zero"),
        ante: z.literal(0),
        utility: z.literal("current-hand-chip-ev/1"),
      })
      .strict(),
    // Exact integer chips plus nominal BB; this is a domain declaration, not permission to round.
    depthDomain: z
      .object({
        minChips: chips.positive(),
        maxChips: chips.positive(),
        minBigBlind: chips.min(2),
        maxBigBlind: chips.min(2),
        gridBb: z
          .array(z.number().finite().positive().max(10000))
          .min(1)
          .max(128),
        betweenGrid: z.enum([
          "qualified-interpolation",
          "constrained-resolve",
          "unsupported",
        ]),
        shortBlind: z.enum(["exact-model", "unsupported"]),
      })
      .strict(),
    streets: z.array(street).min(1).max(4),
    offTree: z.enum(["exact-prefix-constrained-resolve", "unsupported"]),
    foldedPlayerCorrelation: z.enum([
      "not-applicable-native-hu",
      "modelled-and-qualified",
      "unqualified",
    ]),
    numericalCertificateSha256: sha.nullable(),
    strengthCertificateSha256: sha.nullable(),
    resourceCertificateSha256: sha.nullable(),
    missingQualifiedAction: z.literal("pause"),
    legacyCoreCallsAllowed: z.literal(0),
  })
  .strict()
  .superRefine((v, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (v.rules.originPlayers !== (v.provider === "hu-equilibrium/1" ? 2 : 6))
      fail("provider origin mismatch");
    if (
      v.depthDomain.minChips > v.depthDomain.maxChips ||
      v.depthDomain.minBigBlind > v.depthDomain.maxBigBlind ||
      new Set(v.streets).size !== v.streets.length ||
      new Set(v.depthDomain.gridBb).size !== v.depthDomain.gridBb.length
    )
      fail("invalid coverage domain");
    if (v.rules.originPlayers === 6 && v.rules.modes.includes("hu-sng"))
      fail("HU SNG is native HU only");
    if (
      v.status === "qualified" &&
      (!v.numericalCertificateSha256 ||
        !v.strengthCertificateSha256 ||
        !v.resourceCertificateSha256 ||
        v.foldedPlayerCorrelation !==
          (v.rules.originPlayers === 2
            ? "not-applicable-native-hu"
            : "modelled-and-qualified"))
    )
      fail(
        "qualification requires numerical, strength, resource and origin-specific certificates",
      );
  });
