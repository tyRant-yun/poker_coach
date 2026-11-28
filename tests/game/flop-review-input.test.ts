import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  flopCaseFromCandidate,
  prepareFlopReview,
} from "../../runtime/game/flop-review-input.ts";
import type {
  GameAction,
  HandView,
  RuleView,
} from "../../src/modules/play/domain.ts";
import type { ReviewInput } from "../../src/modules/play/review.ts";

const helper = fileURLToPath(
  new URL("../../engines/rules/helper.py", import.meta.url),
);
const python =
  process.env.RIVERLINE_PYTHON ??
  (process.platform === "win32"
    ? ".venv-rules/Scripts/python.exe"
    : ".venv-rules/bin/python");
const deck = ["Ac", "Ad", "Ah", "As", "9s", "2d", "2h", "4s"];
for (const rank of "23456789TJQKA")
  for (const suit of "cdhs")
    if (!deck.includes(rank + suit)) deck.push(rank + suit);

const open = { actor: 1, kind: "raise", amount: 250 } as const;
const call = { actor: 0, kind: "call" } as const;
const check = { actor: 0, kind: "check" } as const;
const bet = { actor: 0, kind: "raise", amount: 250 } as const;
const tree = {
  flopBets: [250, 250],
  turnBets: [500, 500],
  riverBets: [1000, 1000],
} satisfies Parameters<typeof prepareFlopReview>[3];

