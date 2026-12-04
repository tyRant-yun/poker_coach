import { z } from "zod";
const card = z.string().regex(/^[2-9TJQKA][cdhs]$/);
const chips = z.number().int().nonnegative().max(1000000);
export const botRequestSchema = z
  .object({
    contract: z.enum(["riverline-bot/1", "riverline-bot/2"]),
    requestId: z.string().uuid(),
    handId: z.string().uuid(),
    sessionId: z.string().uuid(),
    revision: z.number().int().nonnegative(),
    sequence: z.number().int().min(0).max(300),
    playerId: z.string().min(1).max(100),
    originPlayers: z.union([z.literal(2), z.literal(6)]),
    actor: z.number().int().min(0).max(5),
    dealerSeat: z.number().int().min(0).max(5),
    street: z.number().int().min(0).max(3),
    ownCards: z.array(card).length(2),
    board: z.array(card).max(5),
    stacks: z.array(chips).min(2).max(6),
    startingStacks: z.array(chips.positive()).min(2).max(6).optional(),
    bets: z.array(chips).min(2).max(6),
    active: z.array(z.boolean()).min(2).max(6),
    pot: chips,
    smallBlind: z.number().int().positive().max(10000),
    bigBlind: z.number().int().min(2).max(20000),
    handIndex: z.number().int().positive(),
    history: z
      .array(
        z
          .object({
            actor: z.number().int().min(0).max(5),
            kind: z.enum(["fold", "check", "call", "raise"]),
            amount: chips.optional(),
            street: z.number().int().min(0).max(3),
          })
          .strict(),
      )
      .max(300),
    legal: z
      .array(
        z
          .object({
            kind: z.enum(["fold", "check", "call", "raise"]),
            amount: chips.optional(),
            min: chips.optional(),
            max: chips.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(4),
    seed: z.string().min(1).max(128),
    budgetMs: z.number().int().min(1).max(1000),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (
      v.smallBlind * 2 !== v.bigBlind ||
      (v.contract === "riverline-bot/1" && v.bigBlind !== 100)
    )
      ctx.addIssue({
        code: "custom",
        message: "盲注必须为1:2，旧v1合同保持50/100",
      });
    if (
      v.contract === "riverline-bot/1"
        ? v.startingStacks !== undefined
        : !v.startingStacks || v.startingStacks.length !== v.originPlayers
    )
      ctx.addIssue({
        code: "custom",
        message: "Bot v2需要真实起始筹码，v1保持原合同",
      });
    if (
      v.contract === "riverline-bot/2" &&
      v.startingStacks &&
      v.startingStacks.reduce((sum, value) => sum + value, 0) !==
        v.stacks.reduce((sum, value) => sum + value, 0) + v.pot
    )
      ctx.addIssue({ code: "custom", message: "起始筹码与公开账本不一致" });
    if (
      [v.stacks.length, v.bets.length, v.active.length].some(
        (n) => n !== v.originPlayers,
      ) ||
      v.actor >= v.originPlayers ||
      v.dealerSeat >= v.originPlayers ||
      v.history.some((e) => e.actor >= v.originPlayers) ||
      new Set([...v.ownCards, ...v.board]).size !==
        v.ownCards.length + v.board.length ||
      v.board.length !== [0, 3, 4, 5][v.street]
    )
      ctx.addIssue({ code: "custom", message: "观察维度/牌面/位置不一致" });
    if (
      new Set(v.legal.map((a) => a.kind)).size !== v.legal.length ||
      v.legal.some((a) =>
        a.kind === "raise"
          ? a.min === undefined || a.max === undefined || a.min > a.max
          : a.min !== undefined ||
            a.max !== undefined ||
            (a.kind === "call" && a.amount === undefined),
      )
    )
      ctx.addIssue({ code: "custom", message: "合法动作边界不一致" });
  });
export type BotRequest = z.infer<typeof botRequestSchema>;
const legacyBotReplySchema = z
  .object({
    requestId: z.string().uuid(),
    handId: z.string().uuid(),
    revision: z.number().int().nonnegative(),
    sequence: z.number().int().nonnegative(),
    source: z.enum(["hu-v2.2.2-experimental", "sixmax-reference/0.2"]),
    action: z
      .object({
        kind: z.enum(["fold", "check", "call", "raise"]),
        amount: chips.optional(),
      })
      .strict(),
    elapsedMs: z.number().finite().nonnegative(),
    fallback: z.string().max(120).nullable(),
  })
  .strict();
const sha = z.string().regex(/^[0-9a-f]{64}$/);
export const referencePolicySchema = z
  .object({
    origin: z.enum(["cfr-preflop", "frozen-core", "legal-safe"]),
    blueprintId: z.enum(["old-limp", "new-no-rake"]),
    blueprintSha256: sha,
    treeHash: sha,
    sourceSha256: sha,
    nodeOffset: z.number().int().min(0).max(536870912).nullable(),
    coreFallback: z.string().nullable(),
  })
  .strict();
const referenceReplySchema = legacyBotReplySchema
  .extend({
    source: z.literal("hu-cfr-reference/0.1"),
    fallback: z.string().max(240).nullable(),
    policy: referencePolicySchema,
    switchPoint: z
      .object({
        sequence: z.number().int().nonnegative(),
        street: z.number().int().min(0).max(3),
        reason: z.string(),
      })
      .strict()
      .nullable(),
  })
  .strict();
const sngReferenceReplySchema = referenceReplySchema
  .extend({
    source: z.literal("hu-cfr-reference/0.4"),
    guard: z
      .object({
        status: z.string(),
        cached: z.boolean().optional(),
        triggered: z.boolean(),
        complete: z.boolean(),
        canLose: z.boolean().nullable(),
        opponentCombosChecked: z.number().int().min(0).max(1326),
        minEquity: z.number().min(0).max(1).nullable(),
        lowerBoundCentibb: z.number().int().nullable(),
        cache: z
          .object({
            entries: z.number().int().nonnegative(),
            accountedBytes: z.number().int().nonnegative(),
            maxEntries: z.number().int().positive(),
            maxBytes: z.number().int().positive(),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();
const priceReferenceReplySchema = sngReferenceReplySchema
  .extend({
    source: z.literal("hu-cfr-reference/0.5"),
    priceProtection: z
      .object({
        status: z.enum([
          "not-applicable",
          "base-not-fold",
          "core-fault",
          "price-qualified",
          "price-not-qualified",
        ]),
        applied: z.boolean(),
        modelId: z.string(),
        modelSha256: sha,
        equityEstimate: z.number().min(0).max(1).nullable(),
        equityLowerBound: z.number().min(0).max(1).nullable(),
        requiredEquity: z.number().min(0).max(1).nullable(),
        contestablePot: chips.nullable(),
        effectiveCall: chips.nullable(),
        samples: z.number().int().positive().nullable(),
      })
      .strict(),
  })
  .strict();
export const botReplySchema = z.union([
  legacyBotReplySchema,
  referenceReplySchema,
  sngReferenceReplySchema,
  priceReferenceReplySchema,
]);
export type BotReply = z.infer<typeof botReplySchema>;
