import { createHash } from "node:crypto";
import { openSync, closeSync, readSync, lstatSync, fstatSync } from "node:fs";

export const filePageBytes = 65536;
export type FilePageIndex = {
  storage: "file-pages/1";
  blockBytes: 65536;
  pageHashes: string[];
  bytes: number;
};

export function isFilePageIndex(
  value: unknown,
  bytes: number,
): value is FilePageIndex {
  const v = value as Partial<FilePageIndex> | null;
  return (
    !!v &&
    v.storage === "file-pages/1" &&
    v.blockBytes === filePageBytes &&
    v.bytes === bytes &&
    Number.isSafeInteger(bytes) &&
    bytes > 0 &&
    Array.isArray(v.pageHashes) &&
    v.pageHashes.length === Math.ceil(bytes / filePageBytes) &&
    v.pageHashes.every((h) => typeof h === "string" && /^[a-f0-9]{64}$/.test(h))
  );
}

/** Reads a bounded regular file incrementally, without holding the native tree in JS. */
export function fingerprintFile(path: string, maxBytes: number) {
  const before = lstatSync(path);
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.size <= 0 ||
    before.size > maxBytes
  )
    throw Error("ARTIFACT_INCOMPLETE: invalid file size/type");
  const fd = openSync(path, "r");
  try {
    const opened = fstatSync(fd);
    if (
      opened.ino !== before.ino ||
      opened.dev !== before.dev ||
      opened.size !== before.size
    )
      throw Error("ARTIFACT_INCOMPLETE: file changed before reading");
    const digest = createHash("sha256"),
      buffer = Buffer.allocUnsafe(filePageBytes);
    let bytes = 0,
      n: number;
    while ((n = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      bytes += n;
      if (bytes > maxBytes)
        throw Error("ARTIFACT_INCOMPLETE: file exceeds limit");
      digest.update(buffer.subarray(0, n));
    }
    const after = fstatSync(fd);
    if (
      bytes !== before.size ||
      after.size !== before.size ||
      after.mtimeMs !== before.mtimeMs
    )
      throw Error("ARTIFACT_INCOMPLETE: file changed while reading");
    return { path, hash: digest.digest("hex"), bytes };
  } finally {
    closeSync(fd);
  }
}
