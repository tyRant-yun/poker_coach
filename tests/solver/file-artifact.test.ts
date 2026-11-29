import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  writeFileSync,
  statSync,
  existsSync,
  openSync,
  closeSync,
  writeSync,
  ftruncateSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { join, sep } from "node:path";
import { tmpdir } from "node:os";
import { DiskStore, hash, ref } from "../../runtime/store.ts";
import {
  fingerprintFile,
  type FilePageIndex,
} from "../../runtime/blob-file.ts";
import { AnalysisService } from "../../runtime/service.ts";

const clean = (directory: string) => {
  assert(directory.startsWith(tmpdir() + sep));
  rmSync(directory, { recursive: true, force: true });
};
function content() {
  const data = Buffer.alloc(65536 * 2 + 43);
  for (let i = 0; i < data.length; i++)
    data[i] = (i + Math.floor(i / 65536) * 17) % 251;
  return data;
}

test("file-backed artifact preserves checked pages, legacy blocks, restart identity and corruption detection", () => {
  const directory = mkdtempSync(join(tmpdir(), "native-file-pages-"));
  const bytes = content(),
    input = join(directory, "source.bin");
  writeFileSync(input, bytes);
  let store = new DiskStore(join(directory, "store"));
  try {
    const file = store.artifactFile(fingerprintFile(input, bytes.length));
    const index = store.get<FilePageIndex>(file.indexHash!);
    assert.equal(index.storage, "file-pages/1");
    assert.equal(index.pageHashes.length, 3);
    assert.equal(
      existsSync(join(store.directory, "blobs", index.pageHashes[0])),
      false,
      "new representation must not duplicate every page file",
    );
    assert.deepEqual(store.artifactPage(file, 0), bytes.subarray(0, 65536));
    assert.deepEqual(store.artifactPage(file, 2), bytes.subarray(131072));
    assert.throws(() => store.artifactPage(file, 3), /ARTIFACT_INCOMPLETE/);
    const legacy = store.artifact(bytes);
    assert.notEqual(file.ref.contentHash, legacy.ref.contentHash);
    assert.deepEqual(
      store.artifactPage(legacy, 1),
      bytes.subarray(65536, 131072),
    );
    const state = structuredClone(store.state);
    state.artifacts[file.ref.id] = file;
    store.commit(state);
    store.close();
    store = new DiskStore(join(directory, "store"));
    assert.deepEqual(
      store.artifactPage(file, 1),
      bytes.subarray(65536, 131072),
    );
    const fd = openSync(join(store.directory, "blobs", file.hash), "r+");
    try {
      writeSync(fd, Buffer.from([bytes[10] ^ 255]), 0, 1, 10);
    } finally {
      closeSync(fd);
    }
    assert.throws(() => store.artifactPage(file, 0), /ARTIFACT_INCOMPLETE/);
    assert.throws(() => store.getBytes(file.hash), /ARTIFACT_INCOMPLETE/);
    assert.deepEqual(store.artifactPage(file, 2), bytes.subarray(131072));
  } finally {
    store.close();
    clean(directory);
  }
});

test("changed staged files never publish an artifact or leave incoming temporary files", () => {
  const directory = mkdtempSync(join(tmpdir(), "native-file-changed-"));
  const input = join(directory, "source.bin"),
    bytes = content();
  writeFileSync(input, bytes);
  const store = new DiskStore(join(directory, "store"));
  try {
    const expected = fingerprintFile(input, bytes.length);
    bytes[50] ^= 255;
    writeFileSync(input, bytes);
    assert.throws(() => store.artifactFile(expected), /checksum changed/);
    assert.equal(
      existsSync(join(store.directory, "blobs", expected.hash)),
      false,
    );
    assert.equal(
      readdirSync(join(store.directory, "blobs")).some((n) =>
        n.startsWith(".incoming-"),
      ),
      false,
    );
  } finally {
    store.close();
    clean(directory);
  }
});

test("bounded workspace backup restores file-page indices and rejects a forged page index with otherwise valid blob checksums", () => {
  const directory = mkdtempSync(join(tmpdir(), "file-backup-"));
  const store = new DiskStore(join(directory, "store")),
    service = new AnalysisService(store);
  const call = (name: string, input: Record<string, unknown> = {}) =>
    service.execute(name, {
      workspaceId: "local",
      expectedRevision: store.state.revision,
      requestId: crypto.randomUUID(),
      ...input,
    });
  try {
    const input = join(directory, "source.bin");
    writeFileSync(input, content());
    const artifact = store.artifactFile(fingerprintFile(input, 200000));
    const state = structuredClone(store.state);
    state.artifacts[artifact.ref.id] = artifact;
    store.commit(state);
    const exported = call("workspace_export");
    assert(exported.ok, JSON.stringify(exported));
    const backupArtifact =
      store.state.artifacts[(exported.data as { ref: { id: string } }).ref.id];
    const backup = JSON.parse(store.getBytes(backupArtifact.hash).toString());
    const restored = call("workspace_import", { backup });
    assert(restored.ok, JSON.stringify(restored));
    assert.deepEqual(
      store.artifactPage(artifact, 2),
      content().subarray(131072),
    );
    const forged = structuredClone(backup),
      old = forged.payload.state.artifacts[artifact.ref.id];
    const index = JSON.parse(
      Buffer.from(forged.payload.blobs[old.indexHash], "base64").toString(),
    );
    index.pageHashes[0] = "0".repeat(64);
    const bytes = Buffer.from(JSON.stringify(index)),
      indexHash = hash(bytes);
    forged.payload.blobs[indexHash] = bytes.toString("base64");
    old.indexHash = indexHash;
    old.ref = ref("artifact", { hash: old.hash, bytes: old.bytes, indexHash });
    delete forged.payload.state.artifacts[artifact.ref.id];
    forged.payload.state.artifacts[old.ref.id] = old;
    forged.checksum = hash(forged.payload);
    const revision = store.state.revision,
      rejected = call("workspace_import", { backup: forged });
    assert.equal(rejected.ok, false);
    if (!rejected.ok) assert.match(rejected.message, /分页校验失败/);
    assert.equal(store.state.revision, revision);
  } finally {
    service.close();
    clean(directory);
  }
});

test("large native files stay readable by page while unsupported whole-workspace backup fails before reading their body", () => {
  const directory = mkdtempSync(join(tmpdir(), "wide-backup-limit-"));
  const input = join(directory, "large.bin"),
    fd = openSync(input, "wx");
  try {
    ftruncateSync(fd, 129 * 1024 * 1024);
  } finally {
    closeSync(fd);
  }
  const store = new DiskStore(join(directory, "store")),
    service = new AnalysisService(store);
  try {
    const artifact = store.artifactFile(fingerprintFile(input, 2 ** 31));
    const state = structuredClone(store.state);
    state.artifacts[artifact.ref.id] = artifact;
    store.commit(state);
    const original = store.getBytes.bind(store);
    let bodyReads = 0;
    store.getBytes = (digest: string) => {
      if (digest === artifact.hash) bodyReads++;
      return original(digest);
    };
    const reply = service.execute("workspace_export", {
      workspaceId: "local",
      expectedRevision: store.state.revision,
      requestId: crypto.randomUUID(),
    });
    assert(!reply.ok);
    assert.equal(reply.code, "RESOURCE_LIMIT");
    assert.equal(reply.retryable, false);
    assert.equal(bodyReads, 0);
    assert.equal(store.artifactPage(artifact, 2063).length, 65536);
    assert.equal(statSync(input).size, artifact.bytes);
  } finally {
    service.close();
    clean(directory);
  }
});
