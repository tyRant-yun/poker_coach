import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { nativeJsonSchemas } from "../contracts/solver/schema-registry.ts";
import {
  realContract,
  realSchemas,
} from "../src/modules/analysis/real-domain.ts";
// Pinned source snapshots may use different whitespace. A semantic no-op must
// preserve their exact bytes; actual contract upgrades still require source ownership.
function writeSchema(path: URL, value: unknown) {
  if (
    existsSync(path) &&
    isDeepStrictEqual(JSON.parse(readFileSync(path, "utf8")), value)
  )
    return;
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}
for (const [name, schema] of Object.entries(nativeJsonSchemas)) {
  writeSchema(
    new URL(`../contracts/solver/${name}.schema.json`, import.meta.url),
    z.toJSONSchema(schema),
  );
}
writeSchema(
  new URL("../contracts/solver/business.schema.json", import.meta.url),
  {
    contractVersion: realContract,
    tools: Object.fromEntries(
      Object.entries(realSchemas).map(([name, schema]) => [
        name,
        z.toJSONSchema(schema),
      ]),
    ),
  },
);
