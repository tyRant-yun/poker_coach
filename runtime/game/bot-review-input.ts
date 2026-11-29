import type { ReviewInput } from "../../src/modules/play/review.ts";
import type { CaseTree } from "../../src/modules/analysis/real-domain.ts";
import { canonicalCombo } from "../../src/modules/play/strategy.ts";
import { positions } from "../../src/modules/play/seating.ts";
export const BOT_RIVER_POT_FRACTIONS = [
  1 / 3,
  1 / 2,
  3 / 4,
  1,
  1.25,
  1.5,
  2,
] as const;
export function localHeroPlayer(input: ReviewInput): 0 | 1 {
  const s = input.snapshot,
    order = positions(s.players),
    labels = s.session?.positions ?? order;
  const oop = s.active
    .flatMap((a, i) => (a ? [i] : []))
    .sort((a, b) => order.indexOf(labels[a]) - order.indexOf(labels[b]))[0];
  return oop === s.hero ? 0 : 1;
}
export function uniformPublicRange(board: readonly string[]) {
  const deck = [..."23456789TJQKA"]
    .flatMap((r) => [..."cdhs"].map((s) => r + s))
    .filter((c) => !board.includes(c));
  const range: Record<string, number> = {};
  for (let a = 0; a < deck.length; a++)
    for (let b = a + 1; b < deck.length; b++)
      range[canonicalCombo(deck[a] + deck[b])] = 10000;
  return range;
}

/** Decision-local river game: matched investments are sunk into the starting pot.
 * A pending public wager is fixed, so its already-conditioned range is not conditioned twice.
 */
function decisionConfiguration(
  input: ReviewInput,
  weights: Record<string, number>,
) {
  const s = input.snapshot;
  if (![1, 2, 3].includes(s.street) || s.board.length !== s.street + 2)
    throw Error("需要已到达的翻牌、转牌或河牌节点");
  if (s.active.filter(Boolean).length !== 2)
    throw Error("多人联合Bot范围与求解尚未支持");
  const other = s.active.findIndex((a, i) => a && i !== s.hero),
    hero = localHeroPlayer(input);
  const publicPending = Math.max(0, s.bets[other] - s.bets[s.hero]);
  const pending = Math.min(s.stacks[s.hero], publicPending);
  const stack = Math.min(s.stacks[s.hero], s.stacks[other] + publicPending),
    pot = s.pot - publicPending;
  if (stack <= 0 || pot <= 0 || pending > stack)
    throw Error("当前资金状态无法表示为双人河牌局部树");
  const offset = s.bets[s.hero];
  const prefix: { kind: string; amount?: number }[] =
    hero === 1
      ? pending
        ? [{ kind: pending === stack ? "all-in" : "bet", amount: pending }]
        : [{ kind: "check" }]
      : pending
        ? [
            { kind: "check" },
            { kind: pending === stack ? "all-in" : "bet", amount: pending },
          ]
        : [];
  const lines: CaseTree["lines"] = [];
  if (pending) lines.push(prefix as CaseTree["lines"][number]);
  const raise = s.legal.find((a) => a.kind === "raise");
  const chosen = {
    ...input.chosen,
    ...(input.chosen.kind === "raise"
      ? { amount: input.chosen.amount! - offset }
      : {}),
  };
  const sizes = new Set<number>();
  if (raise) {
    const min = raise.min! - offset,
      max = Math.min(stack, raise.max! - offset);
    if (min <= max)
      for (const fraction of BOT_RIVER_POT_FRACTIONS) {
        const desired = pending + Math.round((s.pot + pending) * fraction);
        sizes.add(Math.min(max, Math.max(min, desired)));
      }
    if (chosen.kind === "raise") {
      if (chosen.amount! < min || chosen.amount! > max)
        throw Error("原行动超出局部有效筹码，不能近似原尺寸");
      sizes.add(chosen.amount!);
    }
  }
  for (const amount of [...sizes].sort((a, b) => a - b))
    lines.push([
      ...prefix,
      { kind: amount === stack ? "all-in" : pending ? "raise" : "bet", amount },
    ] as CaseTree["lines"][number]);
  // Give checking a genuine opponent betting response, and each candidate bet
  // a bounded reraise response. These are declared tree continuations, not Bot locks.
  if (hero === 0 && !pending) {
    const replies = new Set(
      BOT_RIVER_POT_FRACTIONS.map((f) =>
        Math.min(stack, Math.max(100, Math.round(pot * f))),
      ),
    );
    for (const amount of [...replies].sort((a, b) => a - b))
      lines.push([
        { kind: "check" },
        { kind: amount === stack ? "all-in" : "bet", amount },
      ]);
  }
  // Earlier streets deliberately bound the continuation to call/fold after the
  // current candidate; exact current raises remain in the candidate menu.
  for (const amount of s.street === 3 ? [...sizes].sort((a, b) => a - b) : []) {
    if (amount >= stack) continue;
    const target = Math.min(
      stack,
      Math.max(
        2 * amount - pending,
        amount + Math.round((pot + 2 * amount) * 0.75),
      ),
    );
    if (target <= amount) continue;
    lines.push([
      ...prefix,
      { kind: pending ? "raise" : "bet", amount },
      { kind: target === stack ? "all-in" : "raise", amount: target },
    ] as CaseTree["lines"][number]);
  }
  const opponent = Object.fromEntries(
    Object.entries(weights).map(([combo, w]) => [
      canonicalCombo(combo),
      w * 10000,
    ]),
  );
  const own = uniformPublicRange(s.board);
  return {
    hero,
    chosen,
    prefix,
    offset,
    publicBetLock: pending
      ? { path: hero === 0 ? [0] : [], combos: Object.keys(opponent) }
      : undefined,
    config: {
      name: `Bot条件范围 · 第${s.number}手 · 决策${input.sequence + 1}`,
      board: s.board,
      pot,
      stack,
      betPercent: "50",
      tree: { kind: "explicit-river/v2" as const, lines },
      ranges: (hero === 0 ? [own, opponent] : [opponent, own]) as [
        Record<string, number>,
        Record<string, number>,
      ],
    },
  };
}

export function botRiverConfiguration(
  input: ReviewInput,
  weights: Record<string, number>,
) {
  if (input.snapshot.street !== 3) throw Error("此入口仅支持河牌");
  return decisionConfiguration(input, weights);
}

export function botPostflopConfiguration(
  input: ReviewInput,
  weights: Record<string, number>,
) {
  const local = decisionConfiguration(input, weights);
  if (input.snapshot.street === 3) return local;
  const { tree, ...base } = local.config;
  return {
    ...local,
    config: {
      ...base,
      turn: {
        kind: "hu-wide-postflop/7" as const,
        treeLines: tree.lines,
        turnBets: [0, 0] as [number, number],
        riverBets: [0, 0] as [number, number],
      },
    },
  };
}
