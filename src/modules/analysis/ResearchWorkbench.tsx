import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { TurnPath } from "../../../contracts/solver/turn";
import { ComboCards } from "../../shared/ui";
import { actionLabel, type ActionSizeContext } from "./action-label";
import { RangeDistributionChart } from "./RangeDistributionChart";
import { readRangeComparison } from "./range-comparison-client";
import {
  ActionDistribution,
  HeroEvChart,
  ResultMatrix,
  actionColor,
  type ResultRow,
} from "./ResultViews";
import {
  actionComposition,
  comboHand,
  comboKey,
  equityBuckets,
  filterEquityRows,
  handComboDetails,
  rangeClasses,
  rangeResultRows,
  rangeSelectionStats,
  type EquityBucket,
} from "./workbench-data";
import s from "./ResearchWorkbench.module.css";
import {
  researchStreetTargets,
  type ResearchStreetTarget,
} from "./chart-street-navigation";

type Metric = "strategy" | "weight" | "equity" | "ev";
type Tab = "strategy" | "ranges" | "composition";
type Props = {
  evScale?: number;
  rows: ResultRow[];
  classes: { hand: string; probability: number | null }[];
  actions: string[];
  sizeContext?: ActionSizeContext;
  heroRow?: ResultRow;
  hero: string;
  player: 0 | 1;
  solutionId: string;
  path: number[];
  turnPath?: TurnPath;
  board: string[];
  loading: boolean;
  error?: string;
  metric: Metric;
  onMetric: (metric: Metric) => void;
  onInspect: (combo: string) => void;
  pathLabels?: string[];
  nodeReady?: boolean;
  onNavigatePath?: (target: ResearchStreetTarget) => void;
};
const tabs = [
  ["strategy", "策略"],
  ["ranges", "双方范围"],
  ["composition", "动作构成"],
] as const;
const metrics = [
  ["strategy", "策略"],
  ["weight", "范围占比"],
  ["equity", "权益"],
  ["ev", "EV"],
] as const;
const percent = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value)
    ? `${(value * 100).toFixed(1)}%`
    : "未知";
const bb = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value)
    ? `${value.toFixed(3)} bb`
    : "未知";

/** A new immutable node identity remounts all local selections and pending reads. */
export function ResearchWorkbench(props: Props) {
  const [tab, setTab] = useState<Tab>("strategy");
  const [visited, setVisited] = useState<{
    solutionId: string;
    nodes: ResearchStreetTarget[];
  }>({ solutionId: props.solutionId, nodes: [] });
  const identity = JSON.stringify([
    props.solutionId,
    props.path,
    props.turnPath,
    props.player,
    props.board,
  ]);
  useEffect(() => setTab("strategy"), [props.solutionId]);
  useEffect(() => {
    if (!props.nodeReady || props.loading || props.error) return;
    const current: ResearchStreetTarget = {
      board: [...props.board],
      path: [...props.path],
      turnPath: props.turnPath ? [...props.turnPath] : undefined,
      labels: [...(props.pathLabels ?? [])],
    };
    setVisited((previous) => {
      const nodes =
        previous.solutionId === props.solutionId
          ? previous.nodes.filter(
              (n) => n.board.length !== current.board.length,
            )
          : [];
      return { solutionId: props.solutionId, nodes: [...nodes, current] };
    });
  }, [identity, props.nodeReady, props.loading, props.error]);
  const targets = researchStreetTargets(
    {
      board: props.board,
      path: props.path,
      turnPath: props.turnPath,
      labels: props.pathLabels ?? [],
    },
    visited.solutionId === props.solutionId ? visited.nodes : [],
  );
  return (
    <WorkbenchNode
      key={identity}
      {...props}
      tab={tab}
      setTab={setTab}
      streetOptions={([1, 2, 3] as const).map((street) => ({
        street,
        board: targets[street]?.board,
        available: !!props.onNavigatePath && !!targets[street],
        reason: "该街尚无同一研究路径的可读节点，请先沿行动路径发牌",
      }))}
      onSelectStreet={(street) => {
        const target = targets[street];
        if (target) props.onNavigatePath?.(target);
      }}
    />
  );
}

