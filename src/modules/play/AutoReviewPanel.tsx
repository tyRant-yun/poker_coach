import { openReviewResearch } from "./research-navigation";
import { useEffect, useId, useState } from "react";
import type { HandView } from "./domain";
import { streetNames } from "./domain";
import { gameCall } from "./client";
import { profileNames, rangeNotice, referenceRanges } from "./review";
import type { ReviewReport, RangeProfile, ReviewTarget } from "./review";
import s from "./AutoReviewPanel.module.css";
import { handClasses } from "../study/domain";
import { decisionAdvice, reportSummary, policyModelWarning } from "./feedback";
import { StrategyLibrary } from "./StrategyLibrary";
import { ReviewActionChart } from "./ReviewActionChart";
import { BotRangeDetails } from "./BotRangeDetails";
import { SolvedRangeComparison } from "../analysis/SolvedRangeComparison";
import type { BotRangeSnapshot } from "./review";
import { heroRangeDescription } from "./hero-range-model";
import { probabilityLabel } from "./probability-label";
import { rangeStepLabel, rangeStepView } from "./range-step-view";
import { HeroRangeDetails } from "./HeroRangeDetails";
import { reportStreetTargets } from "../analysis/chart-street-navigation";
import { retiredPreflopEstimate } from "./preflop-comparison";
import { BotTheoryDetails } from "./BotTheoryDetails";

const actionName = (name: string, unit = 100) =>
  name === "raise"
    ? "下注/加注至"
    : name
        .replace(/check/i, "过牌")
        .replace(/fold/i, "弃牌")
        .replace(/call/i, "跟注")
        .replace(
          /(?:all-in|allin)\((\d+)\)/i,
          (_, n) => `全下至 ${Number(n) / unit} bb`,
        )
        .replace(
          /(?:bet|raise)\((\d+)\)/i,
          (_, n) => `下注/加注至 ${Number(n) / unit} bb`,
        );
