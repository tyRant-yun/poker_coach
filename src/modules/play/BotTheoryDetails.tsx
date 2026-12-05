import { useEffect, useState } from "react";
import { gameCall } from "./client";
import type { BotTheoryAudit } from "./bot-theory";
import { streetNames } from "./domain";
import { ComboCards, Board } from "../../shared/ui";
import { probabilityLabel } from "./probability-label";
import s from "./AutoReviewPanel.module.css";

const actionName = (action: string, bb: number) =>
  action
    .replace(/^raise\((\d+)\)$/i, (_, n) => `加注至 ${Number(n) / bb}BB`)
    .replace(/^call$/i, "跟注")
    .replace(/^fold$/i, "弃牌")
    .replace(/^check$/i, "过牌");
export function BotTheoryDetails({ handId }: { handId: string }) {
  const [open, setOpen] = useState(false),
    [data, setData] = useState<BotTheoryAudit>(),
    [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setError("");
    void gameCall<BotTheoryAudit>("game_review_bot_theory", { handId })
      .then((r) => {
        if (alive) setData(r);
      })
      .catch((e) => {
        if (alive) setError((e as Error).message);
      });
    return () => {
      alive = false;
    };
  }, [handId, open]);
  const available = data?.nodes.filter((n) => n.status === "available");
  return (
    <details
      aria-label="Bot动作理论对照"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>Bot 动作与策略参考对照</summary>
      {open && (
        <>
          <p>
            使用Bot当时自己的底牌与公开前缀核对动作。原策略对照用于检查执行一致性；低频本身不判错，有参考EV才比较价值。
          </p>
          {error ? (
            <p role="alert">{error}</p>
          ) : !data ? (
            <p role="status">正在逐个核对Bot动作…</p>
          ) : (
            <>
              <p>
                可对照 {available?.length} / {data.nodes.length}{" "}
                个Bot动作；未覆盖不能证明动作合理。
              </p>
              {data.nodes.map((node) => (
                <div key={node.sequence} className={s.rangeOverview}>
                  <strong>
                    {streetNames[node.street]} · Bot 行动 {node.sequence + 1} ·{" "}
                    {actionName(node.action, node.bigBlind)}
                  </strong>
                  {node.board.length > 0 && <Board cards={node.board} small />}
                  <ComboCards combo={node.combo} />
                  {node.status === "available" ? (
                    <>
                      <span>
                        {node.basis === "executed-approximation"
                          ? "实战理论近似（无EV评分）"
                          : node.basis === "executed-policy"
                            ? "实战原策略频率"
                            : "独立参考频率"}
                        ：{probabilityLabel(node.frequency!)}
                      </span>
                      <span>
                        {node.gapBb === undefined
                          ? node.model?.conditionalEv
                            ? "条件EV未定义，不评分"
                            : "来源无行动EV，不评分"
                          : `参考模型内EV差：${node.gapBb.toFixed(3)}BB`}
                      </span>
                      <details>
                        <summary>同节点参考动作</summary>
                        {node.actions?.map((a) => (
                          <p key={a.action}>
                            {actionName(a.action, node.bigBlind)} ·{" "}
                            {probabilityLabel(a.frequency)}
                            {a.evBb === undefined
                              ? ""
                              : ` · EV ${a.evBb.toFixed(3)}BB`}
                          </p>
                        ))}
                        <small>{node.source?.name}</small>
                      </details>
                    </>
                  ) : (
                    <span>
                      {node.reason ?? "没有合格的独立来源，无法评价此动作。"}
                    </span>
                  )}
                </div>
              ))}
            </>
          )}
        </>
      )}
    </details>
  );
}
