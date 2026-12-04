import type { ReviewReport } from "./review";
import { canonicalCombo } from "./strategy";

/** Explicit same-policy preflop hypothesis; never claims to know Hero's real strategy. */
export function heroPreflopWeights(
  flow: ReviewReport["preflopFlow"],
  hero: number,
  sequence: number,
  board: readonly string[],
) {
  const steps = flow?.filter((s) => s.actor === hero && s.sequence < sequence);
  if (!steps?.length) return undefined;
  const latest = [...steps].sort((a, b) => b.sequence - a.sequence)[0];
  if (!latest.weights)
    throw Error(latest.reason ?? "Hero翻前策略假设范围不可用");
  const weights: Record<string, number> = {};
  for (const [combo, weight] of Object.entries(latest.weights)) {
    if (!Number.isFinite(weight) || weight < 0 || weight > 1)
      throw Error("Hero翻前权重无效");
    if (
      weight > 0 &&
      !board.includes(combo.slice(0, 2)) &&
      !board.includes(combo.slice(2))
    )
      weights[canonicalCombo(combo)] = weight;
  }
  if (!Object.keys(weights).length)
    throw Error("Hero翻前策略假设在当前公共牌下零到达");
  return weights;
}
export function heroRangeDescription(
  model?: "same-bot-preflop" | "uniform-public",
) {
  return model === "same-bot-preflop"
    ? "Hero范围按当手Bot的同一翻前策略及Hero已发生的翻前行动条件化；这是策略假设，翻后不再用该Bot过滤Hero，也不代表已知的真实Hero范围。"
    : "Hero自身策略未知，采用公开牌可用组合的等权先验。";
}
