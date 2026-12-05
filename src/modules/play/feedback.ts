import type { ReviewNode, ReviewReport } from "./review";
import { actionLabel } from "../analysis/action-label";
import { retiredPreflopEstimate } from "./preflop-comparison";

export type EvaluationCoverage = {
  source: "declared-reference" | "assumed-range" | "bot-policy";
  actions: "complete" | "partial";
  continuation: "reference-tree" | "checkdown" | "bounded-tree";
  missingActions: string[];
  evidence: string[];
};

export function policyModelWarning(node: ReviewNode) {
  return node.estimate && node.botRange?.provider === "hu-cfr-reference/0.4"
    ? "旧Bot 0.4在部分翻前全下节点会错误弃掉强牌；这些模型EV反映该策略缺陷，暂不据此判定你的确定损失。新场次请使用修复后的Bot。"
    : retiredPreflopEstimate(node)
      ? "旧翻前模拟已退出评分：收益依赖固定Bot的后续策略，不能作为最优行动或你的确定损失。请使用匹配的固定范围表对照。"
      : undefined;
}

export function reportSummary(report: ReviewReport) {
  const heroNodes = report.nodes.filter((n) => n.actorRole !== "bot");
  const evaluated = heroNodes.filter(
    (n) => Number.isFinite(n.gapBb) && !policyModelWarning(n),
  );
  return {
    total: heroNodes.length,
    evaluated: evaluated.length,
    estimated: heroNodes.filter(
      (n) =>
        n.estimate &&
        n.status === "completed" &&
        (!Number.isFinite(n.gapBb) || !!policyModelWarning(n)),
    ).length,
    pending: heroNodes.filter((n) => ["queued", "running"].includes(n.status))
      .length,
    unknown: heroNodes.filter(
      (n) =>
        !Number.isFinite(n.gapBb) &&
        !n.estimate &&
        !["queued", "running"].includes(n.status),
    ).length,
    // Deliberately no total EV loss: independent local models are not one game.
    priority: [...heroNodes].sort(
      (a, b) =>
        Number(b.marked) - Number(a.marked) ||
        (policyModelWarning(b) ? -1 : (b.gapBb ?? -1)) -
          (policyModelWarning(a) ? -1 : (a.gapBb ?? -1)) ||
        a.sequence - b.sequence,
    )[0]?.sequence,
  };
}

export function decisionAdvice(node: ReviewNode) {
  if (node.policyModel)
    return {
      title: node.policyModel.conditionalEv
        ? "查看原策略频率，条件EV不评分"
        : "比较实战同一多街树中的行动价值",
      detail:
        "双方按同一原生树的范围与策略延续；结论限于该先验和行动菜单，未覆盖尺寸不据此判错，不累加为整手损失。",
      evidence: [node.policyModel.inputHash, node.policyModel.solutionHash],
    };
  if (node.postflopModel === "current-street-with-checkdown")
    return {
      title: "仅比较当前街简化模型，先核对范围与续街",
      detail:
        "后续街强制过牌摊牌，当前候选下注后缺少对手再加注；满池或超池最优只适用于这棵树，不能据此确定真实多街c-bet尺度。",
      evidence: [node.solutionId ?? ""].filter(Boolean),
    };
  const warning = policyModelWarning(node);
  if (node.estimate?.responseWarning)
    return {
      title: "全下回应样本不足，暂不作确定评分",
      detail: node.estimate.responseWarning,
      evidence: [node.estimate.sourceHash],
    };
  if (warning)
    return {
      title:
        node.botRange?.provider === "hu-cfr-reference/0.4"
          ? "旧Bot策略存在已知缺陷，暂不据此判错"
          : "翻前模拟不再用于判错",
      detail: warning,
      evidence: [node.estimate!.sourceHash],
    };
  if (node.referenceStrategy && !node.actions?.length)
    return {
      title: node.practicalPolicy
        ? node.practicalPolicy.method === "fixed-reference"
          ? "按实战翻前表查看混合频率"
          : "查看理论近似动作频率"
        : "按固定范围表对照混合频率",
      detail: "低频动作也可以合理采用；只有频率时不计算EV损失。",
      evidence: [] as string[],
    };
  if (node.estimate && node.actions?.length) {
    const best = node.actions.reduce((a, b) => (a.evBb > b.evBb ? a : b));
    const bestName = actionLabel(
      best.boundary ? best.action.replace(/^Raise/, "AllIn") : best.action,
      {
        bigBlind: node.bigBlind,
        potBb: node.potBb,
        investedBb: [
          node.heroInvestedBb ?? 0,
          (node.heroInvestedBb ?? 0) + node.callBb,
        ],
        actor: 0,
      },
    ).replace(
      "全下至",
      best.boundary === "effective-all-in" ? "有效全下至" : "全下至",
    );
    return {
      title:
        node.estimate.gapLowBb > 0
          ? `优先比较 ${bestName}`
          : "候选动作的模型价值接近或尚不能区分",
      detail: node.reason,
      evidence: [node.estimate.sourceHash, `samples:${node.estimate.samples}`],
    };
  }
  if (!node.actions?.length || node.gapBb === undefined)
    return {
      title: "暂不评价行动对错",
      detail: node.reason,
      evidence: [] as string[],
    };
  const best = node.actions.reduce((a, b) => (a.evBb > b.evBb ? a : b));
  const limited =
    node.coverage?.source !== "declared-reference" ||
    node.coverage?.actions !== "complete";
  return {
    title:
      node.gapBb < 0.01 ? "当前参考下行动价值接近" : `优先比较 ${best.action}`,
    detail:
      node.gapBb < 0.01
        ? "不因参考频率低而判错；微小差值需要更高精度或假设对照。"
        : limited
          ? "先检查范围与缺失行动，再使用这个局部比较；它没有证明对当前Bot的最佳打法。"
          : "比较原行动与最高价值行动，并检查该参考是否适合你的目标游戏。",
    evidence: [
      node.solutionId ?? node.reference?.hash ?? "",
      `decision:${node.sequence}`,
    ].filter(Boolean),
  };
}
