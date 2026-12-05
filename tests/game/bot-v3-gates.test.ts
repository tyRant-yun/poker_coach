import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  huExploitabilityBb,
  pilotNormalApproximation,
} from "../../contracts/bot-v3-gates.ts";
import { computeProfiles } from "../../contracts/bot-v3.ts";

test("independent matching-pennies best responses expose the NashConv factor and current-BB normalization", () => {
  // A = [[+100,-100],[-100,+100]], p=q=(1,0): unilateral gains are 0 and 200 chips.
  const matrix = [
      [100, -100],
      [-100, 100],
    ],
    p = [1, 0],
    q = [1, 0];
  const br0 = Math.max(
    ...matrix.map((row) => row.reduce((sum, x, j) => sum + x * q[j], 0)),
  );
  const br1 = -Math.min(
    ...q.map((_, j) => matrix.reduce((sum, row, i) => sum + row[j] * p[i], 0)),
  );
  assert.equal(br0 + br1, 200);
  assert.equal(huExploitabilityBb(br0 + br1, 100), 1);
  assert.equal(huExploitabilityBb(br0 + br1, 200), 0.5);
  assert.equal(huExploitabilityBb(0, 100), 0);
  assert.throws(() => huExploitabilityBb(-1, 100));
  assert.throws(() => huExploitabilityBb(1, 0));
  assert.throws(() => huExploitabilityBb(Infinity, 100));
});

test("higher pilot variance increases required sample and target effect is not selected from formal results", () => {
  const a = pilotNormalApproximation(10, 1),
    b = pilotNormalApproximation(20, 1);
  assert.ok(b >= 4 * a - 4);
  assert.ok(pilotNormalApproximation(10, 0.5) > a);
  assert.throws(() => pilotNormalApproximation(10, 0));
  const gates = JSON.parse(
    readFileSync(
      new URL("../../contracts/bot-v3/release-gates.json", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(gates.resources.profiles, computeProfiles);
  assert.equal(gates.strength.pilot.formalRunAllowed, false);
  assert.equal(gates.strength.pilot.formalSampleCounts, null);
  assert.equal(gates.productionEnabled, false);
  assert.equal(gates.numerical.empiricalLeafErrorIsCertifiedUpperBound, false);
  assert.equal(gates.coverage.failuresAndPausesInDenominator, true);
});
