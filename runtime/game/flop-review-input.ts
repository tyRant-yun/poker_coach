import { createHash } from "node:crypto";
import type { ReviewInput } from "../../src/modules/play/review.ts";
import type { GameAction } from "../../src/modules/play/domain.ts";
import {
  buildFlopRangeHandoff,
  PreflopRangeError,
} from "../../src/modules/play/preflop-ranges.ts";
import { assessSolverRangeCapacity } from "../analysis/solver-capacity.ts";

type Reference = Parameters<typeof buildFlopRangeHandoff>[0] & {
  rules?: { stackCentibb: number };
};
type FlopTree = {
  flopBets: [number, number];
  turnBets: [number, number];
  riverBets: [number, number];
};

const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const stableRange = (range: Record<string, number>) =>
  Object.fromEntries(
    Object.entries(range).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
const publicAction = ({ actor, kind, amount }: GameAction) =>
  kind === "raise" ? { actor, kind, amount } : { actor, kind };

/** Builds an internal candidate from a completed hand's replay-derived review input. */
export function prepareFlopReview(
  input: ReviewInput,
  reference: Reference,
  packHash: string,
  tree: FlopTree,
  version: 5 | 6 = 5,
) {
  const { snapshot, sequence, chosen } = input;
  const root = input.flopRoot ?? input.root;
  const prefix = input.flopPrefix ?? input.prefix;
  const positions = root.session?.positions ?? ["BB", "BTN/SB"];
  const bb = positions.indexOf("BB");
  const button = positions.indexOf("BTN/SB");
  if (
    root.players !== 2 ||
    snapshot.players !== 2 ||
    positions.length !== 2 ||
    bb < 0 ||
    button < 0 ||
    root.street !== 1 ||
    ![1, 2, 3].includes(snapshot.street) ||
    root.id !== snapshot.id ||
    root.hero !== snapshot.hero ||
    root.actor !== bb ||
    snapshot.actor !== snapshot.hero ||
    chosen.actor !== snapshot.hero ||
    root.complete ||
    snapshot.complete ||
    root.active.length !== 2 ||
    !root.active.every(Boolean) ||
    root.board.length !== 3 ||
    snapshot.board.length !== snapshot.street + 2 ||
    new Set(snapshot.board).size !== snapshot.board.length ||
    root.board.some((card, i) => snapshot.board[i] !== card)
  )
    return { status: "unsupported-hand" as const };

  const stack = root.stacks[bb];
  const initialStack = (root.stackBb ?? 100) * 100;
  if (
    (snapshot.stackBb ?? 100) !== (root.stackBb ?? 100) ||
    (reference.rules && reference.rules.stackCentibb !== initialStack)
  )
    return { status: "reference-mismatch" as const };
  if (
    root.bets.length !== 2 ||
    root.bets.some((bet) => bet !== 0) ||
    root.stacks.length !== 2 ||
    stack !== root.stacks[button] ||
    !Number.isInteger(stack) ||
    stack <= 0 ||
    stack > initialStack - 100 ||
    root.pot !== 2 * (initialStack - stack) ||
    root.events.length < 2 ||
    root.events.some((event) => event.street !== 0) ||
    prefix.some(({ actor }) => actor !== bb && actor !== button) ||
    sequence !== root.events.length + prefix.length ||
    snapshot.events.length !== sequence ||
    snapshot.events.some((event, i) => {
      const fromRoot = i < root.events.length;
      const expected = fromRoot
        ? root.events[i]
        : prefix[i - root.events.length];
      return (
        (fromRoot
          ? event.street !== 0
          : event.street < 1 || event.street > snapshot.street) ||
        JSON.stringify(publicAction(event)) !==
          JSON.stringify(publicAction(expected))
      );
    })
  )
    return { status: "invalid-ledger" as const };

  const path = root.events.map(({ actor, kind, amount }) => ({
    position: actor === bb ? ("BB" as const) : ("BTN/SB" as const),
    kind,
    ...(kind === "raise" ? { amount } : {}),
  }));
  if (root.events.some(({ actor }) => actor !== bb && actor !== button))
    return { status: "invalid-ledger" as const };

  const requested = snapshot.legal.find(
    (action) => action.kind === chosen.kind,
  );
  if (
    !requested ||
    (chosen.kind === "raise" &&
      (chosen.amount === undefined ||
        !Number.isInteger(chosen.amount) ||
        requested.min === undefined ||
        requested.max === undefined ||
        chosen.amount < requested.min ||
        chosen.amount > requested.max))
  )
    return { status: "invalid-decision" as const };

  const toSolverSeat = (action: GameAction) =>
    publicAction({ ...action, actor: action.actor === bb ? 0 : 1 });
  const turn = {
    kind: version === 6 ? ("hu-flop/6" as const) : ("hu-flop/5" as const),
    flopBets: [...tree.flopBets] as [number, number],
    turnBets: [...tree.turnBets] as [number, number],
    riverBets: [...tree.riverBets] as [number, number],
  };
  if (
    [turn.flopBets, turn.turnBets, turn.riverBets].some(
      (bets) =>
        bets.length !== 2 ||
        bets.some((bet) => !Number.isInteger(bet) || bet < 0 || bet > stack),
    ) ||
    Math.max(...turn.flopBets) +
      Math.max(...turn.turnBets) +
      Math.max(...turn.riverBets) >
      stack
  )
    return { status: "invalid-tree" as const };

  try {
    const handoff = buildFlopRangeHandoff(
      reference,
      packHash,
      path,
      root.board,
    );
    const ranges: [Record<string, number>, Record<string, number>] = [
      stableRange(handoff.ranges[0]),
      stableRange(handoff.ranges[1]),
    ];
    const solverInput = {
      board: handoff.board,
      pot: root.pot,
      stack,
      ranges,
      turn,
    };
    const decision = {
      handId: root.id,
      sequence,
      hero: snapshot.hero === bb ? 0 : 1,
      prefix: prefix.map(toSolverSeat),
      chosen: toSolverSeat(chosen),
    };
    const source = {
      packHash: handoff.packHash,
      originalSha256: handoff.originalSha256,
      path: handoff.path,
      seatOrder: handoff.seatOrder,
      rangeHash: digest(ranges),
      jointMass: handoff.jointMass,
    };
    const capacity = assessSolverRangeCapacity(version, ranges);
    return {
      status: capacity.supported
        ? ("needs-native-preflight" as const)
        : ("over-capacity" as const),
      solverInput,
      decision,
      source,
      capacity,
      inputHash: digest(solverInput),
      decisionHash: digest([
        source.packHash,
        source.path,
        decision,
        solverInput,
      ]),
    };
  } catch (error) {
    if (error instanceof PreflopRangeError)
      return { status: error.code, reason: error.message };
    throw error;
  }
}

/**
 * Adapt a capacity-eligible candidate to real_case_create. The public case
 * contract stores weights in basis points and divides them by 10,000 at spec
 * creation. Keep fractional weights instead of rounding away positive reach.
 */
export function flopCaseFromCandidate(
  name: string,
  candidate: ReturnType<typeof prepareFlopReview>,
) {
  if (candidate.status !== "needs-native-preflight") return;
  const { board, pot, stack, ranges, turn } = candidate.solverInput;
  const toCaseRange = (weights: Record<string, number>) =>
    Object.fromEntries(
      Object.entries(weights).map(([combo, weight]) => [combo, weight * 10000]),
    );
  return {
    name,
    board: [...board],
    pot,
    stack,
    betPercent: "50",
    turn: structuredClone(turn),
    ranges: [toCaseRange(ranges[0]), toCaseRange(ranges[1])] as [
      Record<string, number>,
      Record<string, number>,
    ],
  };
}
