import { useState } from "react";
import { gameCall } from "./client";
import type { StrategySummary } from "./strategy";

export function StrategyLibrary() {
  const [packs, setPacks] = useState<StrategySummary[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [evidence, setEvidence] = useState("");
  async function load() {
    try {
      setPacks(await gameCall<StrategySummary[]>("game_strategy_list"));
    } catch (e) {
      setMessage((e as Error).message);
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
      }}
    >
      <summary>翻前数据来源与导入</summary>
      <p>
        HU固定深度（100/50/30/20BB）、无抽水、无ante。仅频率图表不能计算EV损失；导入后需按原始设置与独立证据核验。结构校验不代表求解正确性。
      </p>
      <label>
        导入固定策略包（JSON）
        <input
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            e.target.value = "";
            setBusy(true);
            setMessage("");
            void (async () => {
              if (file.size > 7 * 1024 * 1024)
                throw Error("策略包超过本地导入上限（7MiB）。");
              const imported = await gameCall<StrategySummary>(
                "game_strategy_import",
                {
                  pack: JSON.parse(await file.text()),
                },
              );
              setMessage(
                imported.status === "accepted"
                  ? "此固定版本已核验接纳，导入保持原记录。"
                  : "已导入待核验候选，尚未作为评分依据。",
              );
              await load();
            })()
              .catch((err) => setMessage(err.message))
              .finally(() => setBusy(false));
          }}
        />
      </label>
      {message && <p role="status">{message}</p>}
      {!packs.length && (
        <p>尚无匹配的已接纳数据包；翻前保留事实，不显示零损失。</p>
      )}
      {packs.map((p) => (
        <section key={p.hash}>
          <strong>
            {p.name} · {p.version} ·{" "}
            {p.status === "accepted" ? "人工核验接纳" : "待核验"}
          </strong>
          <p>
            {p.nodes}个节点 · {p.source.producer} · {p.source.quality}
          </p>
          <p>
            来源摘要 {p.hash.slice(0, 16)} · {p.source.credit}
          </p>
          {p.acceptance ? (
            <p>核验记录：{p.acceptance}</p>
          ) : (
            <>
              <label>
                核验依据与适用限制
                <textarea
                  aria-label={`核验依据 ${p.name}`}
                  value={evidence}
                  onChange={(e) => setEvidence(e.target.value)}
                  maxLength={4000}
                />
              </label>
              <button
                disabled={
                  busy ||
                  evidence.trim().length < 20 ||
                  p.source.kind === "synthetic-test"
                }
                onClick={() => {
                  setBusy(true);
                  void gameCall("game_strategy_accept", {
                    hash: p.hash,
                    evidence,
                  })
                    .then(async () => {
                      setMessage(
                        "已记录接纳。勾选使用最新来源后重新分析；旧报告保留原固定来源。",
                      );
                      await load();
                    })
                    .catch((e) => setMessage(e.message))
                    .finally(() => setBusy(false));
                }}
              >
                按已完成核验接纳
              </button>
            </>
          )}
        </section>
      ))}
    </details>
  );
}
