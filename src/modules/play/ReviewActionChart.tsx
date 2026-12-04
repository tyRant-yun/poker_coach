import { useId, useState } from "react";
import type { ReviewNode } from "./review";
import s from "./ReviewActionChart.module.css";
import { actionLabel } from "../analysis/action-label";
import { policyModelWarning } from "./feedback";

function actionName(action: string) {
  const amount = /^(bet|raise|all-in|allin)\((\d+)\)$/i.exec(action);
  if (amount) {
    const kind = amount[1].toLowerCase();
    const label =
      kind === "bet" ? "下注至" : kind === "raise" ? "加注至" : "全下至";
    return `${label} ${Number(amount[2]) / 100} bb`;
  }
  return (
    (
      {
        check: "过牌",
        fold: "弃牌",
        call: "跟注",
        raise: "下注/加注至",
        "all-in": "全下",
        allin: "全下",
      } as Record<string, string>
    )[action.toLowerCase()] ?? action
  );
}

function bb(value: number) {
  if (!Number.isFinite(value)) return "未知";
  return `${Math.abs(value) < 0.0005 ? "0.000" : value.toFixed(3)} bb`;
}

function percent(value: number) {
  if (!Number.isFinite(value)) return "未知";
  return value > 0 && value < 0.0005 ? "<0.1%" : `${(value * 100).toFixed(1)}%`;
}

