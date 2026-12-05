import { streetNames, type HandView } from "./domain";
import type { BotRangeEvidence, BotRangeSnapshot } from "./review";
import { canonicalCombo } from "./strategy";

export function snapshotWeights(
  snapshot: BotRangeSnapshot,
  evidence: BotRangeEvidence,
) {
  // Only the old deterministic replays can recover unit weights from support alone.
  const unitWeights =
    snapshot.kind === "prior" ||
    [
      "baseline-heuristic/1",
      "hu-v2.2.2-experimental",
      "sixmax-reference/0.2",
    ].includes(evidence.provider);
  if (!snapshot.weights && !unitWeights) return undefined;
  const weights: Record<string, number> = {};
  for (const combo of snapshot.combos) {
    const w = snapshot.weights?.[combo] ?? (snapshot.weights ? 0 : 1);
    if (!Number.isFinite(w) || w < 0 || w > 1) return undefined;
    if (
      w > 0 &&
      !snapshot.board.includes(combo.slice(0, 2)) &&
      !snapshot.board.includes(combo.slice(2))
    )
      weights[canonicalCombo(combo)] = w;
  }
  return weights;
}

export function rangeStepLabel(
  snapshot: BotRangeSnapshot,
  hand: HandView,
  decisionSequence: number,
  bigBlind: number,
) {
  if (snapshot.kind === "prior") return "初始先验";
  if (snapshot.kind === "board")
    return `${streetNames[snapshot.street]} · 公共牌过滤`;
  const sequence = snapshot.sequence;
  const event =
    sequence === undefined || sequence >= decisionSequence
      ? undefined
      : hand.events[sequence];
  const prefix = `${streetNames[snapshot.street]} · 行动 ${(sequence ?? 0) + 1}`;
  if (!event || event.street !== snapshot.street)
    return `${prefix}（原动作未保存）`;
  const name =
    event.actor === hand.hero
      ? "Hero"
      : hand.players === 2
        ? "Bot"
        : `Bot座位${event.actor + 1}`;
  const amount =
    event.amount === undefined
      ? ""
      : ` ${(event.amount / bigBlind).toLocaleString("zh-CN", { maximumFractionDigits: 4 })} bb`;
  const priorRaise = hand.events
    .slice(0, sequence)
    .some((e) => e.street === event.street && e.kind === "raise");
  const verb =
    event.kind === "raise"
      ? event.street === 0 || priorRaise
        ? "加注至"
        : "下注至"
      : event.kind === "call"
        ? event.street === 0 && !priorRaise
          ? "补齐盲注（limp）"
          : "跟注"
        : event.kind === "check"
          ? "过牌"
          : "弃牌";
  return `${prefix} · ${name} ${verb}${amount}`;
}

export function rangeStepView(
  snapshots: BotRangeSnapshot[],
  index: number,
  evidence: BotRangeEvidence,
) {
  const snapshot = snapshots[index],
    previous = snapshots[index - 1];
  const weights = snapshotWeights(snapshot, evidence);
  if (!previous || snapshot.kind === "prior")
    return {
      weights,
      reason: "尚未应用该方的动作；每个公共牌兼容组合的先验权重相同。",
    };
  const before = snapshotWeights(previous, evidence);
  if (!weights || !before)
    return {
      weights,
      reason:
        "旧报告未保存本步前后的小数权重，无法可靠计算动作频率；重新分析可补齐。",
    };
  const compatible = Object.fromEntries(
    Object.entries(before).filter(
      ([c]) =>
        !snapshot.board.includes(c.slice(0, 2)) &&
        !snapshot.board.includes(c.slice(2)),
    ),
  );
  const mass = (w: Record<string, number>) =>
    Object.values(w).reduce((sum, v) => sum + v, 0);
  const beforeMass = mass(before),
    compatibleMass = mass(compatible),
    afterMass = mass(weights);
  // Do not infer probabilities from changed normalizations or newly introduced combos.
  if (
    Object.entries(weights).some(
      ([c, w]) => compatible[c] === undefined || w > compatible[c] + 1e-12,
    ) ||
    compatibleMass === 0
  )
    return {
      weights,
      reason: "本步前后权重口径不一致或先验零到达，未推算动作频率。",
    };
  const boardRemoved =
    Object.keys(before).length - Object.keys(compatible).length;
  if (
    snapshot.kind === "board" &&
    (Object.keys(weights).length !== Object.keys(compatible).length ||
      Object.entries(compatible).some(([c, w]) => weights[c] !== w))
  )
    return {
      weights,
      reason: "本步不只是公共牌阻断，旧权重口径无法核对；未推算保留率。",
    };
  if (snapshot.kind === "board")
    return {
      weights,
      boardRemoved,
      retainedFrequency: beforeMass > 0 ? afterMass / beforeMass : undefined,
      reason:
        "只排除与此时公共牌冲突的组合；这是发牌阻断，不是该方选择某个动作的概率。",
    };
  const actionFrequencies = Object.fromEntries(
    Object.entries(compatible).map(([c, w]) => [
      c,
      Math.min(1, (weights[c] ?? 0) / w),
    ]),
  );
  return {
    weights,
    boardRemoved,
    actionFrequencies,
    retainedFrequency: afterMass / compatibleMass,
    removedByAction:
      Object.keys(compatible).length - Object.keys(weights).length,
    reason:
      "按该步之前的兼容范围加权，乘入固定策略选择此动作的概率；零频率组合移出，混合策略保留小数权重。这是筛选依据，不是对Bot意图或最优性的推断。",
  };
}