function replay(actions: GameAction[], chips = 10000): RuleView {
  const result = spawnSync(python, [helper], {
    input:
      JSON.stringify({
        id: "flop-review-test",
        input: { players: 2, deck, actions, stacks: [chips, chips] },
      }) + "\n",
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  const reply = JSON.parse(result.stdout);
  assert.equal(reply.ok, true, reply.error);
  assert.equal(reply.result.version, "0.7.8");
  return reply.result;
}

function project(state: RuleView, hero: number, swapped = false): HandView {
  const map = (seat: number) => (swapped ? 1 - seat : seat);
  const reorder = <T>(values: T[]) =>
    swapped ? [...values].reverse() : values;
  const { holes, shown, ...publicState } = state;
  return {
    ...publicState,
    actor: state.actor === null ? null : map(state.actor),
    stacks: reorder(state.stacks),
    bets: reorder(state.bets),
    active: reorder(state.active),
    events: state.events.map((a) => ({ ...a, actor: map(a.actor) })),
    id: "replayed-hand",
    revision: 3,
    number: 1,
    hero: map(hero),
    heroCards: holes[hero],
    revealed: [],
    marks: [],
    decisions: [],
    // Exercise the same rule-to-physical projection used by GameService.
    ...(swapped
      ? { session: { positions: ["BTN/SB", "BB"] } as HandView["session"] }
      : {}),
  };
}

const strategyOpen = {
  position: "BTN/SB",
  kind: "raise",
  amount: 250,
} as const;
const pack: Parameters<typeof prepareFlopReview>[1] = {
  source: { originalSha256: "a".repeat(64) },
  rootRanges: [
    { AcAd: 1, KhKs: 1 },
    { AhAs: 1, "2d9c": 1 },
  ],
  nodes: [
    {
      path: [],
      actor: "BTN/SB",
      actions: [strategyOpen, { position: "BTN/SB", kind: "fold" }],
      rows: {
        AhAs: { frequencies: [0.5, 0.5] },
        "2d9c": { frequencies: [0.25, 0.75] },
      },
      continuation: "synthetic arithmetic fixture",
    },
    {
      path: [strategyOpen],
      actor: "BB",
      actions: [
        { position: "BB", kind: "call" },
        { position: "BB", kind: "fold" },
      ],
      rows: {
        AcAd: { frequencies: [0.75, 0.25] },
        KhKs: { frequencies: [0.25, 0.75] },
      },
      continuation: "synthetic arithmetic fixture",
    },
  ],
};
const packHash = "b".repeat(64);

test("four starting depths bind the real flop ledger and reject a different-depth strategy", () => {
  const hashes = new Set<string>();
  for (const stackBb of [100, 50, 30, 20] as const) {
    const root = {
      ...project(replay([open, call], stackBb * 100), 0),
      stackBb,
    };
    const input = {
      root,
      snapshot: root,
      sequence: 2,
      prefix: [],
      chosen: bet,
    };
    const result = prepareFlopReview(
      input,
      { ...pack, rules: { stackCentibb: stackBb * 100 } },
      packHash,
      tree,
    );
    assert.equal(result.status, "needs-native-preflight");
    if (result.status !== "needs-native-preflight") assert.fail(result.status);
    assert.equal(result.solverInput.pot, 500);
    assert.equal(result.solverInput.stack, stackBb * 100 - 250);
    hashes.add(result.inputHash);
    const mismatched = prepareFlopReview(
      input,
      { ...pack, rules: { stackCentibb: 1 } },
      packHash,
      tree,
    );
    assert.equal(mismatched.status, "reference-mismatch");
  }
  assert.equal(hashes.size, 4);
});

function prepared(input: ReviewInput, reference = pack, hash = packHash) {
  const result = prepareFlopReview(input, reference, hash, tree);
  if (result.status !== "needs-native-preflight")
    assert.fail(`Expected a candidate, got ${result.status}`);
  return result;
}

test("the pinned replay supplies the public flop, pot and effective stack", () => {
  const root = project(replay([open, call]), 0);
  const result = prepared({
    root,
    snapshot: root,
    sequence: 2,
    prefix: [],
    chosen: bet,
  });
  assert.deepEqual(result.solverInput.board, ["2d", "2h", "4s"]);
  assert.equal(result.solverInput.pot, 500);
  assert.equal(result.solverInput.stack, 9750);
  assert.deepEqual(result.solverInput.ranges, [
    { AcAd: 0.75, KhKs: 0.25 },
    { "2d9c": 0, AhAs: 0.5 },
  ]);
  assert.equal(result.source.jointMass, 0.5);
  assert.equal(result.decision.hero, 0);
  assert.deepEqual(result.source.path, [
    strategyOpen,
    { position: "BB", kind: "call" },
  ]);
  assert.match(result.source.rangeHash, /^[a-f0-9]{64}$/);
});

test("physical seat rotation, Hero cards and later flop actions leave the reference input unchanged", () => {
  const replayRoot = replay([open, call]);
  const root = project(replayRoot, 0);
  const first = prepared({
    root,
    snapshot: root,
    sequence: 2,
    prefix: [],
    chosen: bet,
  });
  const rotatedRoot = project(replayRoot, 1, true);
  const later = project(replay([open, call, check]), 1, true);
  const second = prepared({
    root: { ...rotatedRoot, heroCards: ["6c", "6d"] },
    snapshot: later,
    sequence: 3,
    prefix: [{ actor: 1, kind: "check" }],
    chosen: { actor: 0, kind: "raise", amount: 250 },
  });
  assert.equal(second.inputHash, first.inputHash);
  assert.equal(second.source.rangeHash, first.source.rangeHash);
  assert.notEqual(second.decisionHash, first.decisionHash);
  assert.equal(second.decision.hero, 1);
  assert.deepEqual(second.decision.prefix, [check]);
  assert.deepEqual(second.decision.chosen, {
    actor: 1,
    kind: "raise",
    amount: 250,
  });
  assert.equal(JSON.stringify(second).includes("6c"), false);
});

test("wrong size, corrupt ledger, different street and invalid model are explicit", () => {
  const root = project(replay([open, call]), 0);
  const input = { root, snapshot: root, sequence: 2, prefix: [], chosen: bet };
  const offTree = project(replay([{ ...open, amount: 251 }, call]), 0);
  assert.equal(
    prepareFlopReview(
      { ...input, root: offTree, snapshot: offTree },
      pack,
      packHash,
      tree,
    ).status,
    "off-tree",
  );
  assert.equal(
    prepareFlopReview(
      { ...input, root: { ...root, pot: 501 } },
      pack,
      packHash,
      tree,
    ).status,
    "invalid-ledger",
  );
  assert.equal(
    prepareFlopReview(
      { ...input, snapshot: { ...root, street: 2 } },
      pack,
      packHash,
      tree,
    ).status,
    "unsupported-hand",
  );
  assert.equal(
    prepareFlopReview(input, pack, packHash, { ...tree, flopBets: [0, 10000] })
      .status,
    "invalid-tree",
  );
  assert.equal(
    prepareFlopReview(
      { ...input, chosen: { ...bet, amount: 1 } },
      pack,
      packHash,
      tree,
    ).status,
    "invalid-decision",
  );
  assert.equal(
    prepareFlopReview(
      { ...input, snapshot: { ...root, events: [] } },
      pack,
      packHash,
      tree,
    ).status,
    "invalid-ledger",
  );
});

test("insertion order is stable for a source hash, and a new pack changes decision provenance", () => {
  const root = project(replay([open, call]), 0);
  const input = { root, snapshot: root, sequence: 2, prefix: [], chosen: bet };
  const first = prepared(input);
  const reordered = prepared(input, {
    ...pack,
    rootRanges: [{ KhKs: 1, AcAd: 1 }, pack.rootRanges[1]],
  });
  assert.equal(reordered.inputHash, first.inputHash);
  assert.equal(reordered.decisionHash, first.decisionHash);
  const updated = prepared(input, pack, "c".repeat(64));
  assert.equal(updated.inputHash, first.inputHash);
  assert.notEqual(updated.decisionHash, first.decisionHash);
});

test("case request uses basis points while preserving tiny positive weights", () => {
  const root = project(replay([open, call]), 0);
  const reference = structuredClone(pack);
  reference.rootRanges[0].AcAd = 1e-12;
  const candidate = prepared(
    { root, snapshot: root, sequence: 2, prefix: [], chosen: bet },
    reference,
  );
  const request = flopCaseFromCandidate("test", candidate);
  assert.ok(request);
  assert.equal(request.ranges[1].AhAs, 5000);
  assert.equal(request.ranges[0].KhKs, 2500);
  assert.equal(request.ranges[1]["2d9c"], 0);
  assert(request.ranges[0].AcAd > 0);
  for (const [seat, range] of request.ranges.entries())
    for (const [combo, basisPoints] of Object.entries(range))
      assert(
        Math.abs(
          basisPoints / 10000 - candidate.solverInput.ranges[seat][combo],
        ) < 1e-15,
      );
  assert.equal(
    flopCaseFromCandidate("test", { ...candidate, status: "over-capacity" }),
    undefined,
  );
});

test("later streets keep the frozen flop input and only extend the observed public prefix", () => {
  const flopRoot = project(replay([open, call]), 0);
  const first = prepareFlopReview(
    {
      root: flopRoot,
      flopRoot,
      snapshot: flopRoot,
      prefix: [],
      flopPrefix: [],
      sequence: 2,
      chosen: check,
    },
    pack,
    packHash,
    tree,
    6,
  );
  assert.equal(first.status, "needs-native-preflight");
  if (first.status !== "needs-native-preflight") assert.fail(first.status);
  for (const street of [2, 3]) {
    const prefix = Array.from({ length: 2 * (street - 1) }, (_, i) => ({
      actor: i % 2,
      kind: "check" as const,
    }));
    const snapshot = project(replay([open, call, ...prefix]), 0);
    const later = prepareFlopReview(
      {
        root: snapshot,
        flopRoot,
        snapshot,
        prefix: [],
        flopPrefix: prefix,
        sequence: 2 + prefix.length,
        chosen: check,
      },
      pack,
      packHash,
      tree,
      6,
    );
    assert.equal(later.status, "needs-native-preflight");
    if (later.status !== "needs-native-preflight") assert.fail(later.status);
    assert.equal(later.inputHash, first.inputHash);
    assert.equal(later.source.rangeHash, first.source.rangeHash);
    assert.deepEqual(later.solverInput.board, flopRoot.board);
    assert.equal(snapshot.board.length, street + 2);
  }
});
