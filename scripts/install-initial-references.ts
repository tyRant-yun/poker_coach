import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { AnalysisService } from "../runtime/service.ts";
import { DiskStore } from "../runtime/store.ts";
const directory = resolve(process.argv[2] ?? ".data/riverline-s1/local");
const packs = resolve(
  process.env.RIVERLINE_REFERENCE_DIRECTORY ??
    "../.baseline-recovery/external/gtopen-hu-initial",
);
const audit = JSON.parse(
  readFileSync(
    "docs/solver/validation/hu-preflop-initial-2026-11-27.json",
    "utf8",
  ),
);
const service = new AnalysisService(new DiskStore(directory, "local"));
const result: any[] = [];
try {
  for (const depth of [100, 50, 30, 20]) {
    const pack = JSON.parse(
      readFileSync(join(packs, `hu-${depth}bb-final-2000.pack.json`), "utf8"),
    );
    const r = await service.executeAsync("game_strategy_import", {
      workspaceId: "local",
      requestId: crypto.randomUUID(),
      expectedRevision: service.state.revision,
      pack,
    });
    if (!r.ok) throw Error(JSON.stringify(r));
    const summary = r.data as any;
    if (
      summary.hash !==
      audit.runs.find((r: any) => r.stackBb === depth).canonicalPackHash
    )
      throw Error("audited pack hash differs");
    if (summary.status !== "accepted") {
      const accepted = await service.executeAsync("game_strategy_accept", {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: service.state.revision,
        hash: summary.hash,
        evidence: `2026-11-27 H04 initial model gate passed; fixed raw/exporter/model custody, independent physical-combo/equity/EV audit and repeat verified. ${depth}BB only, no rake/ante; Leafnet approximation, rare branches unknown. Evidence: docs/solver/validation/hu-preflop-initial-2026-11-27.json; not complete poker GTO or Bot-strength certification.`,
      });
      if (!accepted.ok) throw Error(JSON.stringify(accepted));
    }
    result.push({ depth, hash: summary.hash, status: "accepted" });
  }
  mkdirSync(".artifacts/hu-h05", { recursive: true });
  writeFileSync(
    ".artifacts/hu-h05/default-library.json",
    JSON.stringify({ directory, results: result }, null, 2) + "\n",
  );
  console.log(
    JSON.stringify({
      installed: result.length,
      directory,
      depths: result.map((r) => r.depth),
    }),
  );
} finally {
  service.close();
}
