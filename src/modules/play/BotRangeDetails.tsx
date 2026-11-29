import { useId, useState } from "react";
import { Board, ComboCards } from "../../shared/ui";
import { handClasses } from "../study/domain";
import s from "./BotRangeDetails.module.css";

const pageSize = 24;

function comboKey(combo: string) {
  return [combo.slice(0, 2), combo.slice(2)]
    .map(
      (card) => (card[0] ?? "").toUpperCase() + (card[1] ?? "").toLowerCase(),
    )
    .sort()
    .join("");
}

function percent(value: number) {
  if (value > 0 && value < 0.0005) return "<0.1%";
  return `${(value * 100).toFixed(1)}%`;
}

export function BotRangeDetails({
  weights,
  board,
  title = "展开筛选后的实际范围",
  defaultOpen = false,
}: {
  weights?: Record<string, number>;
  board: string[];
  title?: string;
  defaultOpen?: boolean;
}) {
  const [selected, setSelected] = useState("");
  const [page, setPage] = useState(0);
  const listId = useId();
  const boardCards = new Set(
    board.map((card) => card[0].toUpperCase() + card[1].toLowerCase()),
  );
  const byCombo = new Map(
    Object.entries(weights ?? {}).map(([combo, weight]) => [
      comboKey(combo),
      Number.isFinite(weight) && weight > 0 ? weight : 0,
    ]),
  );
  const classes = handClasses.map((hand) => {
    const combos = hand.combos.map((combo) => {
      const blocked =
        boardCards.has(combo.slice(0, 2)) || boardCards.has(combo.slice(2));
      return {
        combo,
        blocked,
        weight: blocked ? 0 : (byCombo.get(comboKey(combo)) ?? 0),
      };
    });
    const compatible = combos.filter((combo) => !combo.blocked).length;
    const kept = combos.filter((combo) => combo.weight > 0).length;
    const weight = combos.reduce((sum, combo) => sum + combo.weight, 0);
    return { label: hand.label, combos, compatible, kept, weight };
  });
  const allKept = classes.flatMap((hand) =>
    hand.combos.filter((combo) => combo.weight > 0),
  );
  const maximum = Math.max(0, ...allKept.map((combo) => combo.weight));
  const totalWeight = allKept.reduce((sum, combo) => sum + combo.weight, 0);
  const chosenClass = classes.find((hand) => hand.label === selected);
  const shown = chosenClass ? chosenClass.combos : allKept;
  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const visible = shown.slice(
    currentPage * pageSize,
    (currentPage + 1) * pageSize,
  );

  function filter(hand: string) {
    setSelected(hand);
    setPage(0);
  }

  return (
    <details className={s.details} open={defaultOpen}>
      <summary>
        {title}（{weights === undefined ? "未保存" : `${allKept.length}组合`}）
      </summary>
      {weights === undefined ? (
        <p className={s.notice}>旧报告未保存具体范围；重新分析后可查看</p>
      ) : (
        <div className={s.content}>
          <p className={s.explanation}>
            此时公共牌：
            {board.length ? <Board cards={board} small /> : "尚未发牌"}
          </p>
          <p className={s.explanation}>
            这是所选时点条件范围的相对似然权重，不是 Solver
            动作混合频率，也不是已知的对手私牌。保留权重以本范围最大权重为
            100%；本范围占比为该组合权重占总权重的比例。
          </p>
          <p className={s.legend}>
            格内数字：保留数 / 公共牌兼容数。浅 →
            深：该牌类兼容组合的平均保留权重。 只排除公共牌冲突，不排除 Hero
            私牌。
          </p>
          <div className={s.matrix} aria-label="筛选后的13×13牌类范围">
            {classes.map((hand) => {
              const heat =
                maximum > 0 && hand.compatible > 0
                  ? hand.weight / hand.compatible / maximum
                  : 0;
              return (
                <button
                  key={hand.label}
                  type="button"
                  className={s.cell}
                  aria-pressed={selected === hand.label}
                  aria-controls={listId}
                  aria-label={`${hand.label}：保留 ${hand.kept} 个，共 ${hand.compatible} 个公共牌兼容组合`}
                  title={`${hand.label} · ${hand.kept}/${hand.compatible} 组合 · 平均保留权重 ${percent(heat)}${hand.compatible === 0 ? " · 全部与公共牌冲突" : ""}`}
                  style={{
                    background:
                      heat > 0
                        ? `rgba(48, 126, 94, ${0.1 + heat * 0.55})`
                        : "#f4f7f5",
                    color: heat > 0.65 ? "#fff" : "#264d3e",
                  }}
                  onClick={() => filter(hand.label)}
                >
                  <span>{hand.label}</span>
                  <small>
                    {hand.kept}/{hand.compatible}
                  </small>
                </button>
              );
            })}
          </div>
          <div className={s.listHeading}>
            <strong>
              {selected ? `${selected} 的具体组合` : "保留的具体组合"}
            </strong>
            {selected && (
              <button type="button" onClick={() => filter("")}>
                清除筛选
              </button>
            )}
          </div>
          <p className={s.legend}>
            默认只列正权重组合；点击牌类查看全部花色组合。0
            表示不在所选时点范围中； 与公共牌冲突的组合不能保留。
          </p>
          <div id={listId} className={s.list}>
            {visible.length ? (
              <>
                <div className={s.columnHead} aria-hidden="true">
                  <span>花色组合</span>
                  <span>保留权重</span>
                  <span>本范围占比</span>
                </div>
                {visible.map(({ combo, blocked, weight }) => (
                  <div key={combo} className={s.row}>
                    <ComboCards combo={combo} />
                    <span aria-label={`${combo} 保留权重`}>
                      {blocked
                        ? "—"
                        : percent(maximum > 0 ? weight / maximum : 0)}
                    </span>
                    <span aria-label={`${combo} 本范围占比`}>
                      {blocked
                        ? "—"
                        : percent(totalWeight > 0 ? weight / totalWeight : 0)}
                    </span>
                    {(blocked || weight === 0) && (
                      <small className={s.comboStatus}>
                        {blocked
                          ? "与当时公共牌冲突"
                          : "0 权重 · 不在所选时点范围中"}
                      </small>
                    )}
                  </div>
                ))}
              </>
            ) : (
              <p className={s.notice}>最终范围没有保留组合。</p>
            )}
          </div>
          {shown.length > pageSize && (
            <nav className={s.pagination} aria-label="具体范围组合分页">
              <button
                type="button"
                disabled={currentPage === 0}
                onClick={() => setPage(currentPage - 1)}
              >
                上一页
              </button>
              <span aria-live="polite">
                第 {currentPage + 1}/{pages} 页 · 共 {shown.length} 组合
              </span>
              <button
                type="button"
                disabled={currentPage + 1 >= pages}
                onClick={() => setPage(currentPage + 1)}
              >
                下一页
              </button>
            </nav>
          )}
        </div>
      )}
    </details>
  );
}
