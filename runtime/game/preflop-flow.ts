import type { BotRangeContext } from "../bots/review-ranges.ts";
import { replayBotRange } from "../bots/review-ranges.ts";
import type { ReviewReport } from "../../src/modules/play/review.ts";

/** Post-hand public history only. Hero reaches describe a fixed-policy hypothesis. */
export async function preflopRangeFlow(
  context: BotRangeContext,
  hero: number,
  cancelled: () => boolean,
) {
  const observations = context.publicObservations ?? [];
  const flow: NonNullable<ReviewReport["preflopFlow"]> = [];
  for (const actor of [...new Set(observations.map((o) => o.request.actor))]) {
    const result = await replayBotRange(
      { ...context, opponent: actor, deadCards: [] },
      cancelled,
    );
    if (cancelled()) throw Error("翻前范围筛选已取消");
    for (const o of observations.filter((o) => o.request.actor === actor)) {
      const snapshot = result.snapshots?.find(
        (s) => s.kind === "action" && s.sequence === o.request.sequence,
      );
      const limp =
        o.action.kind === "call" &&
        !o.request.history.some((e) => e.kind === "raise");
      const label = limp
        ? "补齐盲注（limp）"
        : o.action.kind === "check"
          ? "过牌（check）"
          : o.action.kind === "call"
            ? "跟注"
            : o.action.kind === "fold"
              ? "弃牌"
              : `加注至 ${(o.action.amount ?? 0) / o.request.bigBlind} bb`;
      flow.push({
        sequence: o.request.sequence,
        actor,
        action: label,
        modelledHero: actor === hero,
        ...(snapshot?.weights
          ? { weights: snapshot.weights }
          : { reason: result.reason ?? "该行动范围未保存，不能视为零范围" }),
      });
    }
  }
  return flow.sort((a, b) => a.sequence - b.sequence);
}
