import { test } from "node:test";
import assert from "node:assert/strict";
import type { StrategyPack } from "../../src/modules/play/strategy.ts";
import {
  buildFlopRangeHandoff,
  compatibleOpponentMass,
  derivePreflopRanges,
} from "../../src/modules/play/preflop-ranges.ts";

const open = { position: "BTN/SB", kind: "raise", amount: 250 } as const;
const call = { position: "BB", kind: "call" } as const;
const root: Pick<StrategyPack, "rootRanges" | "nodes"> & {
  source: Pick<StrategyPack["source"], "originalSha256">;
} = {
  source: { originalSha256: "a".repeat(64) },
  rootRanges: [
    { AcAd: 1, KhKs: 1, "2c2d": 1 },
    { AcQc: 1, AhAs: 1, "2c3d": 1 },
  ],
  nodes: [
    {
      path: [],
      actor: "BTN/SB",
      actions: [open, { position: "BTN/SB", kind: "fold" }],
      rows: {
        AcQc: { frequencies: [0.75, 0.25] },
        AhAs: { frequencies: [0.5, 0.5] },
        "2c3d": { frequencies: [0.25, 0.75] },
      },
      continuation: "synthetic test",
    },
    {
      path: [open],
      actor: "BB",
      actions: [call, { position: "BB", kind: "fold" }],
      rows: {
        AcAd: { frequencies: [0.5, 0.5] },
        KhKs: { frequencies: [0.25, 0.75] },
        "2c2d": { frequencies: [0.75, 0.25] },
      },
      continuation: "synthetic test",
    },
  ],
};

test("open and call multiply each player's range, then flop removes blockers", () => {
  const packHash = "b".repeat(64);
  const board = ["2d", "2h", "4s"];
  const path = [open, call];
  const result = buildFlopRangeHandoff(root, packHash, path, board);
  assert.deepEqual(result.ranges, [
    { AcAd: 0.5, KhKs: 0.25, "2c2d": 0 },
    { AcQc: 0.75, AhAs: 0.5, "2c3d": 0.25 },
  ]);
  // AcAd can face AhAs or 2c3d. KhKs can face all three remaining hands.
  assert.equal(
    result.jointMass,
    0.5 * (0.5 + 0.25) + 0.25 * (0.75 + 0.5 + 0.25),
  );
  assert.deepEqual(result.positiveCombos, [2, 3]);
  assert.deepEqual(result.seatOrder, ["BB", "BTN/SB"]);
  assert.equal(result.packHash, packHash);
  assert.equal(result.originalSha256, root.source.originalSha256);
  assert.deepEqual(result.path, path);
  assert.deepEqual(result.board, board);
  assert.notEqual(result.path[0], path[0]);
  assert.notEqual(result.board, board);
  assert.equal(root.rootRanges[0].AcAd, 1);
});

test("failure codes differentiate invalid board, off-tree, missing row and zero mass", () => {
  assert.throws(
    () => buildFlopRangeHandoff(root, "hash", [open, call], ["2d", "2d", "4s"]),
    { code: "invalid-board" },
  );
  assert.throws(
    () => buildFlopRangeHandoff(root, "hash", [open, call], ["2d", "3h"]),
    { code: "invalid-board" },
  );
  assert.throws(() => derivePreflopRanges(root, [{ ...open, amount: 251 }]), {
    code: "off-tree",
  });
  assert.throws(
    () =>
      derivePreflopRanges(
        { ...root, nodes: [{ ...root.nodes[0], rows: {} }] },
        [open],
      ),
    { code: "missing-row" },
  );
  assert.throws(
    () =>
      derivePreflopRanges(
        { ...root, rootRanges: [{ AcAd: 1 }, { AcQc: 1 }] },
        [],
      ),
    { code: "zero-reach" },
  );
});

test("positive joint mass does not imply reach for every positive-weight Hero combo", () => {
  const opponents = { AcQc: 1 };
  const lineage = derivePreflopRanges(
    { ...root, rootRanges: [{ AcAd: 1, KhKs: 1 }, opponents] },
    [],
  );
  assert.equal(lineage.jointMass, 1);
  assert.equal(lineage.ranges[0].AcAd, 1);
  assert.equal(compatibleOpponentMass("AcAd", opponents), 0);
  assert.equal(compatibleOpponentMass("KhKs", opponents), 1);
});

test("all combos survive to the full 49-card flop coordinate system without truncation", () => {
  const deck = [..."23456789TJQKA"].flatMap((rank) =>
    [..."cdhs"].map((suit) => rank + suit),
  );
  const fullRange = Object.fromEntries(
    deck.flatMap((card, i) =>
      deck.slice(i + 1).map((other) => [[card, other].sort().join(""), 1]),
    ),
  );
  assert.equal(Object.keys(fullRange).length, 1326);
  const result = buildFlopRangeHandoff(
    { ...root, rootRanges: [fullRange, fullRange] },
    "test",
    [],
    ["As", "Kd", "2h"],
  );
  assert.deepEqual(result.positiveCombos, [1176, 1176]);
  assert.equal(result.jointMass, 1176 * 1081); // C(49,2) × C(47,2)
});
