import type { LivePolicyReview } from "./live-runtime.ts";
import type { ReviewInput, ReviewNode } from "../../src/modules/play/review.ts";
import type { BotTheoryAudit } from "../../src/modules/play/bot-theory.ts";
import {
  policyContext,
  policyReason,
  localizeRange,
} from "../../src/modules/play/standard-hero-range.ts";
import { huSolverPreviewId } from "../../src/modules/play/seating.ts";

const label = (a: { kind: string; amount?: number }) =>
  a.kind === "raise" ? `Raise(${a.amount})` : a.kind;

/** Presentation only: frequencies and EV gaps are supplied by the shared core. */
export function solverReviewNode(
  result: LivePolicyReview,
  input: ReviewInput,
): Partial<ReviewNode> {
  const r = result.comparison,
    actions = r.actions?.map((a) => ({
      action: label(a.action),
      frequency: a.frequency,
      evBb: a.evBb!,
    })),
    hasEv = !!actions?.length && actions.every((a) => Number.isFinite(a.evBb)),
    own = input.actorRole === "bot" ? result.opponentRange : result.actorRange,
    other =
      input.actorRole === "bot" ? result.actorRange : result.opponentRange;
  return {
    policyBinding: result.binding,
    policyModel: r.model,
    status:
      r.status === "available"
        ? hasEv
          ? "completed"
          : "facts"
        : "unsupported",
    ...(r.source ? { reference: { id: huSolverPreviewId, ...r.source } } : {}),
    ...(hasEv
      ? {
          actions,
          gapBb: r.gapBb,
          chosenIndex: r.actions!.findIndex(
            (a) => label(a.action) === label(input.chosen),
          ),
        }
      : actions?.length
        ? { referenceStrategy: actions.map(({ evBb: _ev, ...a }) => a) }
        : {}),
    heroRangeModel: input.snapshot.street
      ? "original-native-policy"
      : "standard-reference-preflop",
    ...(own ? { heroReference: localizeRange(own) } : {}),
    botRange: {
      provider: huSolverPreviewId,
      status: other?.status ?? "unavailable",
      ...(other?.status === "available"
        ? {
            weights: other.weights,
            weightsSource: "fixed-solution",
            positiveCombos: Object.values(other.weights!).filter((w) => w > 0)
              .length,
            sourceHash: other.source?.hash,
          }
        : {}),
      method: input.snapshot.street
        ? "same-original-native-tree"
        : "same-fixed-reference",
      reason: policyReason(other?.reason),
    },
    coverage: {
      source: "declared-reference",
      actions: "partial",
      continuation: "reference-tree",
      missingActions: ["原树之外的合法尺寸；给定先验之外的模型误差"],
      evidence: [
        result.binding.sourceHash,
        result.binding.inputHash,
        result.binding.solutionHash,
      ].filter((h): h is string => !!h),
    },
    quality: r.model
      ? "target-met-in-declared-tree"
      : "fixed-reference-frequency",
    reason:
      r.status !== "available"
        ? (policyReason(r.reason) ?? "原策略不可评价，未调用旧模型替代。")
        : input.snapshot.street
          ? "直接读取本手Bot使用的同一原生多街树；双方范围按该树的公开行动路径条件化。数值质量仅适用于给定范围及离散行动树，非完整扑克GTO。" +
            (r.model?.conditionalEv
              ? "此路径对手兼容到达质量为零，仅列原始策略频率；条件范围与EV未定义，不评分。"
              : "同节点EV差不累加为整手损失。")
          : "按本手固定的精确翻前参考来源核对混合频率；无行动EV时不评分，未使用邻近深度近似执行。",
  };
}

export function solverAuditNode(
  result: LivePolicyReview,
  input: ReviewInput,
): BotTheoryAudit["nodes"][number] {
  const context = policyContext(input),
    r = result.comparison;
  return {
    sequence: input.sequence,
    actor: input.chosen.actor,
    position: context.position,
    street: input.snapshot.street,
    board: input.snapshot.board,
    combo: input.snapshot.heroCards.join(""),
    action: label(input.chosen),
    bigBlind: context.bigBlind,
    ...r,
    basis: "executed-policy",
    reason: policyReason(r.reason),
    actions: r.actions?.map((a) => ({ ...a, action: label(a.action) })),
  };
}
