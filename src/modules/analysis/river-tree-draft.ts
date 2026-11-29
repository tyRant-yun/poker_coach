import type { CaseTree } from "./real-domain";

export function centibb(text: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(text))
    throw Error("金额最多支持小数点后两位 bb，不会自动舍入");
  const [whole, fraction = ""] = text.split(".");
  const value = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(value)) throw Error("金额超出支持范围");
  return value;
}

/** Resolve percentage drafts once, then freeze exact amounts in the native case. */
export function parseRiverTree(
  text: string,
  pot: number,
  stack: number,
): CaseTree {
  return {
    kind: "explicit-river/v2",
    lines: text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const invested = [0, 0];
        let actor = 0;
        return line.split(">").map((token) => {
          token = token.trim();
          const own = invested[actor],
            other = invested[1 - actor];
          const call = Math.max(0, other - own);
          const currentPot = pot + invested[0] + invested[1];
          const next = (action: CaseTree["lines"][number][number]) => {
            if ("amount" in action) invested[actor] = action.amount;
            else if (action.kind === "call") invested[actor] += call;
            actor = 1 - actor;
            return action;
          };
          if (token === "过牌") return next({ kind: "check" });
          if (token === "跟注") return next({ kind: "call" });
          if (token === "弃牌") return next({ kind: "fold" });
          if (token === "全下") return next({ kind: "all-in", amount: stack });
          const percent = /^(下注|加注)\s*(\d+(?:\.\d{1,2})?)%$/.exec(token);
          if (percent) {
            if (
              (percent[1] === "下注" && call > 0) ||
              (percent[1] === "加注" && call === 0)
            )
              throw Error(
                `行动与路径不符：${token}；无待跟注时用下注，有待跟注时用加注`,
              );
            const amount =
              own +
              call +
              Math.round(((currentPot + call) * Number(percent[2])) / 100);
            if (!Number.isSafeInteger(amount) || amount > stack)
              throw Error(`${token} 超过有效筹码；请降低比例或使用「全下」`);
            return next({
              kind: amount === stack ? "all-in" : call > 0 ? "raise" : "bet",
              amount,
            });
          }
          const exact = /^(下注至|加注至|全下至)\s*(\d+(?:\.\d{1,2})?)$/.exec(
            token,
          );
          if (!exact)
            throw Error(
              `行动路径格式不正确：${token}；可用「下注 50%」「加注 75%」「全下」或「下注至 5」`,
            );
          return next({
            kind:
              exact[1] === "下注至"
                ? "bet"
                : exact[1] === "加注至"
                  ? "raise"
                  : "all-in",
            amount: centibb(exact[2]),
          });
        });
      }),
  };
}

export const percentageRiverDraft = [
  ...["33.33", "50", "75", "100", "125", "150", "200"].map((p) => `下注 ${p}%`),
  ...["33.33", "50", "75", "100", "125", "150", "200"].map(
    (p) => `过牌 > 下注 ${p}%`,
  ),
].join("\n");
