import { test } from "node:test";
import assert from "node:assert/strict";
import {
  reportStreetTargets,
  researchStreetTargets,
  type ResearchStreetTarget,
} from "../../src/modules/analysis/chart-street-navigation.ts";
import type { ReviewNode } from "../../src/modules/play/review.ts";

test("report street navigation selects a real solved decision in this board line", () => {
  const flop = {
    sequence: 3,
    street: 1,
    board: ["Ad", "3h", "7c"],
    status: "completed",
    solutionId: "flop-fixed",
  } as ReviewNode;
  const turn = {
    ...flop,
    sequence: 6,
    street: 2,
    board: [...flop.board, "8d"],
    solutionId: "turn-fixed",
  } as ReviewNode;
  const wrong = {
    ...flop,
    sequence: 1,
    board: ["As", "3h", "7c"],
    solutionId: "other-line",
  };
  const unsolved = {
    ...turn,
    street: 3,
    board: [...turn.board, "Ts"],
    solutionId: undefined,
  };
  const targets = reportStreetTargets([wrong, flop, turn, unsolved], turn);
  assert.equal(targets[0]?.solutionId, "flop-fixed");
  assert.equal(targets[1], turn);
  assert.equal(targets[2], undefined);
  assert.equal(
    reportStreetTargets([{ ...flop, status: "failed" }], turn)[0],
    undefined,
  );
});

test("restored multi-street research paths identify earlier fixed street starts", () => {
  const current: ResearchStreetTarget = {
    board: ["2s", "3h", "4d", "5c", "9s"],
    path: [],
    turnPath: [
      { kind: "action", index: 0 },
      { kind: "action", index: 0 },
      { kind: "deal", card: "5c" },
      { kind: "action", index: 0 },
      { kind: "action", index: 0 },
      { kind: "deal", card: "9s" },
    ],
    labels: ["check", "check", "turn 5c", "check", "check", "river 9s"],
  };
  const targets = researchStreetTargets(current, []);
  assert.deepEqual(targets[1]?.turnPath, []);
  assert.deepEqual(targets[2]?.turnPath, current.turnPath!.slice(0, 3));
  assert.deepEqual(targets[2]?.board, current.board.slice(0, 4));
  assert.equal(targets[3], current);
  assert.equal(
    researchStreetTargets(
      { ...current, board: current.board.slice(0, 4), turnPath: [] },
      [],
    )[1],
    undefined,
    "turn-rooted solutions cannot invent a flop",
  );
});

test("visited forward nodes can be restored, but different action and card branches cannot", () => {
  const flop: ResearchStreetTarget = {
    board: ["2s", "3h", "4d"],
    path: [],
    turnPath: [{ kind: "action", index: 0 }],
    labels: ["check"],
  };
  const turn: ResearchStreetTarget = {
    board: [...flop.board, "5c"],
    path: [],
    turnPath: [
      ...flop.turnPath!,
      { kind: "action", index: 0 },
      { kind: "deal", card: "5c" },
    ],
    labels: ["check", "check", "turn 5c"],
  };
  assert.equal(researchStreetTargets(flop, [turn])[2], turn);
  assert.equal(
    researchStreetTargets(
      { ...flop, turnPath: [{ kind: "action", index: 1 }] },
      [turn],
    )[2],
    undefined,
  );
  assert.equal(
    researchStreetTargets({ ...flop, board: ["As", "3h", "4d"] }, [turn])[2],
    undefined,
  );
  assert.equal(researchStreetTargets(flop, [])[3], undefined);
});
