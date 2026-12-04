import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { z } from "zod";
import { nativeJsonSchemas } from "../../contracts/solver/schema-registry.ts";
import {
  realContract,
  realSchemas,
} from "../../src/modules/analysis/real-domain.ts";
import { engineCommandSchema } from "../../contracts/solver/engine.ts";

test("versioned JSON schemas match TS and the golden Rust command", () => {
  assert.deepEqual(
    {
      contractVersion: realContract,
      tools: Object.fromEntries(
        Object.entries(realSchemas).map(([name, schema]) => [
          name,
          z.toJSONSchema(schema),
        ]),
      ),
    },
    JSON.parse(readFileSync("contracts/solver/business.schema.json", "utf8")),
  );
  assert.deepEqual(
    new Set(
      readdirSync("contracts/solver").filter((name) =>
        name.endsWith(".schema.json"),
      ),
    ),
    new Set([
      "business.schema.json",
      ...Object.keys(nativeJsonSchemas).map((name) => `${name}.schema.json`),
    ]),
    "new checked-in contracts must be generated and checked, including wide profiles",
  );
  for (const [name, schema] of Object.entries(nativeJsonSchemas)) {
    assert.deepEqual(
      z.toJSONSchema(schema),
      JSON.parse(readFileSync(`contracts/solver/${name}.schema.json`, "utf8")),
    );
  }
  const golden: unknown = JSON.parse(
    readFileSync("contracts/solver/examples/solve.json", "utf8"),
  );
  assert.ok(engineCommandSchema.safeParse(golden).success);
  assert.equal(
    engineCommandSchema.safeParse({ ...(golden as object), extra: true })
      .success,
    false,
  );
});
