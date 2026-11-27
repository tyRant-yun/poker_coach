import { test } from "node:test";
import assert from "node:assert/strict";
import type { TurnPath } from "../../contracts/solver/turn.ts";
import { followPagedSolution } from "../../runtime/game/paged-solution-path.ts";

const solution = { id: "fixed-flop", version: 1, contentHash: "a".repeat(64) };
const flop = ["2d", "2h", "4s"];
const turn = [...flop, "3s"];
const river = [...turn, "5c"];
const steps = [
  { kind: "action", action: { actor: 0, kind: "raise", amount: 250 } },
  { kind: "action", action: { actor: 1, kind: "call" } },
  { kind: "deal", card: "3s" },
  { kind: "action", action: { actor: 0, kind: "check" } },
  { kind: "action", action: { actor: 1, kind: "check" } },
  { kind: "deal", card: "5c" },
] as const;
const expected: TurnPath = [
  { kind: "action", index: 1 },
  { kind: "action", index: 1 },
  { kind: "deal", card: "3s" },
  { kind: "action", index: 0 },
  { kind: "action", index: 0 },
  { kind: "deal", card: "5c" },
];

const decision = (board: string[], actor: number, actions: string[]) => ({
  kind: "decision" as const,
  actor,
  board,
  actions,
  chanceCards: [],
});
const chance = (board: string[], card: string) => ({
  kind: "chance" as const,
  actor: null,
  board,
  actions: [],
  chanceCards: [
    { card, probability: 0.1 },
    { card: "9s", probability: 0 },
  ],
});
const nodes = [
  decision(flop, 0, ["Check", "Bet(250)"]),
  decision(flop, 1, ["Fold", "Call"]),
  chance(flop, "3s"),
  decision(turn, 0, ["Check"]),
  decision(turn, 1, ["Check"]),
  chance(turn, "5c"),
  decision(river, 0, ["Check", "AllIn(9500)"]),
];
const pageAt = (path: TurnPath) => ({
  solution: { ...solution },
  node: { ...structuredClone(nodes[path.length]), path },
  aggregate: { denominator: 0.5 },
});

test("reads each public edge through the same solution from flop to river", async () => {
  const calls: TurnPath[] = [];
  const result = await followPagedSolution(
    solution,
    flop,
    steps,
    async ({ solutionId, path }) => {
      assert.equal(solutionId, solution.id);
      assert.deepEqual(path, expected.slice(0, path.length));
      calls.push(path);
      return pageAt(path);
    },
  );
  assert.equal(result.status, "resolved");
  assert.deepEqual(result.path, expected);
  assert.equal(calls.length, 7);
});

test("rejects a different actor or exact raise-to size before querying a child", async () => {
  for (const action of [
    { actor: 1, kind: "raise", amount: 250 },
    { actor: 0, kind: "raise", amount: 251 },
  ] as const) {
    let reads = 0;
    const result = await followPagedSolution(
      solution,
      flop,
      [{ kind: "action", action }],
      async ({ path }) => {
        reads++;
        return pageAt(path);
      },
    );
    assert.equal(result.status, "off-tree");
    assert.equal(reads, 1);
  }
});

test("rejects a forbidden or zero-probability public deal and a zero-reach action", async () => {
  for (const [card, status] of [
    ["Kh", "off-tree"],
    ["9s", "zero-reach"],
  ] as const) {
    const result = await followPagedSolution(
      solution,
      flop,
      [...steps.slice(0, 2), { kind: "deal", card }],
      async ({ path }) => pageAt(path),
    );
    assert.equal(result.status, status);
    assert.equal(result.path.length, 2);
  }
  const zero = await followPagedSolution(
    solution,
    flop,
    steps,
    async ({ path }) => ({
      ...pageAt(path),
      aggregate: { denominator: path.length === 1 ? 0 : 0.5 },
    }),
  );
  assert.equal(zero.status, "zero-reach");
  assert.equal(zero.path.length, 1);
});

test("rejects stale solution versions, wrong echoed paths and wrong dealt boards", async () => {
  const corruptions = [
    (p: ReturnType<typeof pageAt>) => {
      p.solution.version++;
    },
    (p: ReturnType<typeof pageAt>) => {
      p.node.path = [];
    },
    (p: ReturnType<typeof pageAt>) => {
      p.node.board = [...flop, "6s"];
    },
  ];
  for (const corrupt of corruptions) {
    const result = await followPagedSolution(
      solution,
      flop,
      steps,
      async ({ path }) => {
        const page = pageAt(path);
        if (path.length === 3) corrupt(page);
        return page;
      },
    );
    assert.equal(result.status, "evidence-mismatch");
    assert.equal(result.path.length, 3);
  }
});

test("bounds a public path before making solver queries", async () => {
  const result = await followPagedSolution(
    solution,
    flop,
    Array(25).fill(steps[0]),
    async () => {
      assert.fail("query should not run for a path over the contract limit");
    },
  );
  assert.equal(result.status, "path-limit");
});
