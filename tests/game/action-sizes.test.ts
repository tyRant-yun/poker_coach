import { test } from "node:test";
import assert from "node:assert/strict";
import { actionLabel } from "../../src/modules/analysis/action-label.ts";
import {
  parseRiverTree,
  percentageRiverDraft,
} from "../../src/modules/analysis/river-tree-draft.ts";

test("action sizes label exact pot bets, overbets and raises above the call", () => {
  const root = { potBb: 20, investedBb: [0, 0], actor: 0 as const };
  assert.equal(actionLabel("Bet(3000)", root), "下注至 30 bb · 150%底池");
  assert.equal(actionLabel("Bet(667)", root), "下注至 6.67 bb · 33.4%底池");
  assert.equal(
    actionLabel("Raise(6700)", { potBb: 39, investedBb: [7, 12], actor: 0 }),
    "加注至 67 bb · 125%跟注后底池",
  );
  assert.equal(
    actionLabel("AllIn(1200)", { potBb: 39, investedBb: [7, 12], actor: 0 }),
    "全下至 12 bb",
  );
  assert.equal(actionLabel("Check", root), "过牌");
  assert.equal(
    actionLabel("Bet(500)"),
    "下注至 5 bb",
    "旧解无上下文仍保留准确BB",
  );
  assert.equal(
    actionLabel("AllIn(1000)", { ...root, actor: null }),
    "全下至 10 bb",
  );
});

test("percentage river drafts freeze exact amounts at each node and retain legacy BB", () => {
  const draft =
    "下注 50%\n下注 150%\n过牌 > 下注 200%\n下注 50% > 加注 75%\n下注 50% > 加注 75% > 加注 50%\n下注至 4.25\n全下";
  const tree = parseRiverTree(draft, 1000, 5000);
  assert.deepEqual(
    tree.lines.map((l) => l.at(-1)),
    [
      { kind: "bet", amount: 500 },
      { kind: "bet", amount: 1500 },
      { kind: "bet", amount: 2000 },
      { kind: "raise", amount: 2000 },
      { kind: "raise", amount: 4500 },
      { kind: "bet", amount: 425 },
      { kind: "all-in", amount: 5000 },
    ],
  );
  assert.deepEqual(parseRiverTree("下注 150%", 2000, 5000).lines[0][0], {
    kind: "bet",
    amount: 3000,
  });
  assert.equal(
    parseRiverTree("下注 33.33%", 2000, 5000).lines[0][0].kind,
    "bet",
  );
  assert.throws(() => parseRiverTree("下注 200%", 1000, 1500), /超过有效筹码/);
  assert.deepEqual(parseRiverTree("下注 200%", 1000, 2000).lines[0][0], {
    kind: "all-in",
    amount: 2000,
  });
  assert.throws(
    () => parseRiverTree("下注 50% > 下注 50%", 1000, 5000),
    /行动与路径不符/,
  );
  assert.throws(() => parseRiverTree("加注 50%", 1000, 5000), /行动与路径不符/);
  assert.throws(() => parseRiverTree("下注 1.111%", 1000, 5000), /格式不正确/);
  const presets = parseRiverTree(percentageRiverDraft, 1000, 5000);
  assert.equal(presets.lines.length, 14);
  assert(
    presets.lines.some((l) => l[0].kind === "bet" && l[0].amount === 1250),
  );
  assert(
    presets.lines.some((l) => l[0].kind === "bet" && l[0].amount === 2000),
  );
});
