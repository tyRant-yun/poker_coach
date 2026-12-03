import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { applyStateDelta } from "./state-delta.ts";
import { journalRecords } from "./journal.ts";

export const journalRolloverBytes = 8 * 1024 * 1024;
// A byte bound alone allows thousands of tiny deltas, each requiring a full state
// checksum on replay. Bound that work independently of record sizes.
export const journalRolloverRecords = 128;
export const journalCheckpointName = "journal-checkpoint.json";
export type JournalArchive = { file: string; bytes: number; sha256: string };
type State = { revision: number; workspaceId: string; contractVersion: string };
type Checkpoint = {
  format: "riverline-journal-checkpoint/1";
  state: State;
  stateChecksum: string;
  archives: JournalArchive[];
  activePrefix: { bytes: number; sha256: string };
  checksum: string;
};
type Hash = (value: unknown) => string;
const error = () =>
  Error("已提交日志损坏：检查点或封存日志校验失败，原件保留；请恢复备份");
const keys = (value: object) => Object.keys(value).sort().join(",");

/** Read bounded chunks; archive validation never decodes or replays old state JSON. */
export function journalFileDigest(path: string, bytes?: number) {
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    (bytes !== undefined && stat.size < bytes)
  )
    throw error();
  const wanted = bytes ?? stat.size,
    descriptor = openSync(path, "r"),
    digest = createHash("sha256"),
    buffer = Buffer.allocUnsafe(65536);
  try {
    let position = 0;
    while (position < wanted) {
      const n = readSync(
        descriptor,
        buffer,
        0,
        Math.min(buffer.length, wanted - position),
        position,
      );
      if (!n) throw error();
      digest.update(buffer.subarray(0, n));
      position += n;
    }
    const after = lstatSync(path);
    if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs)
      throw error();
    return { bytes: wanted, sha256: digest.digest("hex") };
  } finally {
    closeSync(descriptor);
  }
}

export function loadJournalCheckpoint(
  directory: string,
  workspaceId: string,
  contractVersion: string,
  hash: Hash,
): { state: State; archives: JournalArchive[]; offset: number } | undefined {
  const path = join(directory, journalCheckpointName);
  if (!existsSync(path)) {
    // Never silently start an empty workspace if a published checkpoint name is
    // lost after truncation. Pre-publication orphan archives with an intact active
    // journal still use the old full validation/recovery path.
    if (
      readdirSync(directory).some((name) => /^journal-archive-/.test(name)) &&
      (!existsSync(join(directory, "journal.jsonl")) ||
        lstatSync(join(directory, "journal.jsonl")).size === 0)
    )
      throw error();
    return undefined;
  }
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    // Validate the full JSON domain, including dangerous keys, before using metadata.
    const cp = applyStateDelta({}, [
      { op: "set", path: [], value: raw },
    ]) as Checkpoint;
    if (
      keys(cp) !==
        "activePrefix,archives,checksum,format,state,stateChecksum" ||
      cp.format !== "riverline-journal-checkpoint/1"
    )
      throw error();
    const { checksum, ...payload } = cp;
    if (
      checksum !== hash(payload) ||
      cp.stateChecksum !== hash(cp.state) ||
      cp.state.workspaceId !== workspaceId ||
      cp.state.contractVersion !== contractVersion ||
      !Number.isSafeInteger(cp.state.revision) ||
      cp.state.revision < 1 ||
      !Array.isArray(cp.archives) ||
      !cp.archives.length ||
      keys(cp.activePrefix) !== "bytes,sha256"
    )
      throw error();
    const seen = new Set<string>();
    for (const archive of cp.archives) {
      if (
        keys(archive) !== "bytes,file,sha256" ||
        typeof archive.file !== "string" ||
        !/^journal-archive-[0-9]+-[0-9a-f-]+\.jsonl$/.test(archive.file) ||
        seen.has(archive.file) ||
        !Number.isSafeInteger(archive.bytes) ||
        archive.bytes <= 0 ||
        !/^[0-9a-f]{64}$/.test(archive.sha256)
      )
        throw error();
      seen.add(archive.file);
      const actual = journalFileDigest(join(directory, archive.file));
      if (actual.bytes !== archive.bytes || actual.sha256 !== archive.sha256)
        throw error();
    }
    const last = cp.archives[cp.archives.length - 1];
    if (
      cp.activePrefix.bytes !== last.bytes ||
      cp.activePrefix.sha256 !== last.sha256
    )
      throw error();
    const journal = join(directory, "journal.jsonl");
    if (!existsSync(journal)) throw error();
    let offset = 0;
    // A crash after publication may leave exactly the old archived prefix, possibly
    // followed by later commits. Revisions alone never authorize skipping bytes.
    for (const entry of journalRecords(journal)) {
      if (!entry.line) continue;
      let revision: unknown;
      try {
        const record = JSON.parse(entry.line);
        revision =
          record.version === 2 ? record.revision : record.state?.revision;
      } catch {
        break;
      }
      if (typeof revision === "number" && revision <= cp.state.revision) {
        const prefix = journalFileDigest(journal, cp.activePrefix.bytes);
        if (prefix.sha256 !== cp.activePrefix.sha256) throw error();
        offset = prefix.bytes;
      }
      break;
    }
    return { state: cp.state, archives: cp.archives, offset };
  } catch {
    throw error();
  }
}

/** Publication order is archive fsync -> checkpoint fsync/rename -> active truncate
 * fsync. Never truncate when archive/checkpoint creation fails. Orphan files from a
 * pre-publication crash are retained; the previous checkpoint remains authoritative.
 */
export function checkpointJournal(
  directory: string,
  state: State,
  archives: JournalArchive[],
  hash: Hash,
): JournalArchive[] {
  const journal = join(directory, "journal.jsonl"),
    original = journalFileDigest(journal);
  if (!original.bytes) return archives;
  const file = `journal-archive-${state.revision}-${randomUUID()}.jsonl`,
    archivePath = join(directory, file);
  copyFileSync(journal, archivePath, constants.COPYFILE_EXCL);
  const archiveFd = openSync(archivePath, "r+");
  try {
    fsyncSync(archiveFd);
  } finally {
    closeSync(archiveFd);
  }
  const copied = journalFileDigest(archivePath);
  if (copied.bytes !== original.bytes || copied.sha256 !== original.sha256)
    throw error();
  const next = [...archives, { file, ...copied }];
  const payload = {
    format: "riverline-journal-checkpoint/1",
    state,
    stateChecksum: hash(state),
    archives: next,
    activePrefix: copied,
  };
  const bytes = Buffer.from(
    JSON.stringify({ ...payload, checksum: hash(payload) }) + "\n",
  );
  const temporary = join(directory, `journal-checkpoint-${randomUUID()}.tmp`),
    descriptor = openSync(temporary, "wx");
  try {
    for (let position = 0; position < bytes.length; )
      position += writeSync(
        descriptor,
        bytes,
        position,
        bytes.length - position,
      );
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
  renameSync(temporary, join(directory, journalCheckpointName));
  const fd = openSync(journal, "r+");
  try {
    ftruncateSync(fd, 0);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return next;
}
