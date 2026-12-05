import { useId, useMemo, useRef, useState } from "react";
import { Board, ComboCards } from "../../shared/ui";
import { probabilityLabel } from "../play/probability-label";
import {
  distributionSegments,
  summarizeRange,
  adjacentQuantile,
  quantileLabel,
  segmentAtQuantile as atQuantile,
  type DistributionMetric,
  type RangeDistributionSeries,
} from "./range-distribution";
import s from "./RangeDistributionChart.module.css";
import type { ChartStreet, ChartStreetOption } from "./chart-street-navigation";

type Segment = NonNullable<ReturnType<typeof distributionSegments>>[number];

const percent = (value: number | null) =>
  value !== null && Number.isFinite(value) ? probabilityLabel(value) : "未知";
const bb = (value: number | null) =>
  value !== null && Number.isFinite(value) ? `${value.toFixed(2)} bb` : "未知";
const metricValue = (value: number | null, metric: DistributionMetric) =>
  metric === "equity" ? percent(value) : bb(value);

function comboKey(combo: string) {
  const cards = combo.replace(/\s/g, "").match(/[AKQJT2-9][shdc]/gi);
  return cards?.length === 2
    ? cards
        .map((card) => card[0].toUpperCase() + card[1].toLowerCase())
        .sort()
        .join("")
    : combo;
}

