import { createHash, randomUUID } from "node:crypto";
import type { BotRequest } from "../../contracts/bot.ts";
import type { GameAction, RuleView } from "../../src/modules/play/domain.ts";
import type { ReviewInput } from "../../src/modules/play/review.ts";
import type { ReferenceIdentity } from "../../src/modules/play/seating.ts";
import { BotRegistry } from "../bots/registry.ts";
import { Rules } from "./rules.ts";

const MODEL =
  "pokerkit-0.7.8-policy-rollout/2;finite-menu;context-sized-menu;effective-stack-boundary;decision-chipEV;paired-common-samples;empirical-policy-frequency;normal-95%-CI";
const CARDS = [..."23456789TJQKA"].flatMap((r) =>
  [..."cdhs"].map((s) => r + s),
);
const digest = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
function uuid(v: unknown) {
  const h = digest(v);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
function random(seed: string) {
  let state = parseInt(seed.slice(0, 8), 16) || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}
const label = (a: Pick<GameAction, "kind" | "amount">) =>
  a.kind === "raise" ? `Raise ${a.amount}` : a.kind;
function standardError(values: number[]) {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(
    values.reduce((sum, v) => sum + (v - mean) ** 2, 0) /
      (values.length - 1) /
      values.length,
  );
}

/** Public raise-to amounts. Facing a raise requires pot-relative reraises, not opening sizes. */
export function preflopCandidateAmounts(input: ReviewInput) {
  const s = input.snapshot,
    raise = s.legal.find((a) => a.kind === "raise");
  if (!raise) return [];
  const other = 1 - s.hero;
  const effectiveMax = Math.min(raise.max!, s.stacks[other] + s.bets[other]);
  const call = s.legal.find((a) => a.kind === "call")?.amount ?? 0;
  const raised = s.events.some((a) => a.kind === "raise");
  const targets = raised
    ? [0.5, 0.75, 1, 1.5, 2].map(
        (f) => s.bets[s.hero] + call + Math.round((s.pot + call) * f),
      )
    : [2, 2.5, 3, 4].map((f) => Math.round(f * (s.sng?.bigBlind ?? 100)));
  const amounts = [
    raise.min!,
    ...targets.map((a) => Math.min(effectiveMax, Math.max(raise.min!, a))),
    effectiveMax,
    ...(input.chosen.kind === "raise" ? [input.chosen.amount!] : []),
  ];
  return [...new Set(amounts)]
    .filter((a) => Number.isInteger(a) && a >= raise.min! && a <= raise.max!)
    .sort((a, b) => a - b);
}

/** Fixed-policy counterfactual estimates, not source-cache EV or equilibrium EV.
 * Each complete sample uses one resampled hidden deal for every candidate.
 * Empirical frequency counts exact policy actions; a finite menu can omit policy sizes.
 */
export async function evaluatePreflopActions(options: {
  input: ReviewInput;
  opponentWeights: Record<string, number>;
  provider: string;
  reference?: ReferenceIdentity;
  samples?: number;
  maxSeconds?: number;
  cancelled?: () => boolean;
}) {
  const { input, provider, reference } = options,
    s = input.snapshot;
  const requested = options.samples ?? 32,
    maxSeconds = options.maxSeconds ?? 30;
  if (
    !Number.isInteger(requested) ||
    requested < 16 ||
    requested > 4096 ||
    !Number.isFinite(maxSeconds) ||
    maxSeconds <= 0 ||
    maxSeconds > 600
  )
    throw Error("rollout-invalid-budget: samples 16..4096, seconds (0,600]");
  if (
    s.players !== 2 ||
    s.street !== 0 ||
    s.board.length ||
    s.complete ||
    s.actor !== s.hero ||
    input.chosen.actor !== s.hero ||
    s.active.filter(Boolean).length !== 2 ||
    s.heroCards.length !== 2 ||
    new Set(s.heroCards).size !== 2 ||
    s.heroCards.some((c) => !CARDS.includes(c))
  )
    throw Error(
      "rollout-unsupported: requires a live heads-up preflop Hero decision",
    );
  const dealer = s.session?.dealerSeat ?? 1;
  if (![0, 1].includes(dealer) || ![0, 1].includes(s.hero))
    throw Error("rollout-invalid-seats");
  const ruleToPhysical = [1 - dealer, dealer];
  const hero = ruleToPhysical.indexOf(s.hero),
    opponent = 1 - hero;
  const startingPhysical = s.sng?.startingStacks ?? [
    100 * (s.stackBb ?? 100),
    100 * (s.stackBb ?? 100),
  ];
  const stacks = ruleToPhysical.map((p) => startingPhysical[p]);
  const bigBlind = s.sng?.bigBlind ?? 100,
    smallBlind = s.sng?.smallBlind ?? 50;
  const prefix: GameAction[] = s.events.map((e) => {
    if (e.street !== 0 || ![0, 1].includes(e.actor))
      throw Error("rollout-invalid-public-prefix");
    return {
      actor: ruleToPhysical.indexOf(e.actor),
      kind: e.kind,
      ...(e.kind === "raise" ? { amount: e.amount } : {}),
    };
  });
  // Merge reversed combo spellings before sampling; no real opponent/revealed cards are read.
  const weights = new Map<string, number>();
  for (const [combo, w] of Object.entries(options.opponentWeights)) {
    const cards = [combo.slice(0, 2), combo.slice(2, 4)];
    if (
      combo.length !== 4 ||
      cards.some((c) => !CARDS.includes(c)) ||
      cards[0] === cards[1] ||
      !Number.isFinite(w) ||
      w < 0
    )
      throw Error("rollout-invalid-opponent-range");
    if (!w || cards.some((c) => s.heroCards.includes(c))) continue;
    cards.sort((a, b) => CARDS.indexOf(a) - CARDS.indexOf(b));
    const key = cards.join("");
    weights.set(key, (weights.get(key) ?? 0) + w);
  }
  const range = [...weights.entries()].sort(([a], [b]) => a.localeCompare(b));
  const totalWeight = range.reduce((sum, [, w]) => sum + w, 0);
  if (!Number.isFinite(totalWeight) || totalWeight <= 0)
    throw Error("rollout-zero-compatible-opponent-range");
  const menu: GameAction[] = s.legal
    .filter((a) => a.kind !== "raise")
    .map((a) => ({ actor: hero, kind: a.kind }));
  const raise = s.legal.find((a) => a.kind === "raise");
  if (raise) {
    const amounts = preflopCandidateAmounts(input);
    menu.push(
      ...amounts.map((amount) => ({
        actor: hero,
        kind: "raise" as const,
        amount,
      })),
    );
  }
  const chosenIndex = menu.findIndex((a) => label(a) === label(input.chosen));
  if (chosenIndex < 0) throw Error("rollout-chosen-action-outside-legal-menu");
  const sourceHash = digest({
    model: MODEL,
    provider,
    reference: reference ?? null,
    range,
    heroCards: s.heroCards,
    hero,
    dealer,
    stacks,
    bigBlind,
    smallBlind,
    prefix,
    menu,
    chosenIndex,
    samples: requested,
  });
  const rules = new Rules(),
    bots = new BotRegistry();
  const started = performance.now(),
    deadline = started + maxSeconds * 1000;
  const values: number[][] = menu.map(() => []),
    frequencies = menu.map(() => 0),
    responses = menu.map(() => ({
      fold: 0,
      call: 0,
      check: 0,
      raise: 0,
      none: 0,
    }));
  let completed = 0;
  const checkCancelled = () => {
    if (options.cancelled?.()) throw Error("rollout-cancelled");
  };
  const timeout = Symbol("rollout-timeout");
  const check = () => {
    checkCancelled();
    if (performance.now() >= deadline) throw timeout;
  };
  const physical = <T>(v: T[]) => [
    v[ruleToPhysical.indexOf(0)],
    v[ruleToPhysical.indexOf(1)],
  ];
  try {
    checkCancelled();
    for (let sample = 0; sample < requested; sample++) {
      try {
        check();
        const seed = digest([sourceHash, sample]),
          rng = random(seed);
        let ticket = rng() * totalWeight,
          combo = range[range.length - 1][0];
        for (const [c, w] of range) {
          ticket -= w;
          if (ticket < 0) {
            combo = c;
            break;
          }
        }
        const holes: string[][] = [];
        holes[hero] = [...s.heroCards];
        holes[opponent] = [combo.slice(0, 2), combo.slice(2, 4)];
        const rest = CARDS.filter((c) => !holes.flat().includes(c));
        for (let i = rest.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          [rest[i], rest[j]] = [rest[j], rest[i]];
        }
        const deck = [...holes[0], ...holes[1], ...rest],
          handId = uuid([sourceHash, sample, "hand"]);
        const replay = (actions: GameAction[]) =>
          rules.replay({
            players: 2,
            deck,
            actions,
            stacks,
            smallBlind,
            bigBlind,
          });
        const root = await replay(prefix);
        if (
          root.complete ||
          root.actor !== hero ||
          root.street !== 0 ||
          root.board.length ||
          root.pot !== s.pot ||
          root.stacks.some((v, p) => v !== s.stacks[ruleToPhysical[p]]) ||
          root.bets.some((v, p) => v !== s.bets[ruleToPhysical[p]]) ||
          JSON.stringify(root.legal) !== JSON.stringify(s.legal)
        )
          throw Error("rollout-public-prefix-ledger-mismatch");
        const decide = async (state: RuleView, branch: string) => {
          check();
          const actor = state.actor!;
          const request: BotRequest = {
            contract: "riverline-bot/2",
            requestId: randomUUID(),
            handId,
            sessionId: uuid([sourceHash, sample, branch]),
            revision: 0,
            sequence: state.events.length,
            playerId: `rollout-${ruleToPhysical[actor]}`,
            originPlayers: 2,
            actor: ruleToPhysical[actor],
            dealerSeat: dealer,
            street: state.street,
            ownCards: [...state.holes[actor]],
            board: [...state.board],
            stacks: physical(state.stacks),
            startingStacks: [...startingPhysical],
            bets: physical(state.bets),
            active: physical(state.active),
            pot: state.pot,
            smallBlind,
            bigBlind,
            handIndex: s.session?.handIndex ?? s.number,
            history: state.events.map((e) => ({
              ...e,
              actor: ruleToPhysical[e.actor],
            })),
            legal: state.legal,
            seed: digest([
              seed,
              actor,
              state.street,
              state.events.filter(
                (e) => e.street === state.street && e.actor === actor,
              ).length,
            ]),
            budgetMs: 300,
          };
          const reply = await bots.decide(provider, request, reference);
          if (reply.executed !== provider)
            throw Error(
              `rollout-provider-failed: ${reply.fallback ?? reply.executed}`,
            );
          return { actor, ...reply.action };
        };
        const proposed = await decide(root, "frequency");
        const matched = menu.findIndex((a) => label(a) === label(proposed));
        const row: number[] = [];
        const firstReplies: (GameAction["kind"] | "none")[] = [];
        for (let branch = 0; branch < menu.length; branch++) {
          check();
          const actions = [...prefix, menu[branch]];
          let state = await replay(actions);
          let firstReply: GameAction["kind"] | "none" = "none";
          while (!state.complete) {
            if (actions.length >= 200) throw Error("rollout-action-limit");
            const action = await decide(state, `branch-${branch}`);
            if (
              actions.length === prefix.length + 1 &&
              state.actor === opponent
            )
              firstReply = action.kind;
            actions.push(action);
            state = await replay(actions);
          }
          if (
            state.stacks.reduce((a, b) => a + b, 0) !==
            stacks.reduce((a, b) => a + b, 0)
          )
            throw Error("rollout-terminal-chip-conservation");
          row.push((state.stacks[hero] - root.stacks[hero]) / bigBlind);
          firstReplies.push(firstReply);
        }
        // Commit only a complete common sample. Timeout/cancellation never keeps a partial row.
        checkCancelled();
        row.forEach((v, i) => values[i].push(v));
        firstReplies.forEach((kind, i) => responses[i][kind]++);
        if (matched >= 0) frequencies[matched]++;
        completed++;
      } catch (e) {
        if (e === timeout) break;
        throw e;
      }
    }
    checkCancelled();
    if (completed < 16)
      throw Error(`rollout-insufficient-complete-samples: ${completed}/16`);
    const actions = menu.map((a, i) => ({
      action: label(a),
      evBb: values[i].reduce((a, b) => a + b, 0) / completed,
      standardErrorBb: standardError(values[i]),
      frequency: frequencies[i] / completed,
      opponentResponses: { ...responses[i], samples: completed },
      ...(a.kind === "raise" &&
      a.amount! >=
        Math.min(
          s.stacks[s.hero] + s.bets[s.hero],
          s.stacks[1 - s.hero] + s.bets[1 - s.hero],
        )
        ? {
            boundary:
              a.amount! >= s.stacks[s.hero] + s.bets[s.hero]
                ? ("all-in" as const)
                : ("effective-all-in" as const),
          }
        : {}),
    }));
    const best = actions.reduce(
      (b, a, i) => (a.evBb > actions[b].evBb ? i : b),
      0,
    );
    const estimateBb = actions[best].evBb - actions[chosenIndex].evBb;
    // Simultaneous Bonferroni-normal interval across the finite candidate set
    // protects the reported comparison when the best action is selected on these samples.
    const alpha = 0.05 / Math.max(1, menu.length - 1);
    // Conservative normal quantile bound: P(|Z|>=z) <= 2 exp(-z²/2).
    const z = Math.sqrt(2 * Math.log(2 / alpha));
    const intervals = values.map((row) => {
      const differences = row.map((v, i) => v - values[chosenIndex][i]);
      const mean = differences.reduce((a, b) => a + b, 0) / completed;
      const margin = z * standardError(differences);
      return [mean - margin, mean + margin];
    });
    return {
      samples: completed,
      actions,
      chosenIndex,
      pairedGap: {
        estimateBb,
        lowBb: Math.max(0, ...intervals.map((v) => v[0])),
        highBb: Math.max(0, ...intervals.map((v) => v[1])),
      },
      model: MODEL + ";approximate-Bonferroni-normal-bound;gap-to-best-in-menu",
      sourceHash,
    };
  } finally {
    rules.close();
    bots.close();
  }
}
