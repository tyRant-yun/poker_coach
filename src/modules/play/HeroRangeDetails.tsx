import { useEffect, useState } from "react";
import { BotRangeDetails } from "./BotRangeDetails";
import type { HandView } from "./domain";
import { heroPossibleRange, heroRangeDescription } from "./hero-range-model";
import type { HeroReferenceRange, ReviewNode, ReviewReport } from "./review";
import { gameCall } from "./client";
import s from "./AutoReviewPanel.module.css";

export function HeroRangeDetails({
  report,
  node,
  hand,
}: {
  report: ReviewReport;
  node: ReviewNode;
  hand: HandView;
}) {
  const [mode, setMode] = useState<"reference" | "model">(
    ["original-native-policy", "practical-policy"].includes(
      node.heroRangeModel ?? "",
    )
      ? "model"
      : "reference",
  );
  const [allowTemplate, setAllowTemplate] = useState(false);
  const [reference, setReference] = useState<HeroReferenceRange>();
  const [error, setError] = useState("");
  const fixed =
    node.heroRangeModel === "standard-reference-preflop"
      ? node.heroReference
      : undefined;
  useEffect(() => {
    if (fixed?.status === "available" && !allowTemplate) {
      setReference(fixed);
      return;
    }
    let alive = true;
    setReference(undefined);
    setError("");
    void gameCall<HeroReferenceRange>("game_review_hero_range", {
      handId: hand.id,
      decision: node.sequence,
      allowActionTemplate: allowTemplate,
    })
      .then((r) => {
        if (alive) setReference(r);
      })
      .catch((e) => {
        if (alive) setError((e as Error).message);
      });
    return () => {
      alive = false;
    };
  }, [hand.id, node.sequence, fixed, allowTemplate]);
  const modelRange = heroPossibleRange(report, node, hand.hero);
  const range = mode === "reference" ? reference : modelRange;
  const weights =
    mode === "reference" ? reference?.weights : modelRange.weights;
  const applied =
    mode === "reference" &&
    fixed?.status === "available" &&
    !reference?.approximate &&
    fixed.source?.hash === reference?.source?.hash;
  const title =
    mode === "reference"
      ? `标准参考${reference?.approximate ? "（近似）" : ""}`
      : node.heroRangeModel === "practical-policy"
        ? "理论近似范围"
        : node.heroRangeModel === "original-native-policy"
          ? "当前解 · 实战同一多街树"
          : node.heroRangeModel === "standard-reference-preflop"
            ? "当前解 · 标准参考"
            : node.heroRangeModel === "same-bot-preflop"
              ? "当前解 · 旧Bot翻前假设"
              : "当前解 · 等权先验";
  return (
    <div className={s.rangeOverview} aria-label="Hero可能范围">
      <strong>Hero 可能范围 · {title}</strong>
      <div role="group" aria-label="Hero范围来源">
        <button
          type="button"
          aria-pressed={mode === "reference"}
          onClick={() => setMode("reference")}
        >
          标准参考
        </button>{" "}
        <button
          type="button"
          aria-pressed={mode === "model"}
          onClick={() => setMode("model")}
        >
          {node.practicalPolicy ? "近似范围" : "当前解范围"}
        </button>
      </div>
      <span>
        当前决定行动前 ·{" "}
        {weights
          ? `${Object.values(weights).filter((w) => w > 0).length} 个组合`
          : mode === "reference" && !reference && !error
            ? "正在读取标准参考…"
            : "范围未覆盖"}
      </span>
      {mode === "reference" ? (
        <>
          <small>
            {applied
              ? "当前固定解已使用此标准参考范围。"
              : "仅作Hero范围对照，未替换当前曲线、EV或评分。"}{" "}
            参考表是声明模型，不代表你的真实打法或完整GTO。
          </small>
          {reference?.source && (
            <span>
              参考 {reference.source.depthBb}BB · 实际有效深度{" "}
              {reference.actualDepthBb?.toLocaleString("zh-CN", {
                maximumFractionDigits: 3,
              })}
              BB
            </span>
          )}
          {!!reference?.adjustments.length && (
            <p role="note">
              {reference.adjustments.join("；")}。近似范围不参与EV评分。
            </p>
          )}
          {reference?.canUseActionTemplate && !allowTemplate && (
            <button type="button" onClick={() => setAllowTemplate(true)}>
              按相近下注尺寸模板查看（不评分）
            </button>
          )}
          <details>
            <summary>标准参考的依据与边界</summary>
            <p>{reference?.source?.name ?? "尚无可用来源"}</p>
            <p>
              按当前决定之前的公开翻前路径条件化，保留组合的混合权重；翻后仅处理已发公共牌阻断，尚未按Hero翻后动作继续筛选。不使用双方实际底牌或未来牌。
            </p>
            {reference?.source && (
              <small>固定来源：{reference.source.hash}</small>
            )}
          </details>
        </>
      ) : (
        <small>
          {heroRangeDescription(node.heroRangeModel)}
          这是当前固定解实际使用的范围；切换参考展示不会重写原解。
        </small>
      )}
      {error && mode === "reference" && <p role="alert">{error}</p>}
      {range?.reason ? (
        <p>{range.reason}</p>
      ) : (
        weights && (
          <BotRangeDetails
            weights={weights}
            board={node.board}
            title={
              mode === "reference" ? "展开Hero标准参考范围" : "展开Hero可能范围"
            }
            owner="Hero"
          />
        )
      )}
    </div>
  );
}
