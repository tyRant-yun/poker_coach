import type { ReviewReport, ReviewNode } from "./review";
import { handClasses } from "../study/domain";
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
export function heroRangeDescription(model?: ReviewNode["heroRangeModel"]) {
  return model === "practical-policy"
    ? "Hero可能范围按理论近似模型和此前公开动作估计，保留混频与已发公共牌的花色阻断；包含少量偏离模型的可能性。这是训练假设，不代表你的真实范围，不用于GTO EV评分。"
    : model === "original-native-policy"
      ? "Hero可能范围来自实战同一原生树，按当时之前的公开行动与已发公共牌条件化；这是策略假设，不代表已知Hero真实打法。"
      : model === "standard-reference-preflop"
        ? "Hero范围采用独立标准参考表，按此前公开翻前行动条件化，翻后仅按公共牌阻断；这是参考模型，不代表Hero真实打法。"
        : model === "same-bot-preflop"
          ? "Hero范围按当手Bot的同一翻前策略及Hero已发生的翻前行动条件化；这是策略假设，翻后不再用该Bot过滤Hero，也不代表已知的真实Hero范围。"
          : "Hero自身策略未知，采用公开牌可用组合的等权先验。";
}

export function heroPossibleRange(
  report: ReviewReport,
  node: ReviewNode,
  hero: number,
) {
  try {
    if (node.heroRangeModel === "practical-policy")
      return node.heroReference?.status === "available" &&
        node.heroReference.weights
        ? { weights: node.heroReference.weights }
        : { reason: node.heroReference?.reason ?? "近似范围未保存" };
    if (
      node.heroRangeModel === "standard-reference-preflop" ||
      node.heroRangeModel === "original-native-policy"
    ) {
      if (
        node.heroReference?.status !== "available" ||
        !node.heroReference.weights ||
        node.heroReference.approximate
      )
        return {
          reason:
            node.heroReference?.reason ??
            "当前解的参考范围缺失或身份不符，不能用近似对照替代。",
        };
      return { weights: node.heroReference.weights };
    }
    if (node.heroRangeModel === "same-bot-preflop") {
      const weights = heroPreflopWeights(
        report.preflopFlow,
        hero,
        node.sequence,
        node.board,
      );
      return weights
        ? { weights }
        : { reason: "此报告缺少对应的Hero翻前范围快照，重新分析后可查看。" };
    }
    if (node.heroRangeModel === "uniform-public")
      return {
        weights: Object.fromEntries(
          handClasses
            .flatMap((h) => h.combos)
            .filter(
              (c) =>
                !node.board.includes(c.slice(0, 2)) &&
                !node.board.includes(c.slice(2)),
            )
            .map((c) => [canonicalCombo(c), 1]),
        ),
      };
    return {
      reason:
        "旧报告未保存Hero范围模型；重新分析后可查看与当前求解一致的Hero可能范围。",
    };
  } catch (error) {
    return { reason: (error as Error).message };
  }
}
