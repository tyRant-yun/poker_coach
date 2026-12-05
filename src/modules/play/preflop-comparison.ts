import type { ReviewNode } from "./review";

/** A fallback policy is an opponent description, never a reference table. */
export function fixedPreflopComparison(policy: {
  origin?: string;
  reason?: string | null;
  distribution?: [{ kind: string; amount?: number }, number][];
}): Partial<ReviewNode> {
  if (policy.origin !== "cfr-preflop" || policy.reason)
    return {
      status: "unsupported",
      reason:
        "当前深度或行动路径没有匹配的固定翻前表；保留实际行动和对手范围，不给出推荐频率或EV评分。",
    };
  const distribution = policy.distribution;
  if (
    !distribution?.length ||
    distribution.some(
      ([a, p]) =>
        !["fold", "call", "check", "raise"].includes(a.kind) ||
        (a.kind === "raise" &&
          (!Number.isInteger(a.amount) || a.amount! <= 0)) ||
        !Number.isFinite(p) ||
        p < 0 ||
        p > 1,
    ) ||
    Math.abs(distribution.reduce((sum, [, p]) => sum + p, 0) - 1) > 1e-6
  )
    throw Error("固定翻前表频率无效，未提供比较");
  return {
    status: "completed",
    quality: "frequency-only",
    referenceStrategy: distribution.map(([action, frequency]) => ({
      action: action.kind === "raise" ? `Raise(${action.amount})` : action.kind,
      frequency,
    })),
    reason:
      "固定翻前表频率对照；该候选来源没有行动EV，未认证为完整GTO。混合动作允许多种选择，低频不等于犯错。",
  };
}

export function retiredPreflopEstimate(node: ReviewNode) {
  return node.street === 0 && !!node.estimate;
}
