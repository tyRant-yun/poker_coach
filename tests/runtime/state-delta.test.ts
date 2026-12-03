import { test } from "vitest";
import assert from "node:assert/strict";
import { diffState, applyStateDelta } from "../../runtime/state-delta.ts";

test("nested JSON round trips, array replacement and independent copies preserve inputs", () => {
  const before = {
    revision: 1,
    removed: true,
    jobs: { j: { state: "running", progress: [1, 2] } },
    unchanged: { name: "x" },
  };
  const after = {
    revision: 2,
    jobs: { j: { state: "complete", progress: [1, 2, 3], value: null } },
    unchanged: { name: "x" },
    empty: {},
  };
  const original = structuredClone(before),
    final = structuredClone(after);
  const ops = diffState(before, after);
  assert(ops.some((o) => o.op === "delete" && o.path.join(".") === "removed"));
  assert(
    ops.some((o) => o.op === "set" && o.path.join(".") === "jobs.j.progress"),
  );
  assert(ops.every((o) => !o.path.some((p) => typeof p === "number")));
  const restored = applyStateDelta(before, ops) as typeof after;
  assert.deepEqual(restored, after);
  assert.deepEqual(before, original);
  restored.unchanged.name = "edited";
  restored.jobs.j.progress.push(4);
  assert.deepEqual(before, original);
  assert.deepEqual(after, final);
  assert.deepEqual(applyStateDelta(after, diffState(after, before)), before);
  assert.deepEqual(diffState(after, structuredClone(after)), []);
  assert.deepEqual(
    applyStateDelta(null, [{ op: "set", path: [], value: { hello: [] } }]),
    { hello: [] },
  );
});

test("large unchanged state produces small deltas and deterministic output", () => {
  const before = {
    revision: 1,
    entries: Object.fromEntries(
      Array.from({ length: 4000 }, (_, i) => [
        `j${i}`,
        { value: "x".repeat(100), count: i },
      ]),
    ),
  };
  const after = structuredClone(before);
  after.revision++;
  after.entries.j500.count++;
  const ops = diffState(before, after);
  assert.equal(ops.length, 2);
  assert(JSON.stringify(ops).length < 200);
  assert(JSON.stringify(before).length > 400000);
  assert.deepEqual(diffState(before, after), ops);
  assert.deepEqual(applyStateDelta(before, ops), after);
});

test("prototype pollution and non-JSON values are rejected in unchanged inputs, paths and nested values", () => {
  for (const key of ["__proto__", "constructor", "prototype"]) {
    const poison = JSON.parse(`{"safe":{"${key}":{"polluted":true}}}`);
    assert.throws(() => diffState(poison, poison), /forbidden/);
    assert.throws(
      () => applyStateDelta({}, [{ op: "set", path: [key], value: 1 }]),
      /invalid path/,
    );
    assert.throws(
      () => applyStateDelta({}, [{ op: "set", path: ["safe"], value: poison }]),
      /forbidden/,
    );
  }
  for (const value of [
    undefined,
    NaN,
    Infinity,
    1n,
    () => 1,
    new Date(),
    new Map(),
    Symbol("x"),
  ]) {
    assert.throws(() => diffState({}, { value }), /state-delta-invalid/);
    assert.throws(
      () => applyStateDelta({}, [{ op: "set", path: ["value"], value }]),
      /state-delta-invalid/,
    );
  }
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  assert.throws(() => diffState(cycle, {}), /cyclic/);
  const accessor = Object.defineProperty({}, "a", {
    enumerable: true,
    get() {
      throw Error("must never execute getter");
    },
  });
  assert.throws(() => diffState({}, accessor), /descriptor/);
  assert.throws(() => diffState({}, { sparse: Array(2) }), /sparse/);
  assert.throws(() => diffState({}, { [Symbol("hidden")]: 1 }), /symbol/);
  assert.equal(({} as { polluted?: boolean }).polluted, undefined);
});

test("malformed records, invalid roots, absent parents and array corruption fail atomically", () => {
  const before = { array: [1, { ok: true }], nested: { value: 1 } },
    copy = structuredClone(before);
  const bad = [
    null,
    {},
    [{ op: "unknown", path: [] }],
    [{ op: "set", path: ["x"] }],
    [{ op: "delete", path: ["x"], value: null }],
    [{ op: "set", path: ["x"], value: 1, extra: true }],
    [{ op: "set", path: [], value: [] }],
    [{ op: "delete", path: [] }],
    [{ op: "set", path: ["x", "missing"], value: 1 }],
    [{ op: "delete", path: ["missing"] }],
    [{ op: "delete", path: ["array", 0] }],
    [{ op: "set", path: ["array", 2], value: 2 }],
    [{ op: "set", path: ["array", "0"], value: 2 }],
    [{ op: "set", path: ["nested", 0], value: 2 }],
    [{ op: "set", path: [-1], value: 2 }],
    [{ op: "set", path: [0.5], value: 2 }],
    [{ op: "set", path: [null], value: 2 }],
    [{ op: "set", path: Array(101).fill("x"), value: 2 }],
  ];
  for (const ops of bad) {
    assert.throws(() => applyStateDelta(before, ops), /state-delta-invalid/);
    assert.deepEqual(before, copy);
  }
  assert.throws(
    () =>
      applyStateDelta(before, [
        { op: "set", path: ["nested", "value"], value: 5 },
        { op: "delete", path: ["absent"] },
      ]),
    /does not exist/,
  );
  assert.deepEqual(before, copy);
  assert.deepEqual(
    applyStateDelta(before, [
      { op: "set", path: ["array", 1, "ok"], value: false },
    ]),
    { array: [1, { ok: false }], nested: { value: 1 } },
  );
});

test("depth and operation bounds preserve large legal subtrees without recursive stack overflow", () => {
  let before: unknown = 1,
    after: unknown = 2;
  for (let i = 0; i < 500; i++) {
    before = { child: before };
    after = { child: after };
  }
  const ops = diffState(before, after);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].path.length, 100);
  assert.deepEqual(applyStateDelta(before, ops), after);
  assert.throws(
    () =>
      applyStateDelta(
        {},
        Array(100001).fill({ op: "set", path: ["a"], value: 1 }),
      ),
    /at most 100000/,
  );
  assert.throws(
    () =>
      diffState(
        {},
        Object.fromEntries(
          Array.from({ length: 100001 }, (_, i) => [String(i), i]),
        ),
      ),
    /100000/,
  );
  const shared = { value: 1 };
  assert.deepEqual(
    applyStateDelta({}, diffState({}, { a: shared, b: shared })),
    { a: { value: 1 }, b: { value: 1 } },
  );
});
