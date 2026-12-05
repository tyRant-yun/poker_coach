import { deflateSync, inflateSync } from "node:zlib";
import { z } from "zod";
import { hash } from "../store.ts";
import {
  practicalSessionSchema,
  type PracticalSession,
} from "./practical-runtime.ts";

const envelope = z
  .object({
    schema: z.literal("practical-session-deflate/1"),
    rawBytes: z
      .number()
      .int()
      .positive()
      .max(16 * 1024 * 1024),
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    data: z
      .string()
      .max(1048576)
      .regex(
        /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/,
      ),
  })
  .strict();

/** Lossless transport of private evidence; no rounding, range pruning or strategy change. */
export function packPracticalSession(session: PracticalSession) {
  const raw = Buffer.from(JSON.stringify(session));
  return envelope.parse({
    schema: "practical-session-deflate/1",
    rawBytes: raw.length,
    digest: hash(session),
    data: deflateSync(raw).toString("base64"),
  });
}
export function unpackPracticalSession(
  value: unknown,
  budget = 16 * 1024 * 1024,
): PracticalSession {
  const e = envelope.parse(value);
  if (e.rawBytes > budget) throw Error("近似策略备份展开超过容量限制");
  const raw = inflateSync(Buffer.from(e.data, "base64"), {
    maxOutputLength: Math.min(budget, 16 * 1024 * 1024),
  });
  if (raw.length !== e.rawBytes) throw Error("近似策略备份长度不一致");
  const parsed = practicalSessionSchema.parse(JSON.parse(raw.toString("utf8")));
  if (hash(parsed) !== e.digest) throw Error("近似策略备份内容校验失败");
  return parsed;
}

/** Verify the transport checksum first; bound total expansion before hand validation. */
export function unpackPracticalBackup(value: unknown) {
  const outer = z
    .object({
      payload: z
        .object({ hands: z.array(z.unknown()).max(1000) })
        .passthrough(),
      checksum: z.string(),
    })
    .passthrough()
    .parse(value);
  if (hash(outer.payload) !== outer.checksum) throw Error("练习备份校验失败");
  let remaining = 32 * 1024 * 1024;
  return {
    ...outer,
    payload: {
      ...outer.payload,
      hands: outer.payload.hands.map((h) => {
        if (!h || typeof h !== "object" || !("practicalSession" in h)) return h;
        const session = h.practicalSession;
        if (
          !session ||
          typeof session !== "object" ||
          !("schema" in session) ||
          session.schema !== "practical-session-deflate/1"
        )
          return h;
        const e = envelope.parse(session),
          decoded = unpackPracticalSession(session, remaining);
        remaining -= e.rawBytes;
        return { ...h, practicalSession: decoded };
      }),
    },
  };
}
