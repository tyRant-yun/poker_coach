import { test } from "node:test";
import assert from "node:assert/strict";
import { rangeWeightStyle } from "../../src/shared/range-heat.ts";
import { scaleEvRow, displayBb } from "../../src/shared/poker-display.ts";
import { actionLabel } from "../../src/modules/analysis/action-label.ts";

const luminance = (color: string) => {
  const rgb = color.startsWith("#")
    ? [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
    : color.match(/\d+/g)!.map(Number);
  return rgb
    .map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    })
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
};
test("range shading: sub-0.1% is white, stronger weights darken monotonically and every label keeps 4.5:1 contrast", () => {
  assert.equal(rangeWeightStyle(0.00099).background, "#ffffff");
  assert.notEqual(rangeWeightStyle(0.001).background, "#ffffff");
  let previous = 1;
  for (let i = 0; i <= 1000; i++) {
    const style = rangeWeightStyle(i / 1000),
      a = luminance(style.background),
      b = luminance(style.color);
    assert(a <= previous + 1e-12);
    assert((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5);
    previous = a;
  }
});
test("SNG display converts EV with the current blind, preserves unknowns and raw evidence, and limits action-label decimals", () => {
  const raw = {
    combo: "AcAd",
    equity: 0.75,
    conditionalProbability: 0.0004,
    evBb: 9,
    actionEvBb: [3, 9],
  };
  const row = scaleEvRow({ ...raw, actionEvBb: [3, 9] }, 1 / 3);
  assert.equal(row.evBb, 3);
  assert.deepEqual(row.actionEvBb, [1, 3]);
  assert.equal(row.conditionalProbability, 0.0004);
  assert.equal(raw.evBb, 9);
  assert.equal(scaleEvRow({ evBb: null, actionEvBb: null }, 1 / 3).evBb, null);
  assert.throws(() => scaleEvRow({ evBb: 1 }, 0));
  assert.equal(displayBb(4 / 3), "1.33");
  assert.equal(
    actionLabel("Bet(400)", {
      bigBlind: 300,
      potBb: 4,
      investedBb: [0, 0],
      actor: 0,
    }),
    "下注至 1.33 bb · 33.3%底池",
  );
});
