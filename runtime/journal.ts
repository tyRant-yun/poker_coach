import { openSync, readSync, closeSync } from "node:fs";

// Decode one complete UTF-8 record at a time; the journal as a whole can exceed
// V8's string limit. Keep byte offsets so recovery never rebuilds the valid log.
export function* journalRecords(
  path: string,
  chunkBytes = 65536,
  startOffset = 0,
) {
  const descriptor = openSync(path, "r");
  const buffer = Buffer.alloc(chunkBytes);
  let parts: Buffer[] = [],
    length = 0,
    position = startOffset;
  try {
    while (true) {
      const bytes = readSync(descriptor, buffer, 0, buffer.length, position);
      if (!bytes) break;
      let start = 0;
      for (let i = 0; i < bytes; i++) {
        if (buffer[i] !== 10) continue;
        const tail = buffer.subarray(start, i);
        const record = Buffer.concat([...parts, tail], length + tail.length);
        yield {
          line: record.toString("utf8"),
          end: position + i + 1,
          terminated: true,
        };
        parts = [];
        length = 0;
        start = i + 1;
      }
      if (start < bytes) {
        const tail = Buffer.from(buffer.subarray(start, bytes));
        parts.push(tail);
        length += tail.length;
      }
      position += bytes;
    }
    if (length)
      yield {
        line: Buffer.concat(parts, length).toString("utf8"),
        end: position,
        terminated: false,
      };
  } finally {
    closeSync(descriptor);
  }
}
