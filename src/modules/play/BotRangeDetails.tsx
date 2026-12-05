import { useId, useState } from "react";
import { Board, ComboCards } from "../../shared/ui";
import { handClasses } from "../study/domain";
import s from "./BotRangeDetails.module.css";
import { probabilityLabel as percent } from "./probability-label";
import { rangeWeightStyle } from "../../shared/range-heat";

const pageSize = 24;

function comboKey(combo: string) {
  return [combo.slice(0, 2), combo.slice(2)]
    .map(
      (card) => (card[0] ?? "").toUpperCase() + (card[1] ?? "").toLowerCase(),
    )
    .sort()
    .join("");
}

export function BotRangeDetails({
  weights,
  board,
  title = "展开筛选后的实际范围",
  defaultOpen = false,
  actionFrequencies,
  owner = "对手",
}: {
  weights?: Record<string, number>;
  board: string[];
  title?: string;
  defaultOpen?: boolean;
  actionFrequencies?: Record<string, number>;
  owner?: "对手" | "Hero";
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
  const stepFrequencies = new Map(
    Object.entries(actionFrequencies ?? {}).map(([combo, frequency]) => [
      comboKey(combo),
      frequency,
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
          <p className={s.legend}>
            格内百分比是平均到达权重，深色表示权重高；点牌类查看花色组合。0
            表示策略未采用这条路径，公共牌冲突单独标记。低于0.1%显示白色，其余用增强色阶区分；权重与组合数完整保留。
          </p>
          <details>
            <summary>范围和频率的含义</summary>
            <p className={s.explanation}>
              累计到达权重是此前动作概率的乘积，并非当前动作频率或胜率；范围占比是该组合在当前范围中的概率。
              {owner === "Hero"
                ? "Hero范围是策略假设，不代表你的实际打法。"
                : "对手范围按实际策略重建，不代表理论推荐。"}
              只按当时公共牌阻断，不使用未来公共牌或双方真实底牌。未发牌时出现花色差异，也可能来自旧策略按具体组合分桶，不能据此解释成公共牌阻断。
            </p>
          </details>
          <div className={s.matrix} aria-label="筛选后的13×13牌类范围">
            {classes.map((hand) => {
              const heat =
                hand.compatible > 0
                  ? Math.min(1, hand.weight / hand.compatible)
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
                  data-range-weight={heat}
                  style={rangeWeightStyle(heat)}
                  onClick={() => filter(hand.label)}
                >
                  <span>{hand.label}</span>
                  <small>
                    {percent(heat)} · {hand.kept}/{hand.compatible}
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
          {actionFrequencies && (
            <p className={s.legend}>
              本步动作频率 = 本步后权重 ÷ 本步前的公共牌兼容权重。—
              表示此前零到达或被公共牌阻断，不能填成0。
            </p>
          )}
          <div
            id={listId}
            className={s.list}
            data-action-frequency={actionFrequencies !== undefined}
          >
            {visible.length ? (
              <>
                <div className={s.columnHead} aria-hidden="true">
                  <span>花色组合</span>
                  <span>累计到达权重</span>
                  <span>本范围占比</span>
                  {actionFrequencies && <span>本步动作频率</span>}
                </div>
                {visible.map(({ combo, blocked, weight }) => (
                  <div key={combo} className={s.row}>
                    <ComboCards combo={combo} />
                    <span aria-label={`${combo} 保留权重`}>
                      {blocked ? "—" : percent(weight)}
                    </span>
                    <span aria-label={`${combo} 本范围占比`}>
                      {blocked
                        ? "—"
                        : percent(totalWeight > 0 ? weight / totalWeight : 0)}
                    </span>
                    {actionFrequencies && (
                      <span aria-label={`${combo} 本步动作频率`}>
                        {blocked ||
                        stepFrequencies.get(comboKey(combo)) === undefined
                          ? "—"
                          : percent(stepFrequencies.get(comboKey(combo))!)}
                      </span>
                    )}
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