function WorkbenchNode(
  props: Props & {
    tab: Tab;
    setTab: (tab: Tab) => void;
    streetOptions: import("./chart-street-navigation").ChartStreetOption[];
    onSelectStreet: (
      street: import("./chart-street-navigation").ChartStreet,
    ) => void;
  },
) {
  const {
    rows,
    classes,
    actions,
    sizeContext,
    heroRow,
    hero,
    player,
    solutionId,
    path,
    turnPath,
    board,
    loading,
    error,
    metric,
    onMetric,
    onInspect,
    tab,
    setTab,
  } = props;
  const id = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [hand, setHand] = useState(heroRow?.hand || comboHand(hero) || "AA");
  const [bucket, setBucket] = useState<EquityBucket>("all");
  const [rangeHands, setRangeHands] = useState<[string, string]>(["AA", "AA"]);
  const [rangeMetric, setRangeMetric] = useState<"weight" | "equity" | "ev">(
    "equity",
  );
  const [selectedActions, setSelectedActions] = useState<string[] | null>(null);
  const [rangeTick, setRangeTick] = useState(0);
  const [rangeError, setRangeError] = useState("");
  const [ranges, setRanges] = useState<{
    key: string;
    value: Awaited<ReturnType<typeof readRangeComparison>>;
  }>();
  const rangeKey = JSON.stringify([solutionId, path, turnPath, props.evScale]);
  useEffect(() => {
    if (tab !== "ranges" || ranges?.key === rangeKey || loading || error)
      return;
    let active = true;
    setRangeError("");
    void readRangeComparison({
      solutionId,
      path,
      turnPath,
      cancelled: () => !active,
      evScale: props.evScale,
    })
      .then((value) => {
        if (active) setRanges({ key: rangeKey, value });
      })
      .catch((reason) => {
        if (active) setRangeError(String(reason));
      });
    return () => {
      active = false;
    };
  }, [tab, rangeKey, rangeTick, loading, error]);

  const composition = useMemo(
    () =>
      actionComposition(
        rows,
        actions.flatMap((action, index) =>
          selectedActions === null || selectedActions.includes(action)
            ? [index]
            : [],
        ),
      ),
    [rows, actions, selectedActions],
  );
  const frequencies = actionComposition(
    rows,
    actions.map((_, index) => index),
  );
  const rangeActions = actions.map((action, index) => {
    const value = actionComposition(rows, [index]);
    return {
      action,
      frequency:
        value.totalMass !== null &&
        value.totalMass > 0 &&
        value.selectedMass !== null
          ? value.selectedMass / value.totalMass
          : null,
    };
  });
  const visibleRows = loading || error ? [] : rows;
  const details = handComboDetails(hand, visibleRows, board);
  const observed =
    !loading && !error
      ? heroRow && comboKey(heroRow.combo) === comboKey(hero)
        ? heroRow
        : rows.find((row) => comboKey(row.combo) === comboKey(hero))
      : undefined;
  const emptyHero: ResultRow = {
    combo: hero,
    hand: comboHand(hero),
    conditionalProbability: null,
    allocation: null,
    equity: null,
    evBb: null,
    actionEvBb: null,
    availability: "unknown",
  };

  function navigateTabs(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    const next =
      event.key === "ArrowRight"
        ? (index + 1) % tabs.length
        : event.key === "ArrowLeft"
          ? (index + tabs.length - 1) % tabs.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? tabs.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    setTab(tabs[next][0]);
    tabRefs.current[next]?.focus();
  }

  return (
    <section className={s.root} aria-label="固定解研究工作台">
      <header className={s.heading}>
        <div>
          <p className={s.eyebrow}>
            当前查看 · {player === 0 ? "OOP · 先行动方" : "IP · 后行动方"}
          </p>
          <h3>策略与范围</h3>
        </div>
        <span className={s.nodeTag}>点击牌类查看花色组合</span>
      </header>
      <div className={s.tabs} role="tablist" aria-label="研究视图">
        {tabs.map(([value, label], index) => (
          <button
            key={value}
            type="button"
            role="tab"
            id={`${id}-tab-${value}`}
            aria-selected={tab === value}
            aria-controls={`${id}-panel-${value}`}
            tabIndex={tab === value ? 0 : -1}
            ref={(element) => {
              tabRefs.current[index] = element;
            }}
            onClick={() => setTab(value)}
            onKeyDown={(event) => navigateTabs(event, index)}
          >
            {label}
          </button>
        ))}
      </div>
      {loading && (
        <p className={s.notice} role="status">
          正在读取当前节点完整范围与策略…
        </p>
      )}
      {error && (
        <p className={s.error} role="alert">
          当前节点读取失败：{error}
        </p>
      )}
      {!loading && !error && frequencies.totalMass === 0 && (
        <p className={s.notice} role="status">
          当前路径零到达，没有可用策略或范围均值。
        </p>
      )}
      {!loading && !error && frequencies.totalMass === null && (
        <p className={s.notice} role="status">
          当前范围的条件概率不完整，未知权重保留为空，完整范围统计暂不可用。
        </p>
      )}
      <div
        role="tabpanel"
        id={`${id}-panel-strategy`}
        aria-labelledby={`${id}-tab-strategy`}
        hidden={tab !== "strategy"}
        aria-busy={loading}
        tabIndex={0}
      >
        <div className={s.strategyGrid}>
          <section className={s.matrixPanel} aria-label="策略矩阵与范围行动">
            <div className={s.controls} aria-label="矩阵视图">
              {metrics.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={metric === value}
                  onClick={() => onMetric(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <ResultMatrix
              rows={visibleRows}
              classes={loading || error ? [] : classes}
              actions={actions}
              metric={metric}
              selected={hand}
              onSelect={setHand}
            />
            {!loading && !error && (
              <ActionDistribution
                values={rangeActions}
                sizeContext={sizeContext}
                emptyMessage="当前范围无可用行动分布；零到达或非当前行动方保持未知。"
              />
            )}
          </section>
          <aside className={s.comboPanel} aria-label="具体组合明细">
            <div className={s.panelHeading}>
              <h4>{hand} · 具体组合</h4>
              <span>{details.length} 个理论组合</span>
            </div>
            <p className={s.hint}>
              动作频率为拿到该组合时的选择比例。点击可用组合查看行动EV；公共牌冲突与范围外组合保留状态。
            </p>
            <div className={s.comboList}>
              {details.map(({ combo, row, blocked, reason }) => (
                <article
                  key={combo}
                  className={s.combo}
                  aria-label={`${combo} 组合频率`}
                >
                  <div className={s.comboHeading}>
                    <ComboCards combo={combo} />
                    <span>
                      条件占比{" "}
                      <b>
                        {blocked
                          ? "未知"
                          : percent(row?.conditionalProbability)}
                      </b>
                    </span>
                  </div>
                  {loading ? (
                    <p className={s.hint}>正在读取…</p>
                  ) : error ? (
                    <p className={s.hint}>当前节点数据读取失败</p>
                  ) : reason ? (
                    <p className={s.hint}>{reason} · 无动作频率</p>
                  ) : (
                    <>
                      <div className={s.comboActions}>
                        {actions.length ? (
                          actions.map((action, index) => (
                            <div key={action}>
                              <span>
                                <i
                                  style={{
                                    background: actionColor(action, actions),
                                  }}
                                />
                                {actionLabel(action, sizeContext)}
                              </span>
                              <b>{percent(row?.allocation?.[index])}</b>
                            </div>
                          ))
                        ) : (
                          <p className={s.hint}>当前节点无后续行动</p>
                        )}
                      </div>
                      <button
                        type="button"
                        className={s.inspect}
                        aria-pressed={comboKey(hero) === comboKey(combo)}
                        onClick={() => onInspect(combo)}
                      >
                        查看此组合EV
                      </button>
                    </>
                  )}
                </article>
              ))}
            </div>
            <div className={s.heroSummary}>
              <strong>关注手牌 {hero || "尚未选择"}</strong>
              <span>
                权益 {percent(observed?.equity)} · EV {bb(observed?.evBb)}
              </span>
            </div>
            <HeroEvChart
              row={observed ?? emptyHero}
              actions={actions}
              sizeContext={sizeContext}
            />
            {!observed && (
              <p className={s.hint}>
                Hero 在当前节点的数据未知；未将缺失 EV 记为零。
              </p>
            )}
          </aside>
        </div>
      </div>
      <div
        role="tabpanel"
        id={`${id}-panel-ranges`}
        aria-labelledby={`${id}-tab-ranges`}
        hidden={tab !== "ranges"}
        tabIndex={0}
      >
        {tab === "ranges" &&
          !loading &&
          !error &&
          (rangeError ? (
            <div className={s.error} role="alert">
              <p>双方范围读取失败：{rangeError}</p>
              <button
                type="button"
                onClick={() => setRangeTick((tick) => tick + 1)}
              >
                重新读取双方范围
              </button>
            </div>
          ) : ranges?.key !== rangeKey ? (
            <p className={s.notice} role="status">
              正在读取同一固定解节点的双方完整范围…
            </p>
          ) : (
            <>
              <p className={s.hint}>
                曲线、整体平均权益与平均范围 EV
                始终使用双方完整范围，不随下方权益筛选变化。矩阵和组合列表显示筛选结果，概率仍以完整范围为分母。
              </p>
              <RangeDistributionChart
                key={rangeKey}
                series={ranges.value.series}
                hero={{ player, combo: hero }}
                quality={ranges.value.quality}
                board={ranges.value.board}
                streetOptions={props.streetOptions}
                onSelectStreet={props.onSelectStreet}
              />
              <div className={s.filterBar}>
                <fieldset className={s.bucketControls}>
                  <legend>权益区间筛选</legend>
                  {equityBuckets.map(({ id: value, label }) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={bucket === value}
                      onClick={() => setBucket(value)}
                    >
                      {label}
                    </button>
                  ))}
                </fieldset>
                <fieldset className={s.bucketControls}>
                  <legend>双方范围矩阵指标</legend>
                  {metrics
                    .filter(([value]) => value !== "strategy")
                    .map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={rangeMetric === value}
                        onClick={() =>
                          setRangeMetric(value as "weight" | "equity" | "ev")
                        }
                      >
                        {label}
                      </button>
                    ))}
                </fieldset>
              </div>
              <div className={s.rangeGrid}>
                {ranges.value.series.map((series, index) => {
                  const filtered = filterEquityRows(series.rows, bucket);
                  const stats = rangeSelectionStats(filtered);
                  const whole = rangeSelectionStats(series.rows);
                  const list = filtered.filter(
                    (row) =>
                      (row.hand ?? comboHand(row.combo)) === rangeHands[index],
                  );
                  return (
                    <section
                      key={index}
                      className={s.rangePanel}
                      aria-label={`${series.label} 范围筛选`}
                    >
                      <div className={s.panelHeading}>
                        <h4>{series.label}</h4>
                        <span>
                          完整范围 {whole.positiveCombos} 个正概率组合
                        </span>
                      </div>
                      <p className={s.selectionStats} aria-live="polite">
                        筛选组合数 {stats.positiveCombos} · 概率质量{" "}
                        {percent(stats.mass)}
                        {whole.mass === 0 ? " · 当前路径零到达" : ""}
                      </p>
                      <ResultMatrix
                        label={`${series.label}范围矩阵`}
                        rows={rangeResultRows(filtered)}
                        classes={rangeClasses(filtered)}
                        actions={actions}
                        metric={rangeMetric}
                        selected={rangeHands[index]}
                        onSelect={(value) =>
                          setRangeHands((current) =>
                            index === 0
                              ? [value, current[1]]
                              : [current[0], value],
                          )
                        }
                      />
                      <h5>{rangeHands[index]} · 筛选后组合</h5>
                      <div className={s.rangeList}>
                        {list.length ? (
                          list.map((row) => (
                            <div key={row.combo} className={s.rangeRow}>
                              <strong>{row.combo}</strong>
                              <span>
                                条件占比 {percent(row.conditionalProbability)}
                              </span>
                              <span>
                                权益 {percent(row.equity)} · EV {bb(row.evBb)}
                              </span>
                            </div>
                          ))
                        ) : (
                          <p className={s.hint}>
                            当前牌类在此筛选下没有组合；缺失数据不记为零。
                          </p>
                        )}
                      </div>
                    </section>
                  );
                })}
              </div>
              {bucket !== "all" && (
                <p className={s.hint}>
                  权益未知的组合不归入数值区间；选择“全部”可保留这些组合。筛选组合数仅计已知正条件概率组合。
                </p>
              )}
            </>
          ))}
      </div>
      <div
        role="tabpanel"
        id={`${id}-panel-composition`}
        aria-labelledby={`${id}-tab-composition`}
        hidden={tab !== "composition"}
        tabIndex={0}
      >
        {!loading && !error && (
          <>
            <h4>当前行动方的动作构成</h4>
            {sizeContext?.actor !== undefined &&
              sizeContext.actor !== player && (
                <p className={s.notice}>
                  {sizeContext.actor === null
                    ? "当前节点没有行动方，暂无动作构成。"
                    : `当前选择的 ${player === 0 ? "OOP" : "IP"} 不是行动方；切换到 ${sizeContext.actor === 0 ? "OOP" : "IP"} 查看其动作构成。`}
                </p>
              )}
            <p className={s.hint}>
              以当前范围的条件概率加权，按权益区间分组。可以同时选择多个动作；其选择概率合并计算。未知权益单列，未知频率不填零。
            </p>
            <fieldset className={s.actionPicker}>
              <legend>选择动作（可多选）</legend>
              {actions.map((action) => (
                <label key={action}>
                  <input
                    type="checkbox"
                    checked={
                      selectedActions === null ||
                      selectedActions.includes(action)
                    }
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setSelectedActions((current) => {
                        const selected = current ?? actions;
                        return checked
                          ? [...selected, action]
                          : selected.filter((value) => value !== action);
                      });
                    }}
                  />
                  <i style={{ background: actionColor(action, actions) }} />
                  {actionLabel(action, sizeContext)}
                </label>
              ))}
              {!actions.length && (
                <p className={s.hint}>当前节点无可用动作。</p>
              )}
            </fieldset>
            <p className={s.selectionStats}>
              完整范围概率质量 {percent(composition.totalMass)} ·
              选定动作联合概率质量 {percent(composition.selectedMass)}
            </p>
            <div className={s.tableScroll}>
              <table className={s.compositionTable}>
                <caption>权益类别与选定动作的条件概率</caption>
                <thead>
                  <tr>
                    <th scope="col">权益类别</th>
                    <th scope="col">
                      类别占全范围
                      <br />
                      <small>P(类别)</small>
                    </th>
                    <th scope="col">
                      该类选择动作概率
                      <br />
                      <small>P(动作 | 类别)</small>
                    </th>
                    <th scope="col">
                      选定动作中类别占比
                      <br />
                      <small>P(类别 | 动作)</small>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {composition.buckets.map((item) => (
                    <tr key={item.id}>
                      <th scope="row">
                        {item.label}
                        <small>{item.positiveCombos} 个正概率组合</small>
                      </th>
                      <td>
                        {percent(item.rangeShare)}
                        <div className={s.miniTrack}>
                          <i
                            style={{
                              width: `${(item.rangeShare ?? 0) * 100}%`,
                            }}
                          />
                        </div>
                      </td>
                      <td>{percent(item.actionProbability)}</td>
                      <td>{percent(item.selectedShare)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className={s.hint}>
              类别占比的分母是完整范围；动作概率的分母是该权益类别；动作中类别占比的分母是所有选定动作的联合概率质量。零到达或分母为零时显示“未知”。
            </p>
          </>
        )}
      </div>
    </section>
  );
}
