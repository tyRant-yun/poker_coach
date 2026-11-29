import type { BotRangeSnapshot } from "../../src/modules/play/review.ts";
import { canonicalCombo } from "../../src/modules/play/strategy.ts";

export function validateRangeSnapshots(
  raw: unknown,
  board: string[],
  observations: {
    request: { sequence: number; street: number; board: string[] };
  }[],
  weights: Record<string, number>,
): BotRangeSnapshot[] {
  const fail = () => {
    throw Error("Bot逐步范围快照不完整或无效");
  };
  if (
    !Array.isArray(raw) ||
    raw.length < 1 ||
    raw.length > observations.length + 5
  )
    return fail();
  let previous: Set<string> | undefined;
  let previousBoard: string[] = [];
  let observed = 0;
  for (const [index, s] of raw.entries()) {
    if (
      !s ||
      !["prior", "board", "action"].includes(s.kind) ||
      !Array.isArray(s.combos) ||
      s.combos.length > 1326 ||
      !Array.isArray(s.board) ||
      ![0, 3, 4, 5].includes(s.board.length) ||
      s.board.some(
        (c: unknown, i: number) => typeof c !== "string" || board[i] !== c,
      ) ||
      s.street !== (s.board.length ? s.board.length - 2 : 0)
    )
      return fail();
    if (
      s.board.length < previousBoard.length ||
      previousBoard.some((c, i) => s.board[i] !== c)
    )
      return fail();
    const next = new Set<string>();
    for (const combo of s.combos) {
      if (
        typeof combo !== "string" ||
        !/^(?:[2-9TJQKA][cdhs]){2}$/.test(combo) ||
        combo.slice(0, 2) === combo.slice(2) ||
        s.board.includes(combo.slice(0, 2)) ||
        s.board.includes(combo.slice(2))
      )
        return fail();
      const key = canonicalCombo(combo);
      if (next.has(key) || (previous && !previous.has(key))) return fail();
      next.add(key);
    }
    if (index === 0) {
      if (s.kind !== "prior" || s.board.length || next.size !== 1326)
        return fail();
    } else if (s.kind === "prior") return fail();
    else if (s.kind === "action") {
      const request = observations[observed++]?.request;
      if (
        !request ||
        request.sequence !== s.sequence ||
        request.street !== s.street ||
        JSON.stringify(request.board) !== JSON.stringify(s.board) ||
        JSON.stringify(previousBoard) !== JSON.stringify(s.board)
      )
        return fail();
    } else {
      const compatible = [...previous!].filter(
        (c) =>
          !s.board.includes(c.slice(0, 2)) && !s.board.includes(c.slice(2)),
      );
      if (
        compatible.length !== next.size ||
        compatible.some((c) => !next.has(c))
      )
        return fail();
    }
    previous = next;
    previousBoard = s.board;
  }
  const expected = Object.keys(weights).map(canonicalCombo);
  if (
    observed !== observations.length ||
    JSON.stringify(previousBoard) !== JSON.stringify(board) ||
    expected.length !== previous!.size ||
    expected.some((c) => !previous!.has(c))
  )
    return fail();
  return raw as BotRangeSnapshot[];
}
