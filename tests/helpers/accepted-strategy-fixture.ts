import { DatabaseSync, backup } from "node:sqlite";
import { mkdirSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
/** Read-only SQLite snapshot of genuine accepted source data, never game answers. */
export async function copyAcceptedStrategies(
  source: string,
  destination: string,
) {
  const directory = resolve(destination),
    target = join(directory, "strategies.sqlite");
  if (existsSync(target))
    throw Error("Strategy fixture destination must be fresh");
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(resolve(source), { readOnly: true });
  try {
    const accepted = (
      db.prepare("SELECT summary FROM packs").all() as { summary: string }[]
    )
      .map((r) => JSON.parse(r.summary))
      .filter(
        (s) => s.status === "accepted" && s.source.kind !== "synthetic-test",
      );
    if (!accepted.length)
      throw Error("No genuine accepted strategy sources in supplied database");
    await backup(db, target);
  } finally {
    db.close();
  }
}
