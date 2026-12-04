import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { join, resolve, relative, isAbsolute } from "node:path";

/** Copy a closed fixture's persistent data; never open the supplied original for writing. */
export function copyWorkspaceFixture(
  sourcePath: string,
  destinationPath: string,
) {
  const source = resolve(sourcePath),
    destination = resolve(destinationPath),
    delta = relative(source, destination);
  if (
    !delta ||
    (!isAbsolute(delta) &&
      delta !== ".." &&
      !delta.startsWith("../") &&
      !delta.startsWith("..\\"))
  )
    throw Error("Fixture destination must not be inside its source");
  if (existsSync(destination) && readdirSync(destination).length)
    throw Error("Fixture destination must be empty");
  const lock = join(source, "writer.lock");
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, "utf8"));
    if (Number.isInteger(pid) && pid > 0) {
      let live = true;
      try {
        process.kill(pid, 0);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ESRCH") live = false;
        else throw e;
      }
      if (live)
        throw Error(
          "Fixture has a live writer; do not copy an inconsistent workspace",
        );
    }
  }
  if (
    !existsSync(join(source, "journal.jsonl")) &&
    !existsSync(join(source, "journal-checkpoint.json"))
  )
    throw Error("Fixture is missing its persisted journal/checkpoint");
  mkdirSync(destination, { recursive: true });
  const owned = (name: string) =>
    name === "blobs" ||
    name === "journal.jsonl" ||
    name === "journal-checkpoint.json" ||
    /^journal-archive-.*\.jsonl$/.test(name) ||
    /^(hands|strategies)\.sqlite(?:-wal|-shm)?$/.test(name);
  for (const name of readdirSync(source).filter(owned))
    cpSync(join(source, name), join(destination, name), {
      recursive: true,
      errorOnExist: true,
      force: false,
      filter: (path) => {
        if (lstatSync(path).isSymbolicLink())
          throw Error("Fixture copies do not follow symbolic links");
        return true;
      },
    });
}