export function ReviewActionChart({ node }: { node: ReviewNode }) {
  const [mode, setMode] = useState<"gap" | "ev">("gap");
  const id = useId();
  const actions = node.actions ?? [];
  const finiteEvs = actions.map((a) => a.evBb).filter(Number.isFinite);
  const best = finiteEvs.length ? Math.max(...finiteEvs) : Number.NaN;
  const values = actions.map((a) => (mode === "gap" ? a.evBb - best : a.evBb));
  const finiteValues = values.filter(Number.isFinite);
  let min = Math.min(0, ...finiteValues);
  let max = Math.max(0, ...finiteValues);
  if (min === max) {
    min = -1;
    max = mode === "gap" ? 0 : 1;
  }
  const position = (value: number) => 4 + ((value - min) / (max - min)) * 92;
  const zero = position(0);
  const ready =
    node.quality === "target-met" ||
    node.quality === "source-declared" ||
    node.quality === "model-estimate";
  const metric = mode === "gap" ? "距最佳行动的EV差" : "行动EV";
  const frequencyLabel = node.estimate ? "固定策略频率" : "同解频率";

  return (
    <section
      className={s.chart}
      aria-label="真实行动EV比较"
      aria-describedby={`${id}-help`}
    >
      {node.estimate && (
        <p role="status">
          固定策略模型估计 · {node.estimate.samples}组共同样本；差值区间{" "}
          {node.estimate.gapLowBb.toFixed(3)}～
          {node.estimate.gapHighBb.toFixed(3)} bb。区间含0时不判确定错误。
        </p>
      )}
      {policyModelWarning(node) && (
        <p role="note">{policyModelWarning(node)}</p>
      )}
      {node.estimate?.responseWarning && (
        <p role="note">{node.estimate.responseWarning}</p>
      )}
      <div className={s.heading}>
        <h4>行动比较</h4>
        <fieldset className={s.switch}>
          <legend className={s.srOnly}>选择EV图表基准</legend>
          {(
            [
              ["gap", "距最佳行动的EV差"],
              ["ev", "行动EV"],
            ] as const
          ).map(([value, label]) => (
            <label
              key={value}
              className={mode === value ? s.active : undefined}
            >
              <input
                type="radio"
                name={`${id}-metric`}
                value={value}
                checked={mode === value}
                onChange={() => setMode(value)}
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
      </div>
      <p id={`${id}-help`} className={s.help}>
        默认把本模型最佳行动设为 0，其余显示相差多少
        bb；切换「行动EV」可看真实正负值。{frequencyLabel}
        是该模型采用此行动的比例，并非对手频率或胜率。
        尺度同时标注底池比例和精确金额；加注比例按跟注后底池计算，受最小加注与有效筹码限制。
        {node.estimate &&
          "固定策略频率描述既有策略；EV是各候选对固定Bot的模拟收益，二者不等同。全下只作为有效筹码边界对照，不代表默认推荐。"}
      </p>
      {!ready && (
        <p className={s.notice} role="note">
          {node.quality ? "求解尚未达到质量目标" : "求解质量目标尚未确认"}
          ，以下差值仅供比较，不能作为确定评分。
        </p>
      )}
      {actions.length === 0 ? (
        <p className={s.help}>尚无可比较的行动EV。</p>
      ) : (
        <>
          <div className={s.columnHead} aria-hidden="true">
            <span>候选行动</span>
            <span>{metric}（bb）</span>
            <span>{frequencyLabel}</span>
          </div>
          <div className={s.axisRow}>
            <span className={s.axisLabel}>{metric} · bb</span>
            <div
              className={s.axis}
              role="img"
              aria-label={`横轴范围 ${bb(min)} 至 ${bb(max)}；零点为 ${mode === "gap" ? "本模型最佳行动" : "行动EV为零"}`}
            >
              <span className={s.axisMin} aria-hidden="true">
                {min.toFixed(3)}
              </span>
              {min < 0 && max > 0 && (
                <span
                  className={s.axisZero}
                  style={{ left: `${zero}%` }}
                  aria-hidden="true"
                >
                  0
                </span>
              )}
              <span className={s.axisMax} aria-hidden="true">
                {max.toFixed(3)}
              </span>
            </div>
          </div>
          <ul className={s.rows}>
            {actions.map((action, index) => {
              const chosen = node.chosenIndex === index;
              const gap = action.evBb - best;
              const value = values[index];
              const end = Number.isFinite(value) ? position(value) : zero;
              const own =
                node.heroInvestedBb ??
                (node.actionAmountOffset !== undefined
                  ? node.actionAmountOffset / (node.bigBlind ?? 100)
                  : undefined);
              const labelledAction = action.boundary
                ? action.action.replace(/^Raise/i, "AllIn")
                : action.action;
              const name = (
                node.street === 0 &&
                /^call$/i.test(action.action) &&
                node.limpAvailable
                  ? "补齐盲注（limp）"
                  : node.street === 0 && /^check$/i.test(action.action)
                    ? "过牌（check）"
                    : own === undefined
                      ? actionName(labelledAction)
                      : actionLabel(labelledAction, {
                          bigBlind: node.bigBlind,
                          potBb: node.potBb,
                          investedBb: [own, own + node.callBb],
                          actor: 0,
                        })
              ).replace(
                "全下至",
                action.boundary === "effective-all-in"
                  ? "有效全下至"
                  : "全下至",
              );
              return (
                <li
                  key={`${index}-${action.action}`}
                  className={`${s.row} ${chosen ? s.chosen : ""}`}
                >
                  <div className={s.action}>
                    <strong>{name}</strong>
                    {chosen && <span className={s.badge}>实际选择</span>}
                    {action.boundary && <small>有效筹码边界对照</small>}
                    {action.opponentResponses &&
                      action.opponentResponses.none <
                        action.opponentResponses.samples && (
                        <small>
                          模拟对手首次回应：弃牌 {action.opponentResponses.fold}
                          /{action.opponentResponses.samples} · 跟注{" "}
                          {action.opponentResponses.call}/
                          {action.opponentResponses.samples} · 加注{" "}
                          {action.opponentResponses.raise}/
                          {action.opponentResponses.samples}
                        </small>
                      )}
                  </div>
                  <div className={s.ev}>
                    <div className={s.values}>
                      <strong>
                        {mode === "gap" ? "差值" : "行动EV"} {bb(value)}
                      </strong>
                      <span>
                        {mode === "gap"
                          ? `行动EV ${bb(action.evBb)}`
                          : `距最佳 ${bb(gap)}`}
                      </span>
                    </div>
                    <svg
                      className={s.bar}
                      viewBox="0 0 100 14"
                      preserveAspectRatio="none"
                      role="img"
                      aria-label={`${name}：${metric} ${bb(value)}；横轴 ${bb(min)} 至 ${bb(max)}，零点 ${mode === "gap" ? "代表本模型最佳行动" : "代表行动EV为零"}`}
                    >
                      <rect
                        className={s.track}
                        x="4"
                        y="3"
                        width="92"
                        height="8"
                        rx="1"
                      />
                      {Number.isFinite(value) && (
                        <rect
                          className={s.evFill}
                          x={Math.min(zero, end)}
                          y="3"
                          width={Math.abs(end - zero)}
                          height="8"
                          rx="1"
                        />
                      )}
                      <line
                        className={s.zero}
                        x1={zero}
                        x2={zero}
                        y1="1"
                        y2="13"
                      />
                      {Number.isFinite(value) && (
                        <circle
                          className={s.endpoint}
                          cx={end}
                          cy="7"
                          r="1.3"
                        />
                      )}
                    </svg>
                  </div>
                  <div
                    className={s.frequency}
                    aria-label={`${name}的${frequencyLabel} ${percent(action.frequency)}`}
                  >
                    <span>
                      <span className={s.frequencyLabel}>
                        {frequencyLabel}{" "}
                      </span>
                      <strong>{percent(action.frequency)}</strong>
                    </span>
                    <div className={s.frequencyTrack} aria-hidden="true">
                      <span
                        style={{
                          width: `${Number.isFinite(action.frequency) ? Math.min(100, Math.max(0, action.frequency * 100)) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className={s.scope}>
            仅比较本模型已计算的 {actions.length}{" "}
            个有限候选行动，未展示的尺寸没有EV结论；这不是完整GTO行动集。
          </p>
        </>
      )}
    </section>
  );
}
