import { readFileSync, readdirSync, lstatSync } from "node:fs";
import { join, resolve, relative, isAbsolute } from "node:path";
import { hash } from "../store.ts";
import {
  huReferenceId,
  huSngReferenceId,
  referenceScenarioNames,
  type ReferenceIdentity,
} from "../../src/modules/play/seating.ts";

export const referenceAdapter = resolve("engines/bot-hu-reference");
const releases = {
  "old-limp": {
    manifestSha256:
      "355489f1bc25e5a75dfae643ea5cf3f1d18e621e557e02e5e733a75942ed9c5c",
    blueprintSha256:
      "74d4ea3cc40e13b60ca842b8f6b12ed6f4b41e57cb5dccf99a805dfdb29f41ae",
    treeHash:
      "f0af5aee8a10b2bf80c6302bccba8cf60de402fad44fa32446acedd5b1c13aa6",
    sourceSha256:
      "2ee5511cefb6fd95023a569aaec25b8abc54095c3ecbf96238665dd6619f1e57",
  },
  "new-no-rake": {
    manifestSha256:
      "70a3cbd7880320da3a7cf2d3722efb0a45d99d0ef8669350213d4aaf03a5e711",
    blueprintSha256:
      "a3129aebb0e52bc40f113fe3dcc4ec5bc8a96da1cd136983cf04342a6161f18b",
    treeHash:
      "2f92dbb17243feb7120606d7f0f5c7b271cef8302d83a6ee5981b3ba853df6bd",
    sourceSha256:
      "64da6e054b9c4e29e2085e938b97749a52720691e0122711d2f28b2894112098",
  },
} as const;
const sngDigests = {
  "old-limp":
    "d61f7e907004e22ea63185611c017c75f384c172d0aeac883846d12e7437db93",
  "new-no-rake":
    "e3261603010a26546b28f4d5be1f0d42ffe873f65cb6fe09eb7b9f8b2b86525d",
} as const;
export const sngReferenceAdapter = resolve(
  "engines/bot-hu-sng/hu_cfr_effective",
);
export const referenceProvider = (identity: ReferenceIdentity) =>
  identity.manifestSha256 === sngDigests[identity.scenarioId]
    ? huSngReferenceId
    : huReferenceId;
export const referenceWorkerPath = (identity: ReferenceIdentity) =>
  join(
    referenceProvider(identity) === huSngReferenceId
      ? sngReferenceAdapter
      : referenceAdapter,
    "worker.py",
  );

export function validateReferenceIdentity(identity: ReferenceIdentity) {
  const fixed = {
    scenarioId: identity.scenarioId,
    ...releases[identity.scenarioId],
    ...(referenceProvider(identity) === huSngReferenceId
      ? { manifestSha256: sngDigests[identity.scenarioId] }
      : {}),
  };
  if (!releases[identity.scenarioId] || hash(identity) !== hash(fixed))
    throw Error("参考场景固定身份不符");
  return fixed;
}
export function verifyReferencePackage(identity: ReferenceIdentity) {
  const fixed = validateReferenceIdentity(identity);
  const directory = resolve(
    referenceProvider(identity) === huSngReferenceId
      ? (process.env.RIVERLINE_HU_SNG_REFERENCE_DIRECTORY ??
          ".data/reference-candidates/hu-effective-bot-v04-20261203")
      : (process.env.RIVERLINE_HU_REFERENCE_DIRECTORY ??
          ".data/reference-candidates/hu-experience-bot-20261202/packages-b1-final"),
    identity.scenarioId,
  );
  const data = readFileSync(join(directory, "manifest.json"));
  if (data.length > 65536 || hash(data) !== fixed.manifestSha256)
    throw Error("参考Bot包缺失或摘要不符");
  const m = JSON.parse(data.toString("utf8"));
  if (
    m.provider !== referenceProvider(identity) ||
    m.testOnly !== false ||
    m.sourceCommit !==
      (referenceProvider(identity) === huSngReferenceId
        ? "ec8ed0de50dd759b45ac35887b35167ce6f6a232"
        : "4f70442b31c416b618a4b37a223524f46be532b8") ||
    m.blueprint.id !== identity.scenarioId ||
    m.blueprint.sha256 !== fixed.blueprintSha256 ||
    m.blueprint.treeHash !== fixed.treeHash ||
    m.blueprint.sourceSha256 !== fixed.sourceSha256
  )
    throw Error("参考Bot来源或场景不符");
  const files: string[] = [];
  function walk(dir: string) {
    if (lstatSync(dir).isSymbolicLink()) throw Error("参考Bot包不接受符号链接");
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isSymbolicLink()) throw Error("参考Bot包不接受符号链接");
      const path = join(dir, e.name);
      if (e.isDirectory()) walk(path);
      else if (e.isFile())
        files.push(relative(directory, path).replaceAll("\\", "/"));
      else throw Error("参考Bot文件类型不符");
    }
  }
  walk(directory);
  if (
    files.sort().join() !==
    [...Object.keys(m.files), "manifest.json"].sort().join()
  )
    throw Error("参考Bot文件集合不符");
  for (const [name, expected] of Object.entries(m.files)) {
    const path = resolve(directory, name),
      delta = relative(directory, path);
    if (
      isAbsolute(delta) ||
      delta.startsWith("..") ||
      hash(readFileSync(path)) !== expected
    )
      throw Error("参考Bot文件损坏");
  }
  if (
    readFileSync(referenceWorkerPath(identity), "utf8").replaceAll(
      "\r\n",
      "\n",
    ) !==
    readFileSync(join(directory, "worker.py"), "utf8").replaceAll("\r\n", "\n")
  )
    throw Error("参考Bot适配器版本不符");
  return directory;
}

export function referenceIdentity(
  scenarioId: keyof typeof releases,
  provider: string = huReferenceId,
): ReferenceIdentity {
  const identity = {
    scenarioId,
    ...releases[scenarioId],
    ...(provider === huSngReferenceId
      ? { manifestSha256: sngDigests[scenarioId] }
      : {}),
  };
  verifyReferencePackage(identity);
  return identity;
}
export function referenceCatalog(provider: string = huReferenceId) {
  return (Object.keys(releases) as (keyof typeof releases)[]).map((id) => {
    let available = false;
    try {
      referenceIdentity(id, provider);
      available = true;
    } catch {
      /* Explicitly unavailable. */
    }
    return { id, name: referenceScenarioNames[id], available };
  });
}
