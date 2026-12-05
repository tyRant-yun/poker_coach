import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { botV3JsonSchemas, policyCoverageSchema } from "../contracts/bot-v3.ts";

const write = process.argv.includes("--write");
if (write)
  mkdirSync(new URL("../contracts/bot-v3/", import.meta.url), {
    recursive: true,
  });
for (const [name, schema] of Object.entries({
  ...botV3JsonSchemas,
  coverage: policyCoverageSchema,
})) {
  const path = new URL(
    `../contracts/bot-v3/${name}.schema.json`,
    import.meta.url,
  );
  const value = {
    ...z.toJSONSchema(schema),
    $comment:
      "Structural schema only. Apply bot-v3 semantic gates and request binding before accepting an action; see README.md.",
  };
  if (write) writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
  else if (!isDeepStrictEqual(JSON.parse(readFileSync(path, "utf8")), value))
    throw Error(`stale bot/3 schema: ${name}`);
}
console.log(
  `bot/3: five structural schemas ${write ? "generated" : "verified"}; semantic tests required separately`,
);
