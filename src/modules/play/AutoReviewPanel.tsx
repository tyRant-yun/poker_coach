import { openReviewResearch } from "./research-navigation";
import { useEffect, useState } from "react";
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
  const [report, setReport] = useState<ReviewReport>(),
    [error, setError] = useState(""),
    [street, setStreet] = useState(0),
    [profile, setProfile] = useState<RangeProfile>("standard"),
    [busy, setBusy] = useState(false),
    [rangePlayer, setRangePlayer] = useState<0 | 1>(0);
  const [useLatestReference, setUseLatestReference] = useState(false);
  const [target, setTarget] = useState<ReviewTarget>("bot");
  const [rangeStep, setRangeStep] = useState<number>();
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
  const previewPriority = preview
    ? [...(report?.nodes ?? [])].sort(
        (a, b) =>
          Number(b.gapBb !== undefined) - Number(a.gapBb !== undefined) ||
          Number(b.marked) - Number(a.marked) ||
          (b.gapBb ?? 0) - (a.gapBb ?? 0),
      )[0]?.sequence
    : undefined;
  const activeDecision = decision ?? previewPriority;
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
    const n = hand.decisions.find((n) => n.sequence === activeDecision);
    if (n) setStreet(n.street);
  }, [activeDecision, hand]);
  async function mutate(tool: "game_review_retry" | "game_review_cancel") {
    setBusy(true);
    setError("");
    try {
      const r = await gameCall<ReviewReport>(tool, {
        handId: hand.id,
        ...(tool === "game_review_retry"
          ? { profile, useLatestReference, target }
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
      report?.nodes.filter((n) => n.status === "completed").length ?? 0;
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
    snapshot.kind === "prior"
      ? "初始先验"
      : snapshot.kind === "board"
        ? `${streetNames[snapshot.street]} · 公共牌过滤`
        : `${streetNames[snapshot.street]} · 行动 ${snapshot.sequence! + 1}`;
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
            真实局部分析 {completed} / {hand.decisions.length} 个决定 ·
            未覆盖节点保留事实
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
          有参考 EV 差
          <strong>
            {summary?.evaluated ?? 0} / {hand.decisions.length} 个决定
          </strong>
        </span>
        <span>
          待分析<strong>{summary?.pending ?? "准备中"}</strong>
        </span>
        <span>
          未评价<strong>{summary?.unknown ?? "准备中"}</strong>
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
          {report.nodes.map((n) => (
            <button
              key={n.sequence}
              aria-pressed={activeDecision === n.sequence}
              disabled={selectionBusy}
              onClick={() => onSelect(n.sequence)}
            >
              <small>
                {streetNames[n.street]} · {n.sequence + 1}
                {n.marked ? " · 疑问" : ""}
              </small>
              {n.gapBb === undefined || policyModelWarning(n) ? (
                <span>
                  {["queued", "running"].includes(n.status)
                    ? "待分析"
                    : policyModelWarning(n)
                      ? "已估计 · 策略有缺陷"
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
                            ...report.nodes.map((x) => x.gapBb ?? 0),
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
              const n = hand.decisions.find((n) => n.street === i);
              if (n) onSelect(n.sequence);
            }}
          >
            {label}
            <span>
              {hand.decisions.filter((n) => n.street === i).length} 次决定
            </span>
          </button>
        ))}
      </nav>
      <div className={s.nodes}>
        {hand.decisions
          .filter((n) => n.street === street)
          .map((n) => (
            <button
              key={n.sequence}
              aria-pressed={activeDecision === n.sequence}
              disabled={selectionBusy}
              onClick={() => onSelect(n.sequence)}
            >
              决策 {n.sequence + 1} ·{" "}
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
        !busyReport && (
          <p>
            {report?.preflopFlowError ??
              "此报告未保存完整翻前行动范围；重新分析可生成 limp、check 等逐步筛选。行动前对手尚未行动时，全组合先验属于正常状态。"}
          </p>
        )}
      {!hand.decisions.some((n) => n.street === street) && (
        <p>该街没有 Hero 决策（未到达该街、已弃牌或已全下）。</p>
      )}
      {!node && hand.decisions.some((n) => n.street === street) && (
        <p>
          {nodes.length
            ? "选择一个决定，查看当时价格与分析依据。"
            : "正在准备原始决策事实…"}
        </p>
      )}
      {node && (
        <div className={s.detail}>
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
          {node.street === 0 && node.actions && (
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
          )}
          {node.botRange && (
            <div className={s.rangeOverview} aria-label="Bot范围匹配与筛选">
              <strong>
                {node.botRange.status === "available"
                  ? "Bot范围已重建"
                  : "Bot范围未匹配"}{" "}
                · {node.botRange.provider}
              </strong>
              {node.botRange.status === "available" && (
                <>
                  <span>
                    当前对手 {node.botRange.positiveCombos} 个组合 ·
                    公共行动条件范围
                  </span>
                  <div className={s.rangeFlow} aria-label="对手范围筛选路径">
                    {snapshots ? (
                      snapshots.map((snapshot, i) => (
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
                        </button>
                      ))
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
                                  ? "公共牌过滤"
                                  : `${streetNames[step.street]} · 行动 ${step.sequence + 1}`}
                              </span>
                              <i
                                style={
                                  {
                                    "--range-width": `${Math.max(1, (100 * count) / max)}%`,
                                  } as React.CSSProperties
                                }
                              />
                              <b>{count}</b>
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
                    </>
                  )}
                  {!snapshots && (
                    <small>
                      此旧报告只有各步计数，重新分析后可逐步查看当时的具体组合。
                    </small>
                  )}
                  <small>
                    {node.botRange.steps?.length
                      ? hand.players === 6
                        ? "按当手Bot策略回放筛选，非多人联合后验或跨手混合范围。"
                        : "按当手Bot策略回放筛选；私牌阻断在联合组合中处理。"
                      : "尚无该Bot的自有动作，当前仍是全组合先验。"}
                  </small>
                  <BotRangeDetails
                    key={`${report?.reportId}:${node.sequence}:${rangeStep ?? "final"}`}
                    weights={
                      selectedSnapshot
                        ? (selectedSnapshot.weights ??
                          Object.fromEntries(
                            selectedSnapshot.combos.map((c) => [c, 1]),
                          ))
                        : node.botRange.weights
                    }
                    board={selectedSnapshot?.board ?? node.board}
                    title={
                      selectedSnapshot
                        ? `${snapshotLabel(selectedSnapshot)}后的实际范围`
                        : undefined
                    }
                    defaultOpen={selectedSnapshot !== undefined}
                  />
                </>
              )}
            </div>
          )}
          {!node.actions && (
            <p className={s.boundary}>{node.reason.split("。")[0]}。</p>
          )}
          {node.referenceStrategy && (
            <div aria-label="来源策略频率（无EV评价）">
              {node.referenceStrategy.map((a) => (
                <p key={a.action}>
                  {actionName(a.action, hand.sng?.bigBlind ?? 100)} ·{" "}
                  {probabilityLabel(a.frequency)}
                </p>
              ))}
              <small>来源未包含行动EV，这些频率不用于计算损失或判错。</small>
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
                {node.botRange.sourceHash}；条件范围：{node.botRange.rangeHash}
                。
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
          {node.solutionId && (
            <SolvedRangeComparison
              key={`${report?.reportId}:${node.sequence}`}
              solutionId={node.solutionId}
              labels={
                node.player === undefined
                  ? undefined
                  : node.player === 0
                    ? ["Hero · OOP", "Bot · IP"]
                    : ["Bot · OOP", "Hero · IP"]
              }
              path={node.path ?? []}
              turnPath={node.turnPath}
              hero={
                node.player === undefined
                  ? undefined
                  : { player: node.player, combo: hand.heroCards.join("") }
              }
            />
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
                {node.estimate || node.postflopModel
                  ? advice.title
                  : node.actions?.length && node.gapBb !== undefined
                    ? node.gapBb < 0.01
                      ? "当前模型下行动价值接近"
                      : `优先比较 ${actionName(node.actions.reduce((a, b) => (a.evBb > b.evBb ? a : b)).action, hand.sng?.bigBlind ?? 100)}`
                    : "此节点暂无可用EV比较"}
              </strong>
              {node.actions && (
                <p>
                  {node.postflopModel
                    ? advice.detail
                    : node.botRange
                      ? "比较同一Bot条件范围下的候选动作；其他街和未覆盖尺度不据此评分。"
                      : advice.detail}
                </p>
              )}
            </div>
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
              图形深入研究
            </button>
          )}
        </div>
      )}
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
          Bot目标支持翻前固定策略模型EV估计及翻牌/转牌/河牌当前街多尺度参考；置信区间、范围来源和后续街模型分别展示。未覆盖不记零，旧报告保留原模型。
        </p>
        <p>
          完整练习备份保留原手；自动报告可在导入后重建，真实案例与原生解随研究备份另存。
        </p>
      </details>
      <StrategyLibrary />
    </section>
  );
}
