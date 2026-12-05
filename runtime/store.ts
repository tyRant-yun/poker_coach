import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  openSync,
  closeSync,
  writeSync,
  fsyncSync,
  readFileSync,
  existsSync,
  unlinkSync,
  appendFileSync,
  readSync,
  lstatSync,
  fstatSync,
  copyFileSync,
  constants,
  ftruncateSync,
} from "node:fs";
import { journalRecords } from "./journal.ts";
import { applyStateDelta, diffState } from "./state-delta.ts";
import {
  checkpointJournal,
  loadJournalCheckpoint,
  journalRolloverBytes,
  journalRolloverRecords,
  type JournalArchive,
} from "./journal-checkpoint.ts";
import { resolve, join } from "node:path";
import type {
  Artifact,
  Ref,
  RuntimeState,
} from "../src/modules/analysis/domain.ts";
import { contractVersion } from "../src/modules/analysis/domain.ts";
import {
  filePageBytes,
  fingerprintFile,
  isFilePageIndex,
  type FilePageIndex,
} from "./blob-file.ts";

export function canonical(value: unknown): string {
  return JSON.stringify(normalize(value));
}
function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, normalize(v)]),
    );
  return value;
}
export const hash = (v: unknown) =>
  createHash("sha256")
    .update(typeof v === "string" || Buffer.isBuffer(v) ? v : canonical(v))
    .digest("hex");