export function RangeDistributionChart({
  series,
  hero,
  quality,
  board,
  streetOptions,
  onSelectStreet,
  rangeWarning,
}: {
  series: [RangeDistributionSeries, RangeDistributionSeries];
  hero?: { player: 0 | 1; combo: string };
  quality?: string;
  board: string[];
  streetOptions?: ChartStreetOption[];
  onSelectStreet?: (street: ChartStreet) => void;
  rangeWarning?: string;
}) {
  const [metric, setMetric] = useState<DistributionMetric>("equity");
  const [quantile, setQuantile] = useState(50);
  const lastRepeat = useRef(0);
  const id = useId();
  const data = useMemo(
    () =>
      series.map((item) => {
        const summary = summarizeRange(item.rows);
        const incompleteProbability = item.rows.some(
          (row) =>
            row.conditionalProbability === null ||
            !Number.isFinite(row.conditionalProbability) ||
            row.conditionalProbability < 0,
        );
        const segments = incompleteProbability
          ? null
          : distributionSegments(item.rows, metric);
        const reason = !item.rows.length
          ? "暂无范围数据"
          : incompleteProbability
            ? "条件概率不完整，分布与平均值未知"
            : summary.mass === 0
              ? "当前节点零到达，无可用分布"
              : !segments
                ? `正概率组合的${metric === "equity" ? "权益" : "EV"}不完整，无法绘制此分布`
                : null;
        return { ...item, summary, segments, incompleteProbability, reason };
      }),
    [series, metric],
  );
  const values = data.flatMap((item) =>
    (item.segments ?? []).map((segment) => segment.value),
  );
  const low = metric === "equity" ? 0 : Math.min(0, ...values);
  const high = metric === "equity" ? 1 : Math.max(0, ...values);
  const span = high - low;
  const minY = metric === "evBb" && span === 0 ? -1 : low;
  const maxY = metric === "evBb" && span === 0 ? 1 : high;
  const x = (value: number) => 88 + value * 604;
  const y = (value: number) => 274 - ((value - minY) / (maxY - minY)) * 230;
  const path = (segments: Segment[]) =>
    segments
      .map(
        (segment, index) =>
          `${index === 0 ? "M" : "L"}${x(segment.x0)},${y(segment.value)} H${x(segment.x1)}`,
      )
      .join(" ");
  const heroItem = hero ? data[hero.player] : undefined;
  const heroSegment = heroItem?.segments?.find(
    (segment) => comboKey(segment.combo) === comboKey(hero!.combo),
  );
  const hasCurve = data.some((item) => item.segments?.length);
  const street =
    board.length === 3
      ? "翻牌"
      : board.length === 4
        ? "转牌"
        : board.length === 5
          ? "河牌"
          : "街道未知";

  return (
    <section className={s.root} aria-labelledby={`${id}-title`}>
      <div className={s.header}>
        <div>
          <p className={s.eyebrow} aria-label="曲线当前街道">
            {street} · 当前固定解节点
          </p>
          <h3 id={`${id}-title`}>双方范围分布</h3>
        </div>
        <fieldset className={s.switch}>
          <legend className={s.srOnly}>选择分布指标</legend>
          {(["equity", "evBb"] as const).map((value) => (
            <label key={value}>
              <input
                type="radio"
                name={`${id}-metric`}
                value={value}
                checked={metric === value}
                onChange={() => setMetric(value)}
              />
              <span>{value === "equity" ? "权益分布" : "EV 分布"}</span>
            </label>
          ))}
        </fieldset>
      </div>

      <div className={s.streets} aria-label="曲线公共牌与街道">
        {[
          { label: "翻牌", cards: board.slice(0, 3) },
          { label: "转牌", cards: board.slice(3, 4) },
          { label: "河牌", cards: board.slice(4, 5) },
        ].map(({ label, cards }, index) => {
          const value = (index + 1) as ChartStreet;
          const target = streetOptions?.find(
            (option) => option.street === value,
          );
          const shownCards = cards;
          const enabled = !!onSelectStreet && !!target?.available;
          return (
            <button
              type="button"
              key={label}
              className={s.street}
              aria-current={street === label ? "step" : undefined}
              aria-label={`切换到${label}范围曲线`}
              disabled={!enabled || street === label}
              onClick={() => onSelectStreet?.(value)}
              title={
                street === label
                  ? "当前街道"
                  : enabled
                    ? `读取${label}节点的完整范围与权益`
                    : (target?.reason ?? "当前视图没有可切换的已求解节点")
              }
            >
              <strong>
                {label}
                {street === label ? " · 当前" : ""}
              </strong>
              {shownCards.length ? (
                <Board cards={shownCards} small />
              ) : (
                <span className={s.hint}>
                  {enabled ? "已有节点 · 可切换" : "当前节点未发出"}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <p className={s.hint}>
        按当前范围的{metric === "equity" ? "权益" : "EV"}
        从低到高排列；最右端是范围内最高值。
      </p>
      {rangeWarning && (
        <p className={s.unavailable} role="note">
          {rangeWarning}
        </p>
      )}
      <div className={s.summaries}>
        {data.map((item, player) => (
          <div className={s.summary} key={player}>
            <strong className={s.player}>
              <i className={player === 0 ? s.green : s.blue} />
              {item.label}
            </strong>
            <dl>
              <div>
                <dt>平均权益</dt>
                <dd>
                  {percent(
                    item.incompleteProbability ? null : item.summary.meanEquity,
                  )}
                </dd>
              </div>
              <div>
                <dt>平均范围 EV</dt>
                <dd>
                  {bb(
                    item.incompleteProbability ? null : item.summary.meanEvBb,
                  )}
                </dd>
              </div>
              <div>
                <dt>范围组合数</dt>
                <dd>
                  {!item.rows.length
                    ? "未知"
                    : `${item.summary.positiveCombos}${item.incompleteProbability ? "（已知）" : ""}`}
                </dd>
              </div>
            </dl>
            {item.reason && <p className={s.unavailable}>{item.reason}</p>}
          </div>
        ))}
      </div>

      <figure className={s.figure}>
        <p className={s.axisTitle}>
          {metric === "equity" ? "权益（%）" : "范围组合 EV（bb）"}
        </p>
        {hasCurve ? (
          <svg
            viewBox="0 0 720 322"
            className={s.chart}
            role="img"
            aria-labelledby={`${id}-svg-title ${id}-svg-desc`}
          >
            <title id={`${id}-svg-title`}>
              {metric === "equity" ? "权益" : "EV"}的条件概率加权分位阶梯图
            </title>
            <desc id={`${id}-svg-desc`}>
              横轴从弱到强，各方按当前指标独立排序，阶梯宽度为该组合的条件概率占比。
              绿实线为{series[0].label}，蓝虚线为{series[1].label}。
              可用图下滑块读取任意分位的两方组合和数值。
            </desc>
            {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
              const value = minY + (maxY - minY) * fraction;
              return (
                <g key={fraction}>
                  <line
                    x1="88"
                    x2="692"
                    y1={y(value)}
                    y2={y(value)}
                    className={s.grid}
                  />
                  <text
                    x="76"
                    y={y(value) + 7}
                    textAnchor="end"
                    className={s.tick}
                  >
                    {metric === "equity"
                      ? `${Math.round(value * 100)}`
                      : value.toFixed(Math.abs(value) < 10 ? 2 : 1)}
                  </text>
                  <text
                    x={x(fraction)}
                    y="310"
                    textAnchor="middle"
                    className={s.tick}
                  >
                    {fraction * 100}%
                  </text>
                </g>
              );
            })}
            {metric === "evBb" && minY < 0 && maxY > 0 && (
              <line x1="88" x2="692" y1={y(0)} y2={y(0)} className={s.zero} />
            )}
            <line
              x1={x(quantile / 100)}
              x2={x(quantile / 100)}
              y1="44"
              y2="274"
              className={s.cursor}
            />
            {data.map((item, player) =>
              item.segments ? (
                <g
                  key={player}
                  className={player === 0 ? s.greenCurve : s.blueCurve}
                >
                  <path d={path(item.segments)} className={s.curve} />
                  <circle
                    cx={x(quantile / 100)}
                    cy={y(atQuantile(item.segments, quantile / 100)!.value)}
                    r="5"
                    className={s.point}
                  />
                </g>
              ) : null,
            )}
            {heroSegment && (
              <g className={hero!.player === 0 ? s.greenCurve : s.blueCurve}>
                <circle
                  cx={x((heroSegment.x0 + heroSegment.x1) / 2)}
                  cy={y(heroSegment.value)}
                  r="9"
                  className={s.heroPoint}
                />
                <title>
                  Hero {hero!.combo}：{metricValue(heroSegment.value, metric)}
                </title>
              </g>
            )}
          </svg>
        ) : (
          <div className={s.empty}>当前指标暂无可绘制的完整范围分布</div>
        )}
        <figcaption>按当前条件概率累计的范围分位（弱→强）</figcaption>
      </figure>

      <div className={s.inspector}>
        <label className={s.sliderLabel} htmlFor={`${id}-quantile`}>
          查看范围分位 <strong>{quantileLabel(quantile)}</strong>
        </label>
        <input
          id={`${id}-quantile`}
          className={s.slider}
          type="range"
          min="0"
          max="100"
          step="any"
          value={quantile}
          disabled={!hasCurve}
          aria-valuetext={`${quantileLabel(quantile)} 范围分位`}
          aria-describedby={`${id}-inspection-hint`}
          onChange={(event) => setQuantile(Number(event.currentTarget.value))}
          onKeyDown={(event) => {
            const direction = ["ArrowRight", "ArrowUp"].includes(event.key)
              ? 1
              : ["ArrowLeft", "ArrowDown"].includes(event.key)
                ? -1
                : undefined;
            if (direction) {
              event.preventDefault();
              const now = performance.now();
              if (event.repeat && now - lastRepeat.current < 140) return;
              lastRepeat.current = now;
              setQuantile(
                (value) =>
                  100 *
                  adjacentQuantile(
                    data.map((d) => d.segments),
                    value / 100,
                    direction,
                  ),
              );
            } else if (
              ["Home", "End", "PageUp", "PageDown"].includes(event.key)
            ) {
              event.preventDefault();
              setQuantile((value) =>
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? 100
                    : Math.max(
                        0,
                        Math.min(
                          100,
                          value + (event.key === "PageUp" ? 10 : -10),
                        ),
                      ),
              );
            }
          }}
        />
        <div className={s.sliderControls}>
          <button
            type="button"
            aria-label="上一手范围组合"
            disabled={!hasCurve || quantile === 0}
            onClick={() =>
              setQuantile(
                100 *
                  adjacentQuantile(
                    data.map((d) => d.segments),
                    quantile / 100,
                    -1,
                  ),
              )
            }
          >
            ← 上一手
          </button>
          <button
            type="button"
            aria-label="下一手范围组合"
            disabled={!hasCurve || quantile === 100}
            onClick={() =>
              setQuantile(
                100 *
                  adjacentQuantile(
                    data.map((d) => d.segments),
                    quantile / 100,
                    1,
                  ),
              )
            }
          >
            下一手 →
          </button>
          <button
            type="button"
            disabled={!hasCurve}
            onClick={() => setQuantile(0)}
          >
            最左 0%
          </button>
          <button
            type="button"
            disabled={!hasCurve}
            onClick={() => setQuantile(100)}
          >
            最右 100%
          </button>
        </div>
        <p id={`${id}-inspection-hint`} className={s.hint}>
          方向键逐手，长按缓速；Home / End 到两端。100% 是范围端点，不是胜率。
        </p>
        <div className={s.readouts} aria-live="polite" aria-atomic="true">
          {data.map((item, player) => {
            const segment = atQuantile(item.segments, quantile / 100);
            const row = segment
              ? item.rows.find((candidate) => candidate.combo === segment.combo)
              : undefined;
            return (
              <div key={player} className={s.readout}>
                <strong className={s.player}>
                  <i className={player === 0 ? s.green : s.blue} />
                  {item.label}
                </strong>
                {segment && row ? (
                  <p>
                    <span
                      className={s.comboValue}
                      aria-label={`${item.label} 分位手牌 ${segment.combo}`}
                    >
                      <ComboCards combo={segment.combo} />
                      <b>{metricValue(segment.value, metric)}</b>
                    </span>
                    <span className={s.probability}>
                      当前条件概率 {percent(row.conditionalProbability)}
                    </span>
                  </p>
                ) : (
                  <p>组合与指标未知</p>
                )}
              </div>
            );
          })}
        </div>
        {hero && (
          <p className={s.hero}>
            <strong
              className={s.comboValue}
              aria-label={`Hero 手牌 ${hero.combo}`}
            >
              ○ Hero <ComboCards combo={hero.combo} />
            </strong>
            （{series[hero.player].label}
            ）：
            {heroSegment
              ? `${metricValue(heroSegment.value, metric)} · 范围分位 ${quantileLabel(heroSegment.x0 * 100)}–${quantileLabel(heroSegment.x1 * 100)}（圆环）`
              : "当前指标分位未知；组合可能不在正概率范围内，或数据不完整。"}
          </p>
        )}
      </div>
      {quality !== "target-met" && (
        <p className={s.note}>当前解的精度尚未确认，不用于确定判错。</p>
      )}
      <details className={s.note}>
        <summary>如何理解这张图</summary>
        <p>
          横轴是范围内组合的累计概率，纵轴是
          {metric === "equity" ? "对当前对手范围的权益" : "当前模型内的EV"}
          。两方独立排序，同一分位不表示两手牌互相对战。平均值按条件概率加权；范围
          EV 不是整手盈利。只包含当前范围中有正权重的组合。
        </p>
      </details>
    </section>
  );
}
