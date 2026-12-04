import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  assertJourneyInventory,
  journeyPlan,
  isolatedDataDirectory,
  journeyExitCode,
} from "../../scripts/e2e-plan.ts";
import { referenceSkip } from "../helpers/reference-requirements.ts";
import { copyWorkspaceFixture } from "../helpers/workspace-fixture.ts";

test("browser inventory covers current SNG/review and explicitly retained legacy journeys", () => {
  assertJourneyInventory();
  const normal = journeyPlan([]),
    all = journeyPlan(["--suite=all"]);
  for (const name of ["sng", "reference-repair", "real-solver"])
    assert(normal.files.includes(name));
  assert(!normal.files.includes("teaching"));
  assert(all.files.includes("teaching"));
  assert.equal(new Set(all.files).size, all.files.length);
});
test("explicit selected files keep separate workspaces without dropping grep or accepting unsafe configuration overrides", () => {
  const p = journeyPlan([
    "tests/journeys/sng.spec.ts",
    "tests/journeys/real-solver.spec.ts",
    "--grep",
    "restores",
  ]);
  assert.deepEqual(p.files, ["sng", "real-solver"]);
  assert.deepEqual(p.forwarded, ["--grep", "restores"]);
  for (const args of [
    ["--config", "playwright-unsafe.ts"],
    ["--output=.data/riverline-s1/local"],
    ["--suite=unknown"],
    ["unknown.spec.ts"],
  ])
    assert.throws(() => journeyPlan(args));
});
test("browser data and output locations reject user stores, parent traversal, and artifact roots", () => {
  for (const path of [
    ".data/riverline-s1/local",
    ".artifacts",
    ".data/validation",
    ".artifacts/../.data/riverline-s1/local",
  ])
    assert.throws(() => isolatedDataDirectory(path));
  assert.equal(
    isolatedDataDirectory(".artifacts/test-runs/test/data"),
    resolve(".artifacts/test-runs/test/data"),
  );
});
test("missing source assets are explicit skips, and mandatory reference gates fail instead of silently passing", () => {
  assert.match(
    String(referenceSkip("RIVERLINE_REFERENCE_DIRECTORY", {})),
    /missing RIVERLINE_REFERENCE_DIRECTORY/,
  );
  assert.throws(
    () =>
      referenceSkip("RIVERLINE_H05_DIRECTORY", {
        RIVERLINE_REQUIRE_REFERENCES: "1",
      }),
    /Required reference gate/,
  );
  assert.equal(
    referenceSkip("RIVERLINE_H05_DIRECTORY", {
      RIVERLINE_H05_DIRECTORY: "configured",
    }),
    false,
    "configured but invalid assets must reach the read and fail, never become a skip",
  );
});
test("closed historical fixture is copied without modifying its original, lock, or unrelated artifacts", () => {
  const root = mkdtempSync(join(tmpdir(), "riverline-fixture-copy-")),
    source = join(root, "source"),
    destination = join(root, "isolated");
  mkdirSync(join(source, "blobs"), { recursive: true });
  writeFileSync(join(source, "journal.jsonl"), "original");
  writeFileSync(join(source, "blobs", "immutable"), "blob");
  writeFileSync(join(source, "unrelated.log"), "not a fixture input");
  writeFileSync(join(source, "writer.lock"), "0");
  try {
    copyWorkspaceFixture(source, destination);
    writeFileSync(join(destination, "journal.jsonl"), "test mutation");
    assert.equal(
      readFileSync(join(source, "journal.jsonl"), "utf8"),
      "original",
    );
    assert.equal(
      readFileSync(join(destination, "blobs", "immutable"), "utf8"),
      "blob",
    );
    assert(!existsSync(join(destination, "writer.lock")));
    assert(!existsSync(join(destination, "unrelated.log")));
    assert.throws(() => copyWorkspaceFixture(source, destination), /empty/);
    assert.throws(
      () => copyWorkspaceFixture(source, join(source, "nested")),
      /inside/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("fixture copying refuses an active business writer", () => {
  const root = mkdtempSync(join(tmpdir(), "riverline-fixture-active-")),
    source = join(root, "source");
  mkdirSync(source);
  writeFileSync(join(source, "journal.jsonl"), "original");
  writeFileSync(join(source, "writer.lock"), String(process.pid));
  try {
    assert.throws(
      () => copyWorkspaceFixture(source, join(root, "copy")),
      /live writer/,
    );
    assert.equal(
      readFileSync(join(source, "journal.jsonl"), "utf8"),
      "original",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a run with only skips, no matches, missing reports or flaky retries cannot be reported as a passing gate", () => {
  const empty = { passed: 0, failed: 0, skipped: 0, flaky: 0 };
  assert.equal(journeyExitCode(empty, 0, false), 1);
  assert.equal(journeyExitCode({ ...empty, skipped: 4 }, 0, false), 1);
  assert.equal(journeyExitCode({ ...empty, passed: 2, flaky: 1 }, 0, false), 1);
  assert.equal(journeyExitCode({ ...empty, passed: 2 }, 1, false), 1);
  assert.equal(journeyExitCode({ ...empty, passed: 2 }, 0, true), 1);
  assert.equal(
    journeyExitCode({ ...empty, passed: 2, skipped: 1 }, 0, false),
    0,
  );
});
