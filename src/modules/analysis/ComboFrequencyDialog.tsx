import { useEffect, useId, useRef } from "react";
import type { MouseEvent } from "react";
import { ComboCards } from "../../shared/ui";
import { handClasses } from "../study/domain";
import { actionColor, actionLabel } from "./ResultViews";
import type { ResultRow } from "./ResultViews";
import s from "./ComboFrequencyDialog.module.css";

const percent = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value)
    ? `${(value * 100).toFixed(1)}%`
    : "—";

// Compare the cards without relying on the order returned by a query page.
function comboKey(combo: string) {
  const cards = combo.replace(/\s/g, "").match(/[AKQJT2-9][shdc]/gi);
  return cards?.length === 2
    ? cards
        .map((card) => card[0].toUpperCase() + card[1].toLowerCase())
        .sort()
        .join("")
    : combo;
}

function unavailableReason(row: ResultRow | undefined, blocked: boolean) {
  if (blocked || row?.availability === "dead") return "与公共牌冲突";
  if (!row || row.availability === "outside-input-range")
    return "不在输入范围中";
  if (row.availability === "unreachable") return "当前路径不可达";
  if (row.availability === "not-actor" || row.availability === "not_actor")
    return "非当前行动方";
  if (row.availability !== "available") return "当前组合暂无可用策略";
  return null;
}

export function ComboFrequencyDialog({
  hand,
  rows,
  actions,
  board,
  loading,
  error,
  onRetry,
  actionNames,
  onClose,
  onInspect,
}: {
  hand: string;
  rows: ResultRow[];
  actions: string[];
  board: string[];
  loading: boolean;
  error?: string;
  onRetry?: () => void;
  actionNames: string[];
  onClose: () => void;
  onInspect: (combo: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const backdropStart = useRef(false);
  const headingId = useId();
  const descriptionId = useId();
  const combos = handClasses.find((item) => item.label === hand)?.combos ?? [];
  const byCombo = new Map(rows.map((row) => [comboKey(row.combo), row]));
  const boardCards = new Set(
    board.map((card) => card[0].toUpperCase() + card[1].toLowerCase()),
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    const returnFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    dialog?.showModal();
    return () => {
      dialog?.close();
      queueMicrotask(() => {
        if (!dialog?.open && returnFocus?.isConnected) returnFocus.focus();
      });
    };
  }, []);

  function isBackdrop(event: MouseEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return false;
    const rect = event.currentTarget.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }

  return (
    <dialog
      ref={dialogRef}
      className={s.dialog}
      aria-labelledby={headingId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => {
        backdropStart.current = isBackdrop(event);
      }}
      onClick={(event) => {
        if (backdropStart.current && isBackdrop(event)) onClose();
        backdropStart.current = false;
      }}
    >
      <div className={s.content}>
        <header className={s.header}>
          <div>
            <p className={s.eyebrow}>具体花色组合</p>
            <h2 id={headingId}>{hand} 的动作频率</h2>
          </div>
          <button
            type="button"
            className={s.close}
            onClick={onClose}
            aria-label="关闭组合频率弹窗"
            autoFocus
          >
            关闭 <span aria-hidden="true">×</span>
          </button>
        </header>
        <div className={s.body} aria-busy={loading && !error}>
          <p id={descriptionId} className={s.explanation}>
            动作频率是拿到该具体组合时的选择比例；条件占比是该组合在当前范围中的占比。
          </p>
          <p className={s.summary}>
            共 {combos.length} 个理论组合 · 公共牌冲突和范围外组合也会列出
          </p>
          {error ? (
            <div className={s.error} role="alert">
              <strong>组合频率读取失败</strong>
              <p>{error}</p>
              {onRetry && (
                <button
                  type="button"
                  className={s.inspect}
                  onClick={onRetry}
                  disabled={loading}
                >
                  重新读取组合频率
                </button>
              )}
            </div>
          ) : loading ? (
            <p className={s.loading} role="status">
              正在读取当前节点的组合频率…
            </p>
          ) : (
            <div className={s.grid}>
              {combos.map((combo) => {
                const row = byCombo.get(comboKey(combo));
                const blocked =
                  boardCards.has(combo.slice(0, 2)) ||
                  boardCards.has(combo.slice(2));
                const reason = unavailableReason(row, blocked);
                const available = !reason && row?.availability === "available";
                const hasAllocation =
                  available && actions.length > 0 && row.allocation !== null;
                return (
                  <section
                    key={combo}
                    className={s.combo}
                    aria-label={`${combo} 组合频率`}
                  >
                    <div className={s.comboHeader}>
                      <ComboCards combo={combo} />
                      <span className={s.weight}>
                        条件占比 <b>{percent(row?.conditionalProbability)}</b>
                      </span>
                    </div>
                    {reason ? (
                      <p className={s.unavailable}>{reason} · 无动作频率</p>
                    ) : !hasAllocation ? (
                      <p className={s.unavailable}>
                        {actions.length
                          ? "非当前行动方，暂无动作频率"
                          : "当前节点无可用动作"}
                      </p>
                    ) : (
                      <div className={s.frequencies}>
                        {actions.map((action, index) => {
                          const value = row.allocation?.[index];
                          const valid =
                            typeof value === "number" &&
                            Number.isFinite(value) &&
                            value >= 0 &&
                            value <= 1;
                          return (
                            <div key={action} className={s.frequency}>
                              <span className={s.actionName}>
                                {actionNames[index] ?? actionLabel(action)}
                              </span>
                              <b>{valid ? percent(value) : "—"}</b>
                              <span className={s.track} aria-hidden="true">
                                {valid && (
                                  <span
                                    style={{
                                      width: `${value * 100}%`,
                                      background: actionColor(action, actions),
                                    }}
                                  />
                                )}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {available && (
                      <button
                        type="button"
                        className={s.inspect}
                        onClick={() => onInspect(combo)}
                      >
                        查看此组合EV
                      </button>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
