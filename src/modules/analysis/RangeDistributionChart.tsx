import { useId, useMemo, useState } from "react";
import { Board, ComboCards } from "../../shared/ui";
import {
  distributionSegments,
  summarizeRange,
  type DistributionMetric,
  type RangeDistributionSeries,
} from "./range-distribution";
import s from "./RangeDistributionChart.module.css";

type Segment = NonNullable<ReturnType<typeof distributionSegments>>[number];

const percent = (value: number | null) =>
  value !== null && Number.isFinite(value)
    ? `${(value * 100).toFixed(1)}%`
    : "未知";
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

function atQuantile(segments: Segment[] | null, quantile: number) {
  return segments?.find(
    (segment, index) => quantile < segment.x1 || index === segments.length - 1,
  );
}

export function RangeDistributionChart({
  series,
  hero,
  quality,
  board,
}: {
  series: [RangeDistributionSeries, RangeDistributionSeries];
  hero?: { player: 0 | 1; combo: string };
  quality?: string;
  board: string[];
}) {
  const [metric, setMetric] = useState<DistributionMetric>("equity");
  const [quantile, setQuantile] = useState(50);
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
        ].map(({ label, cards }) => (
          <div
            key={label}
            className={s.street}
            aria-current={street === label ? "step" : undefined}
          >
            <strong>
              {label}
              {street === label ? " · 当前" : ""}
            </strong>
            {cards.length ? (
              <Board cards={cards} small />
            ) : (
              <span className={s.hint}>当前节点未发出</span>
            )}
          </div>
        ))}
      </div>
      <p className={s.hint}>
        当前显示{street}
        节点的权益与EV；切换复盘决定或研究行动路径后，按该节点的公共牌和条件范围更新。权益包含后续未发公共牌的可能结果。
      </p>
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
                <dt>正概率组合数</dt>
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
          查看范围分位 <strong>{quantile.toFixed(1)}%</strong>
        </label>
        <input
          id={`${id}-quantile`}
          className={s.slider}
          type="range"
          min="0"
          max="100"
          step="0.1"
          value={quantile}
          disabled={!hasCurve}
          aria-valuetext={`${quantile.toFixed(1)}% 范围分位`}
          aria-describedby={`${id}-inspection-hint`}
          onChange={(event) => setQuantile(Number(event.currentTarget.value))}
        />
        <p id={`${id}-inspection-hint`} className={s.hint}>
          拖动或用方向键选择；同一分位对应各方独立排序后的组合。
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
              ? `${metricValue(heroSegment.value, metric)}，分位 ${(heroSegment.x0 * 100).toFixed(1)}%–${(heroSegment.x1 * 100).toFixed(1)}%（圆环标记区间中点）`
              : "当前指标分位未知；组合可能不在正概率范围内，或数据不完整。"}
          </p>
        )}
      </div>
      <p className={s.note}>
        平均值按当前条件概率加权，均来自当前固定解节点。范围 EV 不代表 Hero 单手
        EV 或整手盈利。
        {quality ? ` 解质量：${quality}。` : " 解质量：未知。"}
        质量未达标或未知时，不应把这些数值当作确定评估。
      </p>
    </section>
  );
}
