import { test } from "vitest";
import assert from "node:assert/strict";
import fs, {
  appendFileSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DiskStore, emptyState, hash } from "../../runtime/store.ts";
import { diffState } from "../../runtime/state-delta.ts";
import {
  checkpointJournal,
  journalCheckpointName,
  journalRolloverBytes,
  journalRolloverRecords,
} from "../../runtime/journal-checkpoint.ts";

function isolated(run: (directory: string) => void) {
  const directory = mkdtempSync(join(tmpdir(), "riverline-checkpoint-"));
  try {
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
const log = (directory: string) => join(directory, "journal.jsonl");
const checkpoint = (directory: string) =>
  join(directory, journalCheckpointName);
function legacy(directory: string, count: number, payload = "") {
  let state = emptyState("local");
  for (let i = 1; i <= count; i++) {
    state = structuredClone(state);
    state.revision = i;
    state.exposures = [payload || `legacy-${i}`];
    appendFileSync(
      log(directory),
      JSON.stringify({ checksum: hash(state), state }) + "\n",
    );
  }
  return state;
}
function v2(
  before: ReturnType<typeof emptyState>,
  after: ReturnType<typeof emptyState>,
) {
  return (
    JSON.stringify({
      version: 2,
      revision: after.revision,
      baseChecksum: hash(before),
      checksum: hash(after),
      patch: diffState(before, after),
    }) + "\n"
  );
}

test("v2 deltas retain undefined compatibility and mutable caller state without write amplification", () =>
  isolated((directory) => {
    let store = new DiskStore(directory);
    try {
      const next = structuredClone(store.state);
      next.exposures = ["x".repeat(256000)];
      (next as unknown as Record<string, unknown>).optional = undefined;
      store.commit(next);
      const size = lstatSync(log(directory)).size;
      // Callers can mutate the exposed state before commit; the private persisted
      // baseline must still capture it, rather than silently writing an empty diff.
      store.state.changes.push({
        sequence: 1,
        tool: "direct caller change",
        refs: [],
      });
      store.state.revision = 999; // Public mutation cannot alter the persisted base sequence.
      store.commit(store.state);
      assert(lstatSync(log(directory)).size - size < 1000);
      const lines = readFileSync(log(directory), "utf8")
        .trim()
        .split("\n")
        .map((s) => JSON.parse(s));
      assert(lines.every((r) => r.version === 2 && !Object.hasOwn(r, "state")));
      assert.equal(lines[1].baseChecksum, lines[0].checksum);
      const expected = hash(store.state);
      store.close();
      store = new DiskStore(directory);
      assert.equal(hash(store.state), expected);
      assert.deepEqual(store.state.changes, [
        { sequence: 1, tool: "direct caller change", refs: [] },
      ]);
      assert.equal(store.state.revision, 2);
    } finally {
      store.close();
    }
  }));

test("fully verified legacy journal compacts once, retains exact archive, then reopens from checkpoint", () =>
  isolated((directory) => {
    const expected = legacy(directory, 24, "preserved-" + "x".repeat(400000));
    const original = readFileSync(log(directory));
    assert(original.length > journalRolloverBytes);
    const firstStart = performance.now();
    let store = new DiskStore(directory);
    const migrationMs = performance.now() - firstStart;
    try {
      assert.equal(hash(store.state), hash(expected));
      assert.equal(lstatSync(log(directory)).size, 0);
      const cp = JSON.parse(readFileSync(checkpoint(directory), "utf8"));
      assert.equal(cp.archives.length, 1);
      assert.deepEqual(
        readFileSync(join(directory, cp.archives[0].file)),
        original,
      );
      assert.equal(cp.archives[0].sha256, hash(original));
      const next = structuredClone(store.state);
      next.changes.push({ sequence: 1, tool: "post-checkpoint", refs: [] });
      store.commit(next);
      assert(lstatSync(log(directory)).size < 1000);
      store.close();
      const restartStart = performance.now();
      store = new DiskStore(directory);
      const restartMs = performance.now() - restartStart;
      assert.deepEqual(store.state.changes, [
        { sequence: 1, tool: "post-checkpoint", refs: [] },
      ]);
      assert.equal(store.state.revision, 25);
      // Informational, machine-bound dry-run evidence; no flaky latency assertion.
      console.info(
        JSON.stringify({
          journalCheckpointDryRun: {
            legacyBytes: original.length,
            migrationMs,
            restartMs,
            activeBytes: lstatSync(log(directory)).size,
          },
        }),
      );
    } finally {
      store.close();
    }
  }));

test("record-count rollover bounds tiny deltas and verifies every older archive on subsequent restarts", () =>
  isolated((directory) => {
    let store = new DiskStore(directory);
    try {
      for (let i = 0; i < journalRolloverRecords * 2 + 1; i++)
        store.commit(structuredClone(store.state));
      const expected = hash(store.state);
      const cp = JSON.parse(readFileSync(checkpoint(directory), "utf8"));
      assert.equal(cp.archives.length, 2);
      assert(lstatSync(log(directory)).size < 1000);
      store.close();
      store = new DiskStore(directory);
      assert.equal(hash(store.state), expected);
      store.close();
      const firstArchive = join(directory, cp.archives[0].file),
        bytes = readFileSync(firstArchive);
      bytes[bytes.length - 2] ^= 1;
      writeFileSync(firstArchive, bytes);
      assert.throws(() => new DiskStore(directory), /已提交日志损坏/);
      assert.deepEqual(readFileSync(firstArchive), bytes);
    } finally {
      store.close();
    }
  }));

test("checkpoint corruption, removal, archive loss and foreign workspace fail closed", () => {
  for (const damage of [
    "checkpoint",
    "missing-checkpoint",
    "archive",
    "workspace",
  ] as const)
    isolated((directory) => {
      const state = legacy(directory, 1);
      const archives = checkpointJournal(directory, state, [], hash);
      const journalBefore = readFileSync(log(directory));
      if (damage === "checkpoint") {
        const cp = JSON.parse(readFileSync(checkpoint(directory), "utf8"));
        cp.state.exposures[0] = "tampered";
        writeFileSync(checkpoint(directory), JSON.stringify(cp));
      } else if (damage === "missing-checkpoint")
        fs.unlinkSync(checkpoint(directory));
      else if (damage === "archive")
        fs.unlinkSync(join(directory, archives[0].file));
      assert.throws(
        () =>
          new DiskStore(
            directory,
            damage === "workspace" ? "foreign" : "local",
          ),
        /已提交日志损坏/,
      );
      assert.deepEqual(readFileSync(log(directory)), journalBefore);
    });
});

test("crash before checkpoint publication retains legacy replay; published checkpoint accepts only exact archived active prefix", () => {
  isolated((directory) => {
    legacy(directory, 2);
    const original = readFileSync(log(directory));
    copyFileSync(
      log(directory),
      join(
        directory,
        "journal-archive-2-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jsonl",
      ),
    );
    const store = new DiskStore(directory);
    try {
      assert.equal(store.state.revision, 2);
      assert.deepEqual(readFileSync(log(directory)), original);
    } finally {
      store.close();
    }
  });
  isolated((directory) => {
    const state = legacy(directory, 2),
      original = readFileSync(log(directory));
    checkpointJournal(directory, state, [], hash);
    // Model rename-before-truncate crash, with a later valid appended delta.
    const after = structuredClone(state);
    after.revision++;
    after.changes.push({ sequence: 1, tool: "after-publication", refs: [] });
    writeFileSync(
      log(directory),
      Buffer.concat([original, Buffer.from(v2(state, after))]),
    );
    let store = new DiskStore(directory);
    try {
      assert.equal(hash(store.state), hash(after));
      store.close();
      store = new DiskStore(directory);
      assert.equal(hash(store.state), hash(after));
      store.close();
      const corrupted = readFileSync(log(directory));
      corrupted[10] ^= 1;
      writeFileSync(log(directory), corrupted);
      assert.throws(() => new DiskStore(directory), /已提交日志损坏/);
      assert.deepEqual(readFileSync(log(directory)), corrupted);
    } finally {
      store.close();
    }
  });
});

test("checkpoint publication failure cannot truncate original and old complete/torn delta recovery remains strict", () => {
  isolated((directory) => {
    const state = legacy(directory, 1),
      original = readFileSync(log(directory));
    const sync = fs.fsyncSync;
    try {
      fs.fsyncSync = () => {
        throw Error("injected fsync failure");
      };
      syncBuiltinESMExports();
      assert.throws(
        () => checkpointJournal(directory, state, [], hash),
        /injected/,
      );
    } finally {
      fs.fsyncSync = sync;
      syncBuiltinESMExports();
    }
    assert.deepEqual(readFileSync(log(directory)), original);
    assert.equal(existsSync(checkpoint(directory)), false);
    const store = new DiskStore(directory);
    store.close();
  });
  isolated((directory) => {
    let store = new DiskStore(directory);
    store.commit(structuredClone(store.state));
    store.close();
    const original = readFileSync(log(directory));
    appendFileSync(log(directory), '{"version":2,"patch":');
    store = new DiskStore(directory);
    store.close();
    assert.deepEqual(readFileSync(log(directory)), original);
    assert(readdirSync(directory).some((n) => n.startsWith("damaged-")));
    const record = JSON.parse(original.toString());
    record.baseChecksum = "0".repeat(64);
    const corrupt = JSON.stringify(record) + "\n";
    writeFileSync(log(directory), corrupt);
    assert.throws(() => new DiskStore(directory), /已提交日志损坏/);
    assert.equal(readFileSync(log(directory), "utf8"), corrupt);
  });
});

test("IO error after checkpoint publication/truncate poisons the writer and reopens with the complete archive chain", () =>
  isolated((directory) => {
    let store = new DiskStore(directory);
    const truncate = fs.ftruncateSync;
    try {
      for (let i = 0; i < journalRolloverRecords - 1; i++)
        store.commit(structuredClone(store.state));
      try {
        fs.ftruncateSync = (fd, length) => {
          truncate(fd, length);
          throw Error("injected post-truncate failure");
        };
        syncBuiltinESMExports();
        assert.throws(
          () => store.commit(structuredClone(store.state)),
          /post-truncate/,
        );
      } finally {
        fs.ftruncateSync = truncate;
        syncBuiltinESMExports();
      }
      assert.throws(
        () => store.commit(structuredClone(store.state)),
        /存储已关闭/,
      );
      assert(existsSync(checkpoint(directory)));
      store = new DiskStore(directory);
      assert.equal(store.state.revision, journalRolloverRecords);
      for (let i = 0; i < journalRolloverRecords; i++)
        store.commit(structuredClone(store.state));
      const cp = JSON.parse(readFileSync(checkpoint(directory), "utf8"));
      assert.equal(cp.archives.length, 2);
      store.close();
      store = new DiskStore(directory);
      assert.equal(store.state.revision, journalRolloverRecords * 2);
    } finally {
      fs.ftruncateSync = truncate;
      syncBuiltinESMExports();
      store.close();
    }
  }));

test("every v2 binding and malformed patch corruption fails closed without changing submitted bytes", () => {
  for (const field of [
    "baseChecksum",
    "checksum",
    "revision",
    "patch",
  ] as const)
    isolated((directory) => {
      const store = new DiskStore(directory);
      store.commit(structuredClone(store.state));
      store.close();
      const record = JSON.parse(readFileSync(log(directory), "utf8"));
      if (field === "revision") record.revision++;
      else if (field === "patch")
        record.patch = [{ op: "set", path: ["__proto__", "bad"], value: true }];
      else record[field] = "0".repeat(64);
      const corrupt = JSON.stringify(record) + "\n";
      writeFileSync(log(directory), corrupt);
      assert.throws(() => new DiskStore(directory), /已提交日志损坏/);
      assert.equal(readFileSync(log(directory), "utf8"), corrupt);
      assert(
        readdirSync(directory).some((name) => name.startsWith("damaged-")),
      );
    });
});

test(
  "bulk valid JSON updates exceeding the delta operation cap use one root replacement",
  () =>
    isolated((directory) => {
      let store = new DiskStore(directory);
      try {
        const first = structuredClone(store.state);
        const bulk = Object.fromEntries(
          Array.from({ length: 100001 }, (_, i) => [String(i), i]),
        );
        (first as unknown as Record<string, unknown>).bulk = bulk;
        store.commit(first);
        const second = structuredClone(store.state);
        const changed = (second as unknown as { bulk: Record<string, number> })
          .bulk;
        for (const key of Object.keys(changed)) changed[key]++;
        store.commit(second);
        const records = readFileSync(log(directory), "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
        assert.equal(records[1].patch.length, 1);
        assert.deepEqual(records[1].patch[0].path, []);
        const expected = hash(store.state);
        store.close();
        store = new DiskStore(directory);
        assert.equal(hash(store.state), expected);
      } finally {
        store.close();
      }
    }),
  15000,
);
