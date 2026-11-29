import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { AnalysisService } from "../runtime/service.ts";
import { DiskStore, hash } from "../runtime/store.ts";
const directory = resolve(
  process.argv[2] ?? ".artifacts/hu-h05-full-native-20261127",
);
mkdirSync(directory, { recursive: true });
const inputPath = resolve(
  "../riverline-solver/.artifacts/conditioned-100bb-training-budget.input.json",
);
const inputBytes = readFileSync(inputPath),
  input = JSON.parse(inputBytes.toString());
const service = new AnalysisService(
  new DiskStore(join(directory, "workspace"), "local"),
);
const call = async (name: string, extra: Record<string, unknown> = {}) => {
  const reply = await service.executeAsync(name, {
    workspaceId: "local",
    expectedRevision: service.state.revision,
    requestId: crypto.randomUUID(),
    ...extra,
  });
  if (!reply.ok) throw Error(JSON.stringify(reply));
  return reply.data as any;
};
const started = performance.now();
try {
  const c = await call("real_case_create", {
    name: "H05 actual accepted-source 100BB open-call full ranges",
    board: input.board,
    pot: input.pot,
    stack: input.stack,
    betPercent: "50",
    ranges: input.ranges.map((r: Record<string, number>) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v * 10000])),
    ),
    turn: {
      kind: "hu-flop/6",
      flopBets: input.flopBets,
      turnBets: input.turnBets,
      riverBets: input.riverBets,
    },
  });
  const spec = await call("real_spec_create", {
    caseId: c.ref.id,
    maxSeconds: 600,
    maxIterations: 100000,
  });
  const preflight = await call("real_preflight", { specId: spec.ref.id });
  if (!preflight.supported) throw Error(JSON.stringify(preflight));
  const job = await call("real_analysis_start", { specId: spec.ref.id });
  console.log(JSON.stringify({ started: true, jobId: job.ref.id, preflight }));
  let current = job,
    lastIterations = -1;
  while (
    !["completed", "cancelled", "failed", "interrupted"].includes(
      current.status,
    )
  ) {
    await wait(1000);
    current = await call("real_analysis_get", { jobId: job.ref.id });
    if (current.iterations !== lastIterations) {
      lastIterations = current.iterations;
      console.log(
        JSON.stringify({
          status: current.status,
          iterations: current.iterations,
          exploitabilityBb: current.exploitabilityBb,
          elapsedMs: Math.round(performance.now() - started),
        }),
      );
    }
    if (performance.now() - started > 850000) {
      await call("real_analysis_cancel", { jobId: job.ref.id });
      throw Error("acceptance parent deadline");
    }
  }
  if (current.status !== "completed")
    throw Error(current.error ?? current.status);
  const solution = await call("real_solution_load", {
    solutionId: current.result.id,
  });
  const artifact = service.state.artifacts[solution.native.id];
  const pages: any[] = [];
  const page = await call("real_turn_solution_query", {
    solutionId: solution.ref.id,
    path: [],
    offset: 1175,
    limit: 1,
  });
  pages.push({
    path: page.node.path,
    board: page.node.board,
    kind: page.node.kind,
    total: page.total,
    rows: page.items.length,
    denominator: page.aggregate.denominator,
  });
  const receipt = {
    source: { inputPath, sha256: hash(inputBytes) },
    case: c.ref,
    spec: spec.ref,
    job: current,
    solution,
    native: artifact,
    pages,
    elapsedMs: Math.round(performance.now() - started),
    preflight,
  };
  writeFileSync(
    join(directory, "receipt.json"),
    JSON.stringify(receipt, null, 2) + "\n",
  );
  console.log(
    JSON.stringify({
      passed: solution.quality === "target-met",
      quality: solution.quality,
      handCounts: solution.handCounts,
      nativeBytes: artifact.bytes,
      elapsedMs: receipt.elapsedMs,
    }),
  );
} catch (error) {
  writeFileSync(
    join(directory, "failure.json"),
    JSON.stringify(
      { error: String(error), elapsedMs: performance.now() - started },
      null,
      2,
    ),
  );
  throw error;
} finally {
  service.close();
}
