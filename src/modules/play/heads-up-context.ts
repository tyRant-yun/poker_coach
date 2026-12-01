import type { HandView } from "./domain";
import { positions } from "./seating";

export type HeadsUpTableContext = {
  schema: "heads-up-table-context/1";
  originPlayers: 2 | 6;
  ruleVersion: string;
  solverSeats: [
    { seat: number; position: string },
    { seat: number; position: string },
  ];
  hero: 0 | 1;
  foldedSeats: { seat: number; position: string }[];
  board: string[];
  publicHistory: HandView["events"];
  unit: "centibb";
  sourcePot: number;
  matchedPot: number;
  pendingWager: number;
  uncallableExcess: number;
  effectiveStack: number;
  deadMoney: "included-in-replayed-pot";
  foldedCardRemoval: "not-modelled";
  objective: "chipEV-local-model";
};

/** Postflop OOP/IP follows original positions, even after other seats fold. */
export function headsUpSeats(
  view: Pick<HandView, "players" | "active" | "hero" | "session">,
) {
  const order = positions(view.players);
  const labels = view.session?.positions ?? order;
  if (
    ![2, 6].includes(view.players) ||
    view.active.length !== view.players ||
    view.active.some((active) => typeof active !== "boolean") ||
    labels.length !== view.players ||
    new Set(labels).size !== view.players ||
    labels.some((label) => !order.includes(label))
  )
    throw Error("原桌座位与位置映射无效，不能猜测OOP/IP");
  const active = view.active.flatMap((live, seat) => (live ? [seat] : []));
  if (active.length !== 2 || !active.includes(view.hero))
    throw Error("需要Hero仍在池且恰有两名在池玩家；不支持多人联合求解");
  active.sort((a, b) => order.indexOf(labels[a]) - order.indexOf(labels[b]));
  const seats = active as [number, number];
  return { seats, labels, hero: (seats[0] === view.hero ? 0 : 1) as 0 | 1 };
}

/** Public context only: never reads private/revealed cards or future actions. */
export function headsUpTableContext(view: HandView): HeadsUpTableContext {
  const { seats, labels, hero } = headsUpSeats(view);
  if (
    ![1, 2, 3].includes(view.street) ||
    view.board.length !== view.street + 2 ||
    new Set(view.board).size !== view.board.length ||
    view.board.some((card) => !/^[2-9TJQKA][cdhs]$/.test(card)) ||
    view.stacks.length !== view.players ||
    view.bets.length !== view.players ||
    [...view.stacks, ...view.bets, view.pot].some(
      (value) => !Number.isSafeInteger(value) || value < 0,
    ) ||
    view.events.some(
      (event) =>
        !Number.isInteger(event.actor) ||
        event.actor < 0 ||
        event.actor >= view.players ||
        !Number.isInteger(event.street) ||
        event.street < 0 ||
        event.street > view.street ||
        !["fold", "check", "call", "raise"].includes(event.kind) ||
        (event.amount !== undefined &&
          (!Number.isSafeInteger(event.amount) || event.amount < 0)),
    )
  )
    throw Error("单挑上下文的公牌、公开历史或资金账本无效");
  const [first, second] = seats;
  const matchedBet = Math.min(view.bets[first], view.bets[second]);
  const pendingWager = Math.abs(view.bets[first] - view.bets[second]);
  const shorterCallSeat =
    view.bets[first] <= view.bets[second] ? first : second;
  const effectiveStack = Math.min(
    ...seats.map((seat) => view.stacks[seat] + view.bets[seat] - matchedBet),
  );
  const matchedPot = view.pot - pendingWager;
  if (
    matchedPot <= 0 ||
    effectiveStack <= 0 ||
    !Number.isSafeInteger(effectiveStack) ||
    !Number.isSafeInteger(matchedPot)
  )
    throw Error("当前节点没有可表示的双人局部底池或有效筹码");
  return {
    schema: "heads-up-table-context/1",
    originPlayers: view.players,
    ruleVersion: view.version,
    solverSeats: seats.map((seat) => ({
      seat,
      position: labels[seat],
    })) as HeadsUpTableContext["solverSeats"],
    hero,
    foldedSeats: view.active.flatMap((live, seat) =>
      live ? [] : [{ seat, position: labels[seat] }],
    ),
    board: [...view.board],
    publicHistory: view.events.map(({ actor, street, kind, amount }) => ({
      actor,
      street,
      kind,
      ...(amount === undefined ? {} : { amount }),
    })),
    unit: "centibb",
    sourcePot: view.pot,
    matchedPot,
    pendingWager,
    uncallableExcess: Math.max(0, pendingWager - view.stacks[shorterCallSeat]),
    effectiveStack,
    deadMoney: "included-in-replayed-pot",
    foldedCardRemoval: "not-modelled",
    objective: "chipEV-local-model",
  };
}
