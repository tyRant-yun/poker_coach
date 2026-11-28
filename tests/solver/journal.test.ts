import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  appendFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { journalRecords } from "../../runtime/journal.ts";
import { DiskStore } from "../../runtime/store.ts";

test("journal record paging preserves UTF-8 and byte offsets across tiny chunks", () => {
  const directory = mkdtempSync(join(tmpdir(), "journal-chunks-"));
  try {
    const path = join(directory, "journal.jsonl"),
      text = '{"研究":"原决策"}\n\n{"draft":"未完成"}';
    writeFileSync(path, text);
    const records = [...journalRecords(path, 3)];
    assert.deepEqual(
      records.map((r) => r.line),
      ['{"研究":"原决策"}', "", '{"draft":"未完成"}'],
    );
    assert.deepEqual(
      records.map((r) => r.terminated),
      [true, true, false],
    );
    assert.equal(records[0].end, Buffer.byteLength('{"研究":"原决策"}\n'));
    assert.equal(records.at(-1)!.end, Buffer.byteLength(text));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("journal recovery archives a partial tail exactly and never replaces committed corrupt records", () => {
  const directory = mkdtempSync(join(tmpdir(), "journal-recovery-"));
  let store = new DiskStore(directory);
  try {
    store.commit(structuredClone(store.state));
    store.close();
    const path = join(directory, "journal.jsonl"),
      valid = readFileSync(path);
    appendFileSync(path, '{"checksum":"partial');
    const damaged = readFileSync(path);
    store = new DiskStore(directory);
    assert.equal(store.state.revision, 1);
    assert.deepEqual(readFileSync(path), valid);
    const archive = readdirSync(directory).find((n) =>
      n.startsWith("damaged-"),
    )!;
    assert.deepEqual(readFileSync(join(directory, archive)), damaged);
    store.close();
    appendFileSync(path, '{"checksum":"committed-corrupt"}\n');
    const committed = readFileSync(path);
    assert.throws(() => new DiskStore(directory), /已提交日志损坏/);
    assert.deepEqual(
      readFileSync(path),
      committed,
      "committed corruption is never truncated",
    );
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("journal recovery terminates a complete last record before appending a new commit", () => {
  const directory = mkdtempSync(join(tmpdir(), "journal-newline-"));
  let store = new DiskStore(directory);
  try {
    store.commit(structuredClone(store.state));
    store.close();
    const path = join(directory, "journal.jsonl");
    writeFileSync(path, readFileSync(path).subarray(0, -1));
    store = new DiskStore(directory);
    assert.equal(store.state.revision, 1);
    store.commit(structuredClone(store.state));
    store.close();
    store = new DiskStore(directory);
    assert.equal(store.state.revision, 2);
    assert.equal(
      readdirSync(directory).some((n) => n.startsWith("damaged-")),
      false,
    );
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("journal recovery leaves the original untouched when archive sync fails", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "journal-sync-failure-"));
  const store = new DiskStore(directory);
  try {
    store.commit(structuredClone(store.state));
    store.close();
    const path = join(directory, "journal.jsonl");
    appendFileSync(path, '{"checksum":"partial');
    const original = readFileSync(path);
    const sync = fs.fsyncSync;
    let archiveSyncAttempted = false;
    t.mock.method(fs, "fsyncSync", (descriptor: number) => {
      if (fs.fstatSync(descriptor).size === original.length) {
        archiveSyncAttempted = true;
        throw Error("simulated archive sync failure");
      }
      return sync(descriptor);
    });
    syncBuiltinESMExports();
    assert.throws(
      () => new DiskStore(directory),
      /simulated archive sync failure/,
    );
    assert.equal(archiveSyncAttempted, true);
    assert.deepEqual(readFileSync(path), original);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