export const ref = (
  kind: string,
  value: unknown,
  id = `${kind}-${randomUUID()}`,
  version = 1,
): Ref => ({ id, version, kind, contentHash: hash(value) });
export function emptyState(workspaceId: string): RuntimeState {
  return {
    schemaVersion: 1,
    contractVersion,
    workspaceId,
    revision: 0,
    situations: {},
    ranges: {},
    policies: {},
    specs: {},
    jobs: {},
    solutions: {},
    experiments: {},
    attempts: {},
    artifacts: {},
    objects: {},
    exposures: [],
    imports: {},
    receipts: {},
    changes: [],
  };
}
export class DiskStore {
  directory: string;
  state: RuntimeState;
  private lock: string;
  private descriptor: number;
  private closed = false;
  private journalState!: RuntimeState;
  private journalChecksum = "";
  private archives: JournalArchive[] = [];
  private recordsSinceCheckpoint = 0;
  constructor(directory: string, workspaceId = "local") {
    this.directory = resolve(directory);
    mkdirSync(this.directory, { recursive: true });
    mkdirSync(join(this.directory, "blobs"), { recursive: true });
    this.lock = join(this.directory, "writer.lock");
    if (existsSync(this.lock)) {
      const pid = Number(readFileSync(this.lock, "utf8"));
      let live = false;
      try {
        process.kill(pid, 0);
        live = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") live = true;
      }
      if (live) throw Error("此工作区已有运行中的写进程");
      unlinkSync(this.lock);
    }
    this.descriptor = openSync(this.lock, "wx");
    writeSync(this.descriptor, String(process.pid));
    fsyncSync(this.descriptor);
    try {
      this.state = emptyState(workspaceId);
      const journal = join(this.directory, "journal.jsonl");
      const checkpoint = loadJournalCheckpoint(
        this.directory,
        workspaceId,
        contractVersion,
        hash,
      );
      if (checkpoint) {
        this.state = checkpoint.state as RuntimeState;
        this.archives = checkpoint.archives;
      }
      if (existsSync(journal)) {
        let validEnd = checkpoint?.offset ?? 0,
          addNewline = false,
          partialTail = false;
        for (const entry of journalRecords(journal, 65536, validEnd)) {
          const { line } = entry;
          if (!line) {
            validEnd = entry.end;
            continue;
          }
          try {
            const record = JSON.parse(line) as {
              version?: number;
              revision?: number;
              baseChecksum?: string;
              patch?: unknown;
              checksum: string;
              state: RuntimeState;
            };
            let recovered: RuntimeState;
            if (record.version === 2) {
              if (
                Object.keys(record).sort().join(",") !==
                  "baseChecksum,checksum,patch,revision,version" ||
                record.revision !== this.state.revision + 1 ||
                record.baseChecksum !== hash(this.state)
              )
                throw Error("journal delta base/sequence");
              recovered = applyStateDelta(
                this.state,
                record.patch,
              ) as RuntimeState;
              if (recovered.revision !== record.revision)
                throw Error("journal delta revision");
            } else {
              if (record.version !== undefined)
                throw Error("journal unknown version");
              recovered = record.state;
            }
            if (
              record.checksum !== hash(recovered) ||
              recovered.workspaceId !== workspaceId ||
              recovered.contractVersion !== contractVersion
            )
              throw Error("journal validation");
            if (recovered.revision !== this.state.revision + 1)
              throw Error("journal sequence");
            this.state = recovered;
            this.recordsSinceCheckpoint++;
            validEnd = entry.end;
            addNewline = !entry.terminated;
          } catch {
            const archive = join(
              this.directory,
              `damaged-${Date.now()}-${randomUUID()}.jsonl`,
            );
            copyFileSync(journal, archive);
            const archiveDescriptor = openSync(archive, "r+");
            try {
              fsyncSync(archiveDescriptor);
            } finally {
              closeSync(archiveDescriptor);
            }
            if (entry.terminated)
              throw Error("已提交日志损坏，原件已封存；请恢复备份");
            partialTail = true;
            break;
          }
        }
        if (partialTail || addNewline) {
          const descriptor = openSync(journal, "r+");
          try {
            if (partialTail) ftruncateSync(descriptor, validEnd);
            else writeSync(descriptor, Buffer.from("\n"), 0, 1, validEnd);
            fsyncSync(descriptor);
          } finally {
            closeSync(descriptor);
          }
        }
      }
      this.journalState = JSON.parse(
        JSON.stringify(this.state),
      ) as RuntimeState;
      this.journalChecksum = hash(this.journalState);
      if (
        existsSync(journal) &&
        (lstatSync(journal).size >= journalRolloverBytes ||
          this.recordsSinceCheckpoint >= journalRolloverRecords)
      ) {
        this.archives = checkpointJournal(
          this.directory,
          this.journalState,
          this.archives,
          hash,
        );
        this.recordsSinceCheckpoint = 0;
      }
    } catch (error) {
      this.close();
      throw error;
    }
  }
  commit(next: RuntimeState) {
    if (this.closed) throw Error("存储已关闭");
    next.revision = this.journalState.revision + 1;
    const clean = JSON.parse(JSON.stringify(next)) as RuntimeState;
    if (
      clean.workspaceId !== this.journalState.workspaceId ||
      clean.contractVersion !== contractVersion
    )
      throw Error("journal state identity mismatch");
    const checksum = hash(clean);
    let patch;
    try {
      patch = diffState(this.journalState, clean);
    } catch (error) {
      // A valid bulk import can exceed the bounded operation count. Preserve it
      // as one checked root replacement rather than discarding data or relaxing
      // the delta decoder's limits. JSON/pollution errors still propagate.
      if (
        !(error instanceof Error) ||
        !error.message.includes("more than 100000 operations")
      )
        throw error;
      patch = [{ op: "set" as const, path: [], value: clean }];
    }
    const line =
      JSON.stringify({
        version: 2,
        revision: clean.revision,
        baseChecksum: this.journalChecksum,
        checksum,
        patch,
      }) + "\n";
    const journal = join(this.directory, "journal.jsonl");
    try {
      appendFileSync(journal, line);
      const fd = openSync(journal, "r+");
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      this.state = next;
      this.journalState = clean;
      this.journalChecksum = checksum;
      this.recordsSinceCheckpoint++;
      if (
        lstatSync(journal).size >= journalRolloverBytes ||
        this.recordsSinceCheckpoint >= journalRolloverRecords
      ) {
        this.archives = checkpointJournal(
          this.directory,
          clean,
          this.archives,
          hash,
        );
        this.recordsSinceCheckpoint = 0;
      }
    } catch (error) {
      // Publication/truncate/fsync may have succeeded before the error. Reopen
      // from checked on-disk metadata; never keep writing with stale archive/base
      // bookkeeping after an uncertain IO result.
      this.close();
      throw error;
    }
  }
  putBytes(bytes: Buffer): { hash: string; bytes: number } {
    const digest = hash(bytes),
      target = join(this.directory, "blobs", digest);
    if (!existsSync(target)) {
      const fd = openSync(target, "wx");
      try {
        writeSync(fd, bytes);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    }
    return { hash: digest, bytes: bytes.length };
  }
  getBytes(digest: string): Buffer {
    if (!/^[a-f0-9]{64}$/.test(digest)) throw Error("ARTIFACT_INCOMPLETE");
    try {
      const bytes = readFileSync(join(this.directory, "blobs", digest));
      if (hash(bytes) !== digest) throw Error("hash");
      return bytes;
    } catch {
      throw Error("ARTIFACT_INCOMPLETE");
    }
  }
  put(value: unknown) {
    return this.putBytes(Buffer.from(JSON.stringify(value)));
  }
  get<T>(digest: string): T {
    return JSON.parse(this.getBytes(digest).toString("utf8")) as T;
  }
  artifact(bytes: Buffer, mediaType = "application/json"): Artifact {
    const data = this.putBytes(bytes);
    const blocks: string[] = [];
    for (let offset = 0; offset < bytes.length; offset += 65536)
      blocks.push(this.putBytes(bytes.subarray(offset, offset + 65536)).hash);
    const index = this.put({ blocks, bytes: bytes.length });
    return {
      ref: ref("artifact", { ...data, indexHash: index.hash }),
      ...data,
      mediaType,
      indexHash: index.hash,
    };
  }
  /** New large-native representation: one immutable file plus checked page hashes.
   * Existing block-backed artifacts and their references retain their format.
   */
  artifactFile(
    file: { path: string; hash: string; bytes: number },
    mediaType = "application/octet-stream",
    limit = 2 * 1024 * 1024 * 1024,
  ): Artifact {
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 4 * 1024 * 1024 * 1024
    )
      throw Error("ARTIFACT_INCOMPLETE: invalid file capacity");
    const stat = lstatSync(file.path);
    if (
      !/^[a-f0-9]{64}$/.test(file.hash) ||
      !Number.isSafeInteger(file.bytes) ||
      file.bytes <= 0 ||
      file.bytes > limit ||
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.size !== file.bytes
    )
      throw Error("ARTIFACT_INCOMPLETE: unsafe file artifact");
    const temporary = join(
      this.directory,
      "blobs",
      `.incoming-${randomUUID()}`,
    );
    const target = join(this.directory, "blobs", file.hash);
    let source: number | undefined, destination: number | undefined;
    const pageHashes: string[] = [];
    try {
      source = openSync(file.path, "r");
      destination = openSync(temporary, "wx");
      const digest = createHash("sha256"),
        buffer = Buffer.allocUnsafe(filePageBytes);
      for (let offset = 0; offset < file.bytes; ) {
        const wanted = Math.min(filePageBytes, file.bytes - offset);
        let read = 0;
        while (read < wanted) {
          const n = readSync(
            source,
            buffer,
            read,
            wanted - read,
            offset + read,
          );
          if (!n) throw Error("ARTIFACT_INCOMPLETE: truncated file");
          read += n;
        }
        const block = buffer.subarray(0, read);
        digest.update(block);
        pageHashes.push(hash(block));
        for (let written = 0; written < read; )
          written += writeSync(destination, block, written, read - written);
        offset += read;
      }
      if (digest.digest("hex") !== file.hash)
        throw Error("ARTIFACT_INCOMPLETE: file checksum changed");
      const after = fstatSync(source);
      if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs)
        throw Error("ARTIFACT_INCOMPLETE: source file changed");
      fsyncSync(destination);
      closeSync(destination);
      destination = undefined;
      closeSync(source);
      source = undefined;
      try {
        copyFileSync(temporary, target, constants.COPYFILE_EXCL);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      const stored = fingerprintFile(target, limit);
      if (stored.hash !== file.hash || stored.bytes !== file.bytes)
        throw Error("ARTIFACT_INCOMPLETE: stored file differs");
      const fd = openSync(target, "r+");
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      const index: FilePageIndex = {
        storage: "file-pages/1",
        blockBytes: filePageBytes,
        pageHashes,
        bytes: file.bytes,
      };
      const indexHash = this.put(index).hash;
      const data = { hash: file.hash, bytes: file.bytes };
      return {
        ref: ref("artifact", { ...data, indexHash }),
        ...data,
        indexHash,
        mediaType,
      };
    } finally {
      if (source !== undefined) closeSync(source);
      if (destination !== undefined) closeSync(destination);
      if (existsSync(temporary)) unlinkSync(temporary);
    }
  }
  artifactPage(artifact: Artifact, page: number) {
    if (artifact.indexHash) {
      const index = this.get<{
        blocks?: string[];
        bytes: number;
        storage?: string;
      }>(artifact.indexHash);
      if (index.storage === "file-pages/1") {
        if (
          !isFilePageIndex(index, artifact.bytes) ||
          !Number.isSafeInteger(page) ||
          page < 0 ||
          !index.pageHashes[page] ||
          !/^[a-f0-9]{64}$/.test(artifact.hash)
        )
          throw Error("ARTIFACT_INCOMPLETE");
        const path = join(this.directory, "blobs", artifact.hash),
          stat = lstatSync(path);
        if (
          !stat.isFile() ||
          stat.isSymbolicLink() ||
          stat.size !== artifact.bytes
        )
          throw Error("ARTIFACT_INCOMPLETE");
        const offset = page * filePageBytes,
          bytes = Buffer.allocUnsafe(
            Math.min(filePageBytes, artifact.bytes - offset),
          );
        const fd = openSync(path, "r");
        try {
          for (let done = 0; done < bytes.length; ) {
            const n = readSync(
              fd,
              bytes,
              done,
              bytes.length - done,
              offset + done,
            );
            if (!n) throw Error("ARTIFACT_INCOMPLETE");
            done += n;
          }
        } finally {
          closeSync(fd);
        }
        if (hash(bytes) !== index.pageHashes[page])
          throw Error("ARTIFACT_INCOMPLETE");
        return bytes;
      }
      if (index.storage !== undefined)
        throw Error("ARTIFACT_INCOMPLETE: unknown index format");
      if (index.bytes !== artifact.bytes || !index.blocks?.[page])
        throw Error("ARTIFACT_INCOMPLETE");
      return this.getBytes(index.blocks[page]);
    }
    return this.getBytes(artifact.hash).subarray(
      page * 65536,
      (page + 1) * 65536,
    );
  }
  close() {
    if (!this.closed) {
      this.closed = true;
      closeSync(this.descriptor);
      unlinkSync(this.lock);
    }
  }
}
