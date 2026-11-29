import { readFileSync, readdirSync, lstatSync } from "node:fs";
import { join, resolve } from "node:path";
import { hash } from "../store.ts";

export const sixmaxId = "sixmax-reference/0.2" as const;
export const sixmaxAdapterDir = resolve("engines/bot-sixmax");
export const sixmaxPackageDir = join(sixmaxAdapterDir, "package");

export function verifySixmaxPackage(
  directory = sixmaxPackageDir,
  adapterDirectory = sixmaxAdapterDir,
) {
  const entries = readdirSync(adapterDirectory, { withFileTypes: true });
  if (
    lstatSync(adapterDirectory).isSymbolicLink() ||
    entries.some((e) => e.isSymbolicLink()) ||
    entries
      .map((e) => e.name)
      .sort()
      .join() !== "client.py,integrity.py,package,source.json,worker.py"
  )
    throw Error("六人Bot适配目录含未固定文件或缓存");
  const sourceBytes = readFileSync(join(adapterDirectory, "source.json"));
  const source = JSON.parse(sourceBytes.toString("utf8")) as {
    id: string;
    version: string;
    contract: string;
    strategyStatus: string;
    strengthVerified: boolean;
    files: Record<string, string>;
    adapterFiles: Record<string, string>;
  };
  if (
    source.id !== sixmaxId ||
    source.version !== "0.2.0" ||
    source.contract !== "riverline-bot/2" ||
    source.strengthVerified !== false ||
    source.strategyStatus !== "experimental-hand-authored" ||
    Object.keys(source.files).length !== 12
  )
    throw Error("六人Bot来源清单不符");
  if (
    hash(readFileSync(join(directory, "manifest.json"))) !== hash(sourceBytes)
  )
    throw Error("六人Bot发行清单不符");
  const actual: string[] = [];
  function walk(dir: string, prefix = "") {
    if (lstatSync(dir).isSymbolicLink()) throw Error("六人Bot不接受符号链接");
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw Error("六人Bot不接受符号链接");
      const name = prefix + entry.name;
      if (entry.isDirectory()) walk(join(dir, entry.name), name + "/");
      else if (entry.isFile()) actual.push(name);
      else throw Error("六人Bot发行文件类型不符");
    }
  }
  walk(directory);
  if (
    JSON.stringify(actual.sort()) !==
    JSON.stringify([...Object.keys(source.files), "manifest.json"].sort())
  )
    throw Error("六人Bot发行文件集合不符");
  for (const [name, expected] of Object.entries(source.files)) {
    if (
      !/^sixmax_bot\/(?:[a-z0-9_]+\.py|data\/[a-z0-9-]+\.json)$/.test(name) ||
      hash(readFileSync(join(directory, name))) !== expected
    )
      throw Error("六人Bot发行字节不符");
  }
  if (
    Object.keys(source.adapterFiles).sort().join() !==
    "client.py,integrity.py,worker.py"
  )
    throw Error("六人Bot适配器集合不符");
  for (const [name, expected] of Object.entries(source.adapterFiles))
    if (hash(readFileSync(join(adapterDirectory, name))) !== expected)
      throw Error("六人Bot适配器字节不符");
  return source;
}