export function AutoReviewPanel({
  hand,
  decision,
  onSelect,
  onOpen,
  preview = false,
  selectionBusy = false,
  reportId,
  onReportChange,
}: {
  reportId?: string;
  onReportChange?: (reportId?: string) => void;
  hand: HandView;
  decision?: number;
  onSelect: (n: number) => void;
  onOpen: (url: string) => void;
  preview?: boolean;
  selectionBusy?: boolean;
}) {
  const actions = hand.events.map((event, sequence) => ({
    ...event,
    sequence,
    marked: hand.marks.includes(sequence),
  }));
  const [report, setReport] = useState<ReviewReport>(),
    [error, setError] = useState(""),
    [street, setStreet] = useState(0),
    [profile, setProfile] = useState<RangeProfile>("standard"),
    [busy, setBusy] = useState(false),
    [rangePlayer, setRangePlayer] = useState<0 | 1>(0);
  const [useLatestReference, setUseLatestReference] = useState(false);
  const [target, setTarget] = useState<ReviewTarget>("bot");
  const [rangeStep, setRangeStep] = useState<number>();
  const detailId = useId();
  const [detailTab, setDetailTab] = useState<"actions" | "equity" | "ranges">(
    "actions",
  );
  useEffect(
    () => setRangeStep(undefined),
    [hand.id, decision, report?.reportId],
  );
  const archivedId = reportId;
  const historicalReport =
    !!archivedId &&
    (!report ||
      !!report.previousReports?.some((r) => r.reportId === archivedId));
  const setArchivedId = (id?: string) => onReportChange?.(id);
  const [generation, setGeneration] = useState(0);
  const previewPriority =
    preview && report ? reportSummary(report).priority : undefined;
  const activeDecision = decision ?? previewPriority ?? actions[0]?.sequence;
  useEffect(() => {
    let alive = true,
      timer: ReturnType<typeof setTimeout>;
    setReport(undefined);
    setError("");
    let first = true;
    const read = async () => {
      try {
        const r = await gameCall<ReviewReport>("game_review_report", {
          handId: hand.id,
          ...(archivedId ? { reportId: archivedId } : {}),
        });
        if (!alive) return;
        setReport(r);
        if (first) {
          setTarget(
            r.target ??
              (archivedId
                ? "reference"
                : hand.session?.botId
                  ? "bot"
                  : "reference"),
          );
          first = false;
        }
        setProfile(r.profile);
        setError("");
        if (["queued", "running"].includes(r.status))
          timer = setTimeout(read, 700);
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    };
    void read();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [hand.id, generation, archivedId]);
  useEffect(() => {
    const n = hand.events[activeDecision ?? -1];
    if (n) setStreet(n.street);
  }, [activeDecision, hand]);
  async function mutate(
    tool: "game_review_retry" | "game_review_cancel",
    selectedSequence?: number,
  ) {
    setBusy(true);
    setError("");
    try {
      const r = await gameCall<ReviewReport>(tool, {
        handId: hand.id,
        ...(tool === "game_review_retry"
          ? {
              profile:
                selectedSequence === undefined
                  ? profile
                  : (report?.profile ?? profile),
              useLatestReference:
                selectedSequence === undefined && useLatestReference,
              target:
                selectedSequence === undefined
                  ? target
                  : (report?.target ?? target),
              ...(selectedSequence === undefined
                ? {}
                : { decision: selectedSequence }),
            }
          : {}),
      });
      setArchivedId(undefined);
      setReport(r);
      if (tool === "game_review_retry") {
        setGeneration((n) => n + 1);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const nodes = report?.nodes.filter((n) => n.street === street) ?? [],
    node = report?.nodes.find((n) => n.sequence === activeDecision),
    completed =
      report?.nodes.filter((n) => !["queued", "running"].includes(n.status))
        .length ?? 0;
  const timelineNodes = actions.map((a) => ({
    ...report?.nodes.find((n) => n.sequence === a.sequence),
    sequence: a.sequence,
    street: a.street,
    marked: a.marked,
    status:
      report?.nodes.find((n) => n.sequence === a.sequence)?.status ?? "facts",
    actorRole: a.actor === hand.hero ? ("hero" as const) : ("bot" as const),
  }));
  const timelineWarning = (sequence: number) => {
    const n = report?.nodes.find((n) => n.sequence === sequence);
    return n ? policyModelWarning(n) : undefined;
  };
  const isBotDecision =
    node?.chosen.actor !== undefined && node.chosen.actor !== hand.hero;
  const actualHeroPlayer =
    node?.player === undefined
      ? undefined
      : ((isBotDecision ? 1 - node.player : node.player) as 0 | 1);
  const busyReport = report && ["queued", "running"].includes(report.status);
  const summary = report?.nodes.length ? reportSummary(report) : undefined;
  const advice = node ? decisionAdvice(node) : undefined;
  const botTarget = report?.target === "bot";
  // The Python replay's candidateCount is terminal; its first step retains the prior count.
  const rangeStart = Number(
    node?.botRange?.steps?.[0]?.candidateCountBefore ??
      node?.botRange?.candidateCount ??
      0,
  );
  const snapshots = node?.botRange?.snapshots;
  const selectedSnapshot =
    rangeStep === undefined ? undefined : snapshots?.[rangeStep];
  const snapshotLabel = (snapshot: BotRangeSnapshot) =>
    rangeStepLabel(
      snapshot,
      hand,
      node?.sequence ?? 0,
      node?.bigBlind ?? hand.sng?.bigBlind ?? 100,
    );
  const selectedStep =
    snapshots && rangeStep !== undefined && node?.botRange
      ? rangeStepView(snapshots, rangeStep, node.botRange)
      : undefined;
  return (
    <section
      className={s.panel}
      aria-label="自动复盘报告"
      data-report-id={report ? (report.reportId ?? "legacy") : ""}
    >
      <div className={s.heading}>
        <div>
          <h2>手后分析</h2>
          <span>
            已处理 {completed} / {actions.length} 次行动
          </span>
        </div>
        {busyReport ? (
          <button
            disabled={busy || historicalReport}
            onClick={() => void mutate("game_review_cancel")}
          >
            取消自动分析
          </button>
        ) : (
          <button
            disabled={busy || historicalReport}
            onClick={() => void mutate("game_review_retry")}
          >
            重新分析
          </button>
        )}
      </div>
      <div className={s.targetControl}>
        <label>
          复盘目标
          <select
            aria-label="复盘目标"
            value={target}
            disabled={historicalReport || busy || !!busyReport}
            onChange={(e) => setTarget(e.target.value as ReviewTarget)}
          >
            <option value="bot">针对实际Bot · 动作条件范围</option>
            <option value="reference">标准策略对照 · 独立参考</option>
          </select>
        </label>
        <small>
          {botTarget
            ? "按本手实际执行版本重建范围"
            : "当前为标准参考，不代表当手Bot范围"}
          {target !== (report?.target ?? "reference")
            ? "；点击重新分析生成新版本"
            : ""}
        </small>
      </div>
      {!!report?.previousReports?.length && (
        <label className={s.versionControl}>
          <span>报告版本</span>
          <select
            aria-label="报告版本"
            value={archivedId ?? ""}
            onChange={(e) => setArchivedId(e.target.value || undefined)}
          >
            <option value="">当前报告</option>
            {archivedId &&
              !report.previousReports.some(
                (r) => r.reportId === archivedId,
              ) && <option value={archivedId}>本次固定报告</option>}
            {report.previousReports.map((r) => (
              <option key={r.reportId} value={r.reportId}>
                {r.updated} ·{" "}
                {r.target === "bot"
                  ? "Bot条件范围"
                  : r.referenceHash
                    ? "固定来源"
                    : "假设参考"}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className={s.summary} aria-label="报告覆盖与本手结果">
        <span>
          本手结算
          <strong>
            {hand.payoffs[hand.hero] >= 0 ? "+" : ""}
            {(hand.payoffs[hand.hero] / (hand.sng?.bigBlind ?? 100)).toFixed(
              2,
            )}{" "}
            bb
          </strong>
        </span>
        <span>
          Hero 有参考 EV 差
          <strong>
            {summary?.evaluated ?? 0} / {hand.decisions.length} 个决定
          </strong>
        </span>
        <span>
          待分析<strong>{summary?.pending ?? "准备中"}</strong>
        </span>
        <span>
          无EV评分<strong>{summary?.unknown ?? "准备中"}</strong>
        </span>
        {!!summary?.estimated && (
          <span>
            模型已估计 · 未作确定评分<strong>{summary.estimated}</strong>
          </span>
        )}
      </div>
      <p className={s.boundary}>
        EV差基于每个决定的参考模型；未知不记为零，各节点差值不累加为整手损失。
      </p>
      {report && (
        <div className={s.timeline} aria-label="四街决定EV差时间线">
          {timelineNodes.map((n) => (
            <button
              key={n.sequence}
              aria-pressed={activeDecision === n.sequence}
              disabled={selectionBusy}
              onClick={() => onSelect(n.sequence)}
            >
              <small>
                {streetNames[n.street]} ·{" "}
                {n.actorRole === "bot" ? "Bot" : "Hero"} · {n.sequence + 1}
                {n.marked ? " · 疑问" : ""}
              </small>
              {n.gapBb === undefined || timelineWarning(n.sequence) ? (
                <span>
                  {["queued", "running"].includes(n.status)
                    ? "待分析"
                    : n.referenceStrategy
                      ? n.practicalPolicy
                        ? n.practicalPolicy.method === "fixed-reference"
                          ? "翻前表频率"
                          : "理论近似频率"
                        : n.policyModel
                          ? "原策略频率 · 不评分"
                          : "固定表对照"
                      : timelineWarning(n.sequence)
                        ? "历史模拟 · 不评分"
                        : n.estimate?.responseWarning
                          ? "已估计 · 回应样本不足"
                          : n.estimate
                            ? "已估计 · 差异未确定"
                            : "未评价"}
                </span>
              ) : (
                <>
                  <svg
                    viewBox="0 0 100 18"
                    role="img"
                    aria-label={`参考EV差 ${n.gapBb.toFixed(3)} bb`}
                  >
                    <rect
                      x="0"
                      y="5"
                      width="100"
                      height="8"
                      rx="4"
                      fill="#e9eef1"
                    />
                    <rect
                      x="0"
                      y="5"
                      width={Math.min(
                        100,
                        (n.gapBb /
                          Math.max(
                            ...report.nodes.map((x) =>
                              policyModelWarning(x) ? 0 : (x.gapBb ?? 0),
                            ),
                            0.01,
                          )) *
                          100,
                      )}
                      height="8"
                      rx="4"
                      fill="#b66b44"
                    />
                  </svg>
                  <strong>{n.gapBb.toFixed(3)} bb</strong>
                </>
              )}
            </button>
          ))}
        </div>
      )}
      {busyReport && (
        <p role="status">
          {report.status === "queued"
            ? "等待后台分析"
            : "后台分析中，可以先回看原始决定"}
        </p>
      )}
      {report?.status === "interrupted" && (
        <p>上次分析已中断，可按相同参考重新分析。</p>
      )}
      {report?.status === "cancelled" && (
        <p>自动分析已取消；已完成结果保留。</p>
      )}
      {(error || report?.error) && <p role="alert">{error || report?.error}</p>}
      <nav className={s.streets} aria-label="复盘街道">
        {streetNames.slice(0, 4).map((label, i) => (
          <button
            key={i}
            aria-pressed={street === i}
            disabled={selectionBusy}
            onClick={() => {
              setStreet(i);
              const n = actions.find((n) => n.street === i);
              if (n) onSelect(n.sequence);
            }}
          >
            {label}
            <span>{actions.filter((n) => n.street === i).length} 次行动</span>
          </button>
        ))}
      </nav>
      <div className={s.nodes}>
        {actions
          .filter((n) => n.street === street)
          .map((n) => (
            <button
              key={n.sequence}
              aria-pressed={activeDecision === n.sequence}
              disabled={selectionBusy}
              onClick={() => onSelect(n.sequence)}
            >
              {n.actor === hand.hero ? "Hero" : "Bot"} · 行动 {n.sequence + 1} ·{" "}
              {n.street === 0 &&
              n.kind === "call" &&
              !hand.events.slice(0, n.sequence).some((e) => e.kind === "raise")
                ? "补齐盲注（limp）"
                : actionName(n.kind)}
              {n.amount ? ` ${n.amount / (hand.sng?.bigBlind ?? 100)} bb` : ""}
              {n.marked ? " · 疑问" : ""}
            </button>
          ))}
      </div>
      {street === 0 && !!report?.preflopFlow?.length && (
        <details aria-label="翻前行动范围筛选">
          <summary>翻前行动范围筛选 · limp / check / 加注</summary>
          <p>
            按公开翻前行动逐步筛选行动方的范围；每一步仅使用此前公开信息，不使用翻牌。Hero范围是同一固定策略下的模型假设，不代表你的真实打法。此处查看后续翻前动作，不改变下方原决策的EV。
          </p>
          {report.preflopFlow.map((step) => (
            <div key={step.sequence}>
              <strong>
                行动 {step.sequence + 1} ·{" "}
                {step.modelledHero ? "Hero · 策略假设" : "Bot · 实际策略"} ·{" "}
                {step.action}
              </strong>
              {step.weights ? (
                <BotRangeDetails
                  weights={step.weights}
                  board={[]}
                  title={`${step.action}后的行动方范围`}
                  owner={step.modelledHero ? "Hero" : "对手"}
                />
              ) : (
                <p>{step.reason}</p>
              )}
            </div>
          ))}
        </details>
      )}
      {street === 0 &&
        botTarget &&
        !report?.preflopFlow?.length &&
        !hand.session?.botId?.startsWith("hu-practical/") &&
        !busyReport && (
          <p>
            {report?.preflopFlowError ??
              "此报告未保存完整翻前行动范围；重新分析可生成 limp、check 等逐步筛选。行动前对手尚未行动时，全组合先验属于正常状态。"}
          </p>
        )}
      {!actions.some((n) => n.street === street) && (
        <p>该街没有行动（未到达该街或双方已全下）。</p>
      )}
      {!node && actions.some((n) => n.street === street) && (
        <p>
          {historicalReport
            ? "此历史报告未包含该行动的分析；行动前牌桌仍可查看。切换当前报告可补齐双方分析。"
            : nodes.length
              ? "选择一个行动，查看当时价格与分析依据。"
              : "正在准备原始行动事实…"}
        </p>
      )}
      {node && (
        <div className={s.detail} aria-label="所选行动分析">
          <strong>
            {isBotDecision ? "Bot" : "Hero"} · 行动 {node.sequence + 1} ·{" "}
            {actionName(node.chosen.kind)}
          </strong>
          {node.localAnalysis && (
            <p role="status">
              {node.localAnalysis.status === "pending"
                ? "独立局部EV分析中；下方实战策略频率仍可查看。"
                : node.localAnalysis.status === "completed"
                  ? "独立局部Solver参考：与实战策略频率分别展示。"
                  : `局部EV未完成：${node.localAnalysis.reason}`}
            </p>
          )}
          {node.practicalPolicy &&
            node.street > 0 &&
            !busyReport &&
            node.localAnalysis?.status !== "completed" && (
              <button
                disabled={busy || historicalReport}
                onClick={() => void mutate("game_review_retry", node.sequence)}
              >
                分析此行动EV
              </button>
            )}
          <div className={s.facts}>
            <span>
              行动前底池 <b>{node.potBb.toFixed(2)} bb</b>
            </span>
            <span>
              待跟注 <b>{node.callBb.toFixed(2)} bb</b>
            </span>
            {node.requiredEquity !== null && (
              <span>
                直接底池赔率 <b>{(node.requiredEquity * 100).toFixed(1)}%</b>
              </span>
            )}
            {node.betPotFraction !== null && (
              <span>
                本次增投 / 原底池{" "}
                <b>{(node.betPotFraction * 100).toFixed(0)}%</b>
              </span>
            )}
            {node.equity !== undefined && (
              <span>
                参考范围下权益 <b>{(node.equity * 100).toFixed(1)}%</b>
              </span>
            )}
            {node.nodeEvBb !== undefined && (
              <span>
                节点参考 EV <b>{node.nodeEvBb.toFixed(3)} bb</b>
              </span>
            )}
          </div>
          {node.requiredEquity !== null && (
            <small>
              赔率未计后续下注、权益实现、抽水与多人边池，不能单独判断该跟注是否盈利。
            </small>
          )}
          {retiredPreflopEstimate(node) && (
            <>
              <p className={s.boundary}>
                旧翻前模拟已停用评分；当前只按匹配的固定范围表对照，未覆盖时不判错。
              </p>
              <details>
                <summary>历史模拟记录（不作策略建议）</summary>
                <ReviewActionChart
                  node={{
                    ...node,
                    limpAvailable:
                      node.limpAvailable ??
                      (node.callBb > 0 &&
                        !hand.events
                          .slice(0, node.sequence)
                          .some((e) => e.kind === "raise")),
                  }}
                />
              </details>
            </>
          )}
          {node.solutionId && (
            <button
              disabled={busy || selectionBusy}
              onClick={() => {
                setBusy(true);
                void openReviewResearch(
                  hand.id,
                  node.sequence,
                  report?.reportId,
                )
                  .then(onOpen)
                  .catch((e) => setError(e.message))
                  .finally(() => setBusy(false));
              }}
            >
              进入研究
            </button>
          )}
          <div
            className={s.detailTabs}
            role="tablist"
            aria-label="复盘分析视图"
          >
            {(
              [
                ["actions", "行动分析"],
                ["equity", "权益曲线"],
                ["ranges", "双方范围"],
              ] as const
            ).map(([key, label], index) => (
              <button
                key={key}
                role="tab"
                id={`${detailId}-${key}`}
                aria-controls={`${detailId}-panel-${key}`}
                aria-selected={detailTab === key}
                tabIndex={detailTab === key ? 0 : -1}
                onClick={() => setDetailTab(key)}
                onKeyDown={(e) => {
                  const next =
                    e.key === "ArrowRight"
                      ? (index + 1) % 3
                      : e.key === "ArrowLeft"
                        ? (index + 2) % 3
                        : e.key === "Home"
                          ? 0
                          : e.key === "End"
                            ? 2
                            : null;
                  if (next !== null) {
                    e.preventDefault();
                    setDetailTab(
                      (["actions", "equity", "ranges"] as const)[next],
                    );
                    e.currentTarget.parentElement
                      ?.querySelectorAll<HTMLButtonElement>("[role=tab]")
                      [next]?.focus();
                  }
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div
            role="tabpanel"
            id={`${detailId}-panel-actions`}
            aria-labelledby={`${detailId}-actions`}
            hidden={detailTab !== "actions"}
          >
            {!node.actions && !node.referenceStrategy && (
              <p className={s.boundary}>{node.reason.split("。")[0]}。</p>
            )}
            {node.referenceStrategy && (
              <div aria-label="来源策略频率（无EV评价）">
                <h4>
                  {node.practicalPolicy
                    ? node.practicalPolicy.method === "fixed-reference"
                      ? "实战翻前表频率"
                      : "理论近似策略频率"
                    : node.policyModel
                      ? "实战原策略频率"
                      : "固定翻前表对照"}
                </h4>
                {node.referenceStrategy.map((a) => (
                  <p key={a.action}>
                    {/^call$/i.test(a.action) &&
                    node.callBb > 0 &&
                    !hand.events
                      .slice(0, node.sequence)
                      .some((e) => e.kind === "raise")
                      ? "补齐盲注（limp）"
                      : actionName(
                          a.action,
                          node.bigBlind ?? hand.sng?.bigBlind ?? 100,
                        )}{" "}
                    · {probabilityLabel(a.frequency)}
                  </p>
                ))}
                <small>
                  频率表示采用该动作的比例；低频不等于错误。
                  {node.policyModel?.conditionalEv
                    ? "当前路径的条件EV未定义，不计算损失。"
                    : "此来源没有可用行动EV，不计算损失。"}
                </small>
              </div>
            )}
            <details className={s.modelDetails}>
              <summary>模型与计算依据</summary>
              <p>{node.reason}</p>
              {node.actions && (
                <div className={s.scope} aria-label="评价适用范围">
                  <strong>
                    {node.botRange
                      ? `Bot来源：${node.botRange.provider}`
                      : node.reference
                        ? `来源：${node.reference.name}`
                        : "范围来源：有限牌类假设，未按历史更新"}
                  </strong>
                  <span>
                    行动覆盖：
                    {node.coverage?.actions === "complete"
                      ? "参考树内完整"
                      : "有限候选，未覆盖全部合法尺度"}
                  </span>
                  {node.coverage?.missingActions.length ? (
                    <span>
                      缺失：
                      {node.coverage.missingActions.map(actionName).join("、")}
                    </span>
                  ) : null}
                  <span>
                    后续：
                    {node.coverage?.continuation === "checkdown"
                      ? "河牌过牌摊牌"
                      : "按所示参考树延续"}
                  </span>
                </div>
              )}
              <p>
                不同范围或行动树的EV不能直接相减；当前结果不等于锁定Bot后续策略的剥削收益。
              </p>
              {node.botRange && (
                <p>
                  Bot范围按当手固定版本的动作概率条件化，已积分其私有随机抽样。
                  {heroRangeDescription(node.heroRangeModel)}范围原件：
                  {node.botRange.sourceHash}；条件范围：
                  {node.botRange.rangeHash}。
                </p>
              )}
            </details>
            {node.postflopModel && (
              <p className={s.boundary}>
                当前街多尺度局部参考；后续街过牌摊牌，不等于完整翻后GTO。
                当前候选下注后也未包含对手再加注；满池或超池偏好需要在更完整的树中复核。
              </p>
            )}
            {botTarget &&
              !node.botRange?.fallbackReasons?.length &&
              hand.botDecisions?.some(
                (d) =>
                  d.sequence < node.sequence &&
                  [
                    "unsupported-depth",
                    "unsupported-blinds",
                    "off-tree",
                    "source-menu-not-legal",
                  ].includes(d.fallback ?? ""),
              ) && (
                <p className={s.boundary}>
                  此前Bot行动触发深度、盲注或离树回退，范围包含冻结核心策略；不能将这里的100%加注理解为翻前数据包的GTO频率。请核对当手Bot版本与实际执行记录。
                </p>
              )}
            {node.street !== 0 && node.actions && (
              <ReviewActionChart node={node} />
            )}
            {node.gapBb !== undefined &&
              !policyModelWarning(node) &&
              !node.estimate?.responseWarning && (
                <p className={s.gap}>
                  假设内 EV 差 <strong>{node.gapBb.toFixed(3)} bb</strong> ·{" "}
                  {node.postflopModel
                    ? "仅限该简化树；不据此确定真实多街的最优下注尺度。"
                    : node.gapBb < 0.01
                      ? "数值差异很小，不据低频判错。"
                      : `该假设下可优先比较「${actionName(node.actions!.reduce((a, b) => (a.evBb > b.evBb ? a : b)).action, hand.sng?.bigBlind ?? 100)}」，再检查范围变化是否影响结论。`}
                </p>
              )}
            {advice && (
              <div className={s.advice} aria-label="本决定建议">
                <strong>
                  {node.referenceStrategy ||
                  node.estimate ||
                  node.postflopModel ||
                  node.policyModel
                    ? advice.title
                    : node.actions?.length && node.gapBb !== undefined
                      ? node.gapBb < 0.01
                        ? "当前模型下行动价值接近"
                        : `优先比较 ${actionName(node.actions.reduce((a, b) => (a.evBb > b.evBb ? a : b)).action, hand.sng?.bigBlind ?? 100)}`
                      : "此节点暂无可用EV比较"}
                </strong>
                {(node.actions || node.referenceStrategy) && (
                  <p>
                    {node.referenceStrategy ||
                    node.policyModel ||
                    retiredPreflopEstimate(node)
                      ? advice.detail
                      : node.postflopModel
                        ? advice.detail
                        : node.botRange
                          ? "比较同一Bot条件范围下的候选动作；其他街和未覆盖尺度不据此评分。"
                          : advice.detail}
                  </p>
                )}
              </div>
            )}
          </div>
          <div
            role="tabpanel"
            id={`${detailId}-panel-equity`}
            aria-labelledby={`${detailId}-equity`}
            hidden={detailTab !== "equity"}
          >
            {detailTab === "equity" && (
              <>
                {node.solutionId && (
                  <SolvedRangeComparison
                    embedded
                    evScale={100 / (hand.sng?.bigBlind ?? 100)}
                    solutionId={node.solutionId}
                    rangeWarning={
                      node.botRange?.policyOrigins?.includes("frozen-core")
                        ? "范围包含实验Bot的启发式筛选，强价值牌也可能已被此前动作排除。最右端只代表当前范围内最高值，不是理论坚果范围；Hero范围同样是模型假设。"
                        : botTarget
                          ? "这里比较实际Bot范围与Hero策略假设，不能将两者视为完整理论范围。"
                          : undefined
                    }
                    streetOptions={reportStreetTargets(
                      report?.nodes ?? [],
                      node,
                    ).map((target, i) => ({
                      street: (i + 1) as 1 | 2 | 3,
                      board: target?.board,
                      available: !!target,
                      reason: "该街没有已求解的复盘决定",
                    }))}
                    onSelectStreet={(street) => {
                      const target = reportStreetTargets(
                        report?.nodes ?? [],
                        node,
                      )[street - 1];
                      if (target) {
                        setStreet(street);
                        onSelect(target.sequence);
                      }
                    }}
                    labels={
                      node.player === undefined
                        ? undefined
                        : actualHeroPlayer === 0
                          ? ["Hero · OOP", "Bot · IP"]
                          : ["Bot · OOP", "Hero · IP"]
                    }
                    path={node.path ?? []}
                    turnPath={node.turnPath}
                    hero={
                      node.player === undefined
                        ? undefined
                        : {
                            player: actualHeroPlayer!,
                            combo: hand.heroCards.join(""),
                          }
                    }
                  />
                )}
                {!node.solutionId && (
                  <div className={s.curveEmpty} role="status">
                    <h4>双方范围权益曲线</h4>
                    <p>
                      {node.street === 0
                        ? "请选择翻牌、转牌或河牌行动查看范围权益曲线；翻前参考表当前只提供动作频率。"
                        : busyReport
                          ? "正在计算所选行动的参考解，完成后在这里显示双方权益与EV分布。"
                          : node.policyModel
                            ? "此研究预览节点尚未提供范围曲线读取；原策略行动与EV仍可在行动分析中查看。"
                            : "当前行动尚无可用固定解，可单独计算此行动，再查看双方范围曲线。"}
                    </p>
                    {node.street > 0 && !node.policyModel && !busyReport && (
                      <button
                        disabled={busy || historicalReport}
                        onClick={() =>
                          void mutate("game_review_retry", node.sequence)
                        }
                      >
                        计算此行动的权益曲线
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
          <div
            role="tabpanel"
            id={`${detailId}-panel-ranges`}
            aria-labelledby={`${detailId}-ranges`}
            hidden={detailTab !== "ranges"}
          >
            {node.botRange && (
              <div className={s.rangeOverview} aria-label="Bot范围匹配与筛选">
                <strong>
                  {node.botRange.status === "available"
                    ? node.practicalPolicy
                      ? "Bot范围 · 理论近似"
                      : "Bot范围已重建"
                    : "Bot范围未匹配"}{" "}
                </strong>
                {node.botRange.status === "available" && (
                  <>
                    <span>
                      当前对手 {node.botRange.positiveCombos} 个组合 ·
                      公共行动条件范围
                    </span>
                    {!!node.botRange.fallbackReasons?.some((reason) =>
                      [
                        "unsupported-depth",
                        "unsupported-blinds",
                        "off-tree",
                        "source-menu-not-legal",
                      ].includes(reason),
                    ) && (
                      <p className={s.boundary}>
                        此处重建的是实验Bot的实际策略，包含启发式回退；范围中缺少某张价值牌，不表示理论上应排除它。
                      </p>
                    )}
                    <details>
                      <summary>对手策略来源</summary>
                      <p>
                        {node.botRange.provider} ·{" "}
                        {node.botRange.policyOrigins?.join("、") ??
                          "旧报告未保存"}
                      </p>
                    </details>
                    <div className={s.rangeFlow} aria-label="对手范围筛选路径">
                      {snapshots ? (
                        snapshots.map((snapshot, i) => {
                          // Public blockers remain in the stored snapshots and final
                          // range; they do not need a separate action-path control.
                          if (snapshot.kind === "board") return null;
                          const step = rangeStepView(
                            snapshots,
                            i,
                            node.botRange!,
                          );
                          return (
                            <button
                              type="button"
                              key={i}
                              aria-pressed={rangeStep === i}
                              onClick={() => setRangeStep(i)}
                              aria-label={`查看${snapshotLabel(snapshot)}后的范围`}
                            >
                              <span>{snapshotLabel(snapshot)}</span>
                              <i
                                style={
                                  {
                                    "--range-width": `${Math.max(1, (snapshot.combos.length / 1326) * 100)}%`,
                                  } as React.CSSProperties
                                }
                              />
                              <b>{snapshot.combos.length}</b>
                              <small className={s.stepMetrics}>
                                {snapshot.kind === "prior" ? (
                                  "起始范围 · 尚未按动作筛选"
                                ) : (
                                  <>
                                    {step.retainedFrequency === undefined
                                      ? "本步频率未保存"
                                      : `本步动作频率 ${probabilityLabel(step.retainedFrequency)}`}
                                    {step.removedByAction !== undefined &&
                                      ` · 动作排除 ${step.removedByAction} 组合`}
                                    {!!step.boardRemoved &&
                                      ` · 公共牌阻断 ${step.boardRemoved} 组合`}
                                  </>
                                )}
                              </small>
                            </button>
                          );
                        })
                      ) : (
                        <>
                          {[
                            {
                              sequence: -1,
                              street: node.street,
                              candidateCount: rangeStart,
                            },
                            ...(node.botRange.steps ?? []),
                          ].map((step, i, all) => {
                            if (all.length > 5 && i > 0 && i < all.length - 3)
                              return null;
                            const count = Number(
                                step.candidateCount ?? step.remaining ?? 0,
                              ),
                              max = rangeStart || 1;
                            return (
                              <div key={`${step.sequence}:${i}`}>
                                <span>
                                  {i === 0
                                    ? "范围起点"
                                    : `${streetNames[step.street]} · ${step.action ? actionName(step.action, node.bigBlind ?? 100) : `行动 ${step.sequence + 1}`}`}
                                </span>
                                <i
                                  style={
                                    {
                                      "--range-width": `${Math.max(1, (100 * count) / max)}%`,
                                    } as React.CSSProperties
                                  }
                                />
                                <b>{count}</b>
                                {node.practicalPolicy &&
                                  step.retainedFrequency !== undefined && (
                                    <small>{`范围加权频率 ${probabilityLabel(step.retainedFrequency)} · ${step.reason ?? "近似动作似然"}`}</small>
                                  )}
                              </div>
                            );
                          })}
                        </>
                      )}
                    </div>
                    {snapshots && rangeStep !== undefined && (
                      <>
                        <button
                          type="button"
                          onClick={() => setRangeStep(undefined)}
                        >
                          查看当前决定的最终范围
                        </button>
                        <small>
                          此处切换历史范围；下方曲线与EV仍属于当前决定的固定解。
                        </small>
                        <p
                          className={s.stepReason}
                          aria-label="所选范围步骤依据"
                        >
                          {selectedStep?.reason}
                        </p>
                      </>
                    )}
                    {!snapshots && !node.practicalPolicy && (
                      <small>
                        此旧报告只有各步计数，重新分析后可逐步查看当时的具体组合。
                      </small>
                    )}
                    <BotRangeDetails
                      key={`${report?.reportId}:${node.sequence}:${rangeStep ?? "final"}`}
                      weights={
                        selectedSnapshot
                          ? selectedStep?.weights
                          : node.botRange.weights
                      }
                      board={selectedSnapshot?.board ?? node.board}
                      title={
                        selectedSnapshot
                          ? `${snapshotLabel(selectedSnapshot)}后的实际范围`
                          : node.practicalPolicy
                            ? "查看近似条件范围"
                            : undefined
                      }
                      defaultOpen={selectedSnapshot !== undefined}
                      actionFrequencies={
                        selectedSnapshot?.kind === "action"
                          ? selectedStep?.actionFrequencies
                          : undefined
                      }
                    />
                  </>
                )}
              </div>
            )}
            {botTarget && report && (
              <HeroRangeDetails
                key={`hero-range:${report.reportId}:${node.sequence}`}
                report={report}
                node={node}
                hand={hand}
              />
            )}
          </div>
        </div>
      )}
      <BotTheoryDetails key={hand.id} handId={hand.id} />
      <details>
        <summary>自动范围与计算条件</summary>
        <p>
          {botTarget
            ? "Bot范围由当手实际执行版本和此前公开行动重建；" +
              heroRangeDescription(node?.heroRangeModel)
            : report?.referenceHash
              ? `范围来自已接纳翻前来源，按公开行动条件化；固定来源 ${report.referenceHash}。更换假设范围选项不会改变该来源范围。`
              : rangeNotice}
        </p>
        {botTarget &&
          node?.botRange?.provider.startsWith("hu-cfr-reference/") && (
            <p>
              该Bot版本提供100BB候选翻前频率，深度、盲注或路径不匹配时使用冻结核心；以当手执行记录为准。读取一致不代表频率已获GTO认证，近似纯策略仍保留少量混合权重。
            </p>
          )}
        {!botTarget && (
          <label>
            <input
              type="checkbox"
              checked={useLatestReference}
              onChange={(e) => setUseLatestReference(e.target.checked)}
              disabled={historicalReport}
            />
            使用最新已接纳来源重新分析（保留旧报告）
          </label>
        )}
        <label>
          参考范围{" "}
          <select
            disabled={historicalReport || !!report?.referenceHash || botTarget}
            aria-label="自动分析参考范围"
            value={profile}
            onChange={(e) => setProfile(e.target.value as RangeProfile)}
          >
            {Object.entries(profileNames).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <span>改变选择后点击“重新分析”生成新报告。</span>
        {!report?.referenceHash && !botTarget && (
          <div className={s.rangeClasses}>
            {
              Object.keys(
                referenceRanges(
                  node?.board ?? [],
                  hand.heroCards,
                  0,
                  profile,
                )[0],
              ).length
            }{" "}
            个 Hero 参考组合（按当前公共牌排除死牌）
          </div>
        )}
        {node?.rangeClasses && (
          <>
            <label>
              查看范围
              <select
                aria-label="查看自动范围"
                value={rangePlayer}
                onChange={(e) =>
                  setRangePlayer(Number(e.target.value) as 0 | 1)
                }
              >
                <option value={0}>
                  OOP{node.player === 0 ? " · Hero" : ""}
                </option>
                <option value={1}>
                  IP{node.player === 1 ? " · Hero" : ""}
                </option>
              </select>
            </label>
            <p>该固定分析：{node.rangeCounts?.[rangePlayer]} 个具体组合</p>
            <div className={s.matrix} aria-label="自动参考范围矩阵">
              {handClasses.map((h) => (
                <span
                  key={h.label}
                  data-in-range={node.rangeClasses![rangePlayer].includes(
                    h.label,
                  )}
                >
                  {h.label}
                </span>
              ))}
            </div>
          </>
        )}
        <p>
          翻前只提供精确匹配的固定表频率；未覆盖时保留事实。翻后使用当前街局部参考，后续街模型有简化。历史模拟仅供追溯，不用于判错。
        </p>
        <p>
          完整练习备份保留原手；自动报告可在导入后重建，真实案例与原生解随研究备份另存。
        </p>
      </details>
      <details>
        <summary>参考库与导入</summary>
        <StrategyLibrary />
      </details>
    </section>
  );
}
