import type { PracticalPolicyRuntime } from "./practical-runtime.ts";
import type { ReviewInput, ReviewNode } from "../../src/modules/play/review.ts";
import type { BotTheoryAudit } from "../../src/modules/play/bot-theory.ts";
import {
  localizeRange,
  policyContext,
} from "../../src/modules/play/standard-hero-range.ts";
import { huPracticalId } from "../../src/modules/play/seating.ts";

type Result = ReturnType<PracticalPolicyRuntime["review"]>;
const label = (a: { kind: string; amount?: number }) =>
  a.kind === "raise" ? `Raise(${a.amount})` : a.kind;
export function practicalReviewNode(
  result: Result,
  actorRole: "hero" | "bot" = "hero",
): Partial<ReviewNode> {
  const r = result.comparison,
    other = actorRole === "bot" ? result.actorRange : result.opponentRange;
  return {
    status: r.actions?.length ? "facts" : "unsupported",
    practicalPolicy: result.practical,
    policyBinding: result.binding,
    reference: r.source ? { id: huPracticalId, ...r.source } : undefined,
    referenceStrategy: r.actions?.map((a) => ({
      action: label(a.action),
      frequency: a.frequency,
    })),
    heroRangeModel: "practical-policy",
    heroReference: localizeRange(
      actorRole === "bot" ? result.opponentRange : result.actorRange,
    ),
    botRange: {
      provider: huPracticalId,
      status: other.status,
      weights: other.weights,
      weightsSource: "policy-replay",
      sourceHash: other.source?.hash,
      positiveCombos: Object.values(other.weights ?? {}).filter((w) => w > 0)
        .length,
      steps: actorRole === "bot" ? undefined : result.lineage,
      candidateCount: 1326,
      policyOrigins: ["理论近似；精确翻前表优先"],
      method: "theory-approximation",
      reason: "按公开动作作近似估计，非GTO范围。",
    },
    quality: "training-approximation",
    reason:
      "本手采用理论近似策略：精确翻前表优先，其他节点用范围权益、底池赔率、位置和有限尺度估计动作。范围只使用此前公开信息，保留花色与混频；实战策略频率不附带行动EV；独立局部Solver分析另列，不代表完整GTO或强度认证。" +
      (r.status === "uncovered"
        ? "实际尺寸不在该节点候选内，仅列候选频率。"
        : ""),
  };
}
export function practicalAuditNode(
  result: Result,
  input: ReviewInput,
): BotTheoryAudit["nodes"][number] {
  const c = policyContext(input),
    r = result.comparison;
  return {
    sequence: input.sequence,
    actor: input.chosen.actor,
    position: c.position,
    street: input.snapshot.street,
    board: input.snapshot.board,
    combo: input.snapshot.heroCards.join(""),
    action: label(input.chosen),
    bigBlind: c.bigBlind,
    status: r.status,
    source: r.source,
    frequency: r.frequency,
    basis: "executed-approximation",
    reason: "实战近似策略核对；频率不代表最优策略，无EV评分。",
    actions: r.actions?.map((a) => ({
      action: label(a.action),
      frequency: a.frequency,
    })),
  };
}
