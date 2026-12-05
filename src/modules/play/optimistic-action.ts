import type { HandView, LegalAction, PublicFrame } from "./domain";

/** Presentation only: never advance the street, award a pot or predict a Bot. */
export function optimisticAction(
  hand: HandView,
  action: LegalAction,
  raiseTo?: number,
): PublicFrame {
  if (
    hand.complete ||
    hand.actor !== hand.hero ||
    hand.stopped ||
    hand.solverPause
  )
    throw Error("当前不能行动，请先同步手牌");
  const legal = hand.legal.find((a) => a.kind === action.kind);
  if (!legal) throw Error("当前行动不可用");
  if (
    action.kind === "raise" &&
    (!Number.isSafeInteger(raiseTo) ||
      raiseTo! < legal.min! ||
      raiseTo! > legal.max!)
  )
    throw Error("下注金额超出当前合法范围");
  const hero = hand.hero;
  const paid =
    action.kind === "raise"
      ? raiseTo! - hand.bets[hero]
      : action.kind === "call"
        ? Math.min(legal.amount!, hand.stacks[hero])
        : 0;
  const stacks = [...hand.stacks],
    bets = [...hand.bets],
    active = [...hand.active];
  stacks[hero] -= paid;
  bets[hero] += paid;
  if (action.kind === "fold") active[hero] = false;
  return {
    id: `pending:${hand.id}:${hand.revision}`,
    sequence: hand.events.length,
    kind: "player-acted",
    actor: hero,
    amount: action.kind === "raise" ? raiseTo! : paid,
    returned: null,
    view: {
      ...hand,
      actor: null,
      stacks,
      bets,
      active,
      pot: hand.pot + paid,
      legal: [],
    },
  };
}

/** The already acknowledged Hero action needs no second artificial pause. */
export function isAcknowledgedFrame(
  frame: PublicFrame,
  acknowledged?: { actor: number; actionCount: number },
) {
  return (
    !!acknowledged &&
    frame.kind === "player-acted" &&
    frame.actor === acknowledged.actor &&
    frame.view.events.length === acknowledged.actionCount
  );
}
