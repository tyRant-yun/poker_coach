import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { AnalysisService } from "../runtime/service.ts";
import { DiskStore, hash } from "../runtime/store.ts";
import { Rules } from "../runtime/game/rules.ts";
import type { GameAction } from "../src/modules/play/domain.ts";
import type { ReviewReport } from "../src/modules/play/review.ts";

const directory = resolve(
  process.argv[2] ?? ".artifacts/hu-h05-full-native-fixed-20261127",
);
const potName = process.argv[3];
const depth = Number(process.argv[4] ?? "100");
assert([100, 50, 30, 20].includes(depth), "choose an actual HU depth");
const document = JSON.parse(
  readFileSync(
    join(directory, potName ? "receipts.json" : "receipt.json"),
    "utf8",
  ),
);
const receipt = potName
  ? document.runs.find(
      (run: { name: string; depth?: number }) =>
        run.name === potName && (run.depth ?? 100) === depth,
    )
  : document;
assert(receipt?.solution, "completed fixed receipt is required");
let service = new AnalysisService(
  new DiskStore(join(directory, "workspace"), "local"),
);
const call = async <T = any>(
  name: string,
  extra: Record<string, unknown> = {},
): Promise<T> => {
  const reply = await service.executeAsync(name, {
    workspaceId: "local",
    requestId: crypto.randomUUID(),
    expectedRevision: service.state.revision,
    ...extra,
  });
  assert.equal(reply.ok, true, JSON.stringify(reply));
  return (reply as { data: T }).data;
};
const rules = new Rules();
const measurements: unknown[] = [];
const awaitReport = async (handId: string) => {
  let report = await call<ReviewReport>("game_review_report", { handId });
  const start = performance.now();
  while (
    ["queued", "running"].includes(report.status) &&
    performance.now() - start < 120000
  ) {
    await wait(200);
    report = await call("game_review_report", { handId });
  }
  assert.equal(report.status, "completed", JSON.stringify(report));
  return report;
};
try {
  const solutionId = receipt.solution.ref.id;
  const path = [
    { kind: "action", index: 0 },
    { kind: "action", index: 0 },
    { kind: "deal", card: "3s" },
    { kind: "action", index: 0 },
    { kind: "action", index: 0 },
    { kind: "deal", card: "4s" },
  ];
  let combo: string | undefined;
  for (let offset = 0; offset < 1176 && !combo; offset += 100) {
    const page = await call("real_turn_solution_query", {
      solutionId,
      path,
      player: 0,
      offset,
      limit: 100,
    });
    combo = page.items.find(
      (r: any) => r.availability === "available" && r.allocation,
    )?.combo;
  }
  assert(combo, "positive Hero continuation to river is required");
  const cards = [..."23456789TJQKA"].flatMap((r) =>
    [..."cdhs"].map((s) => r + s),
  );
  const board = ["2c", "7d", "Jh", "3s", "4s"];
  const heroCards = [combo.slice(0, 2), combo.slice(2)];
  const spare = cards.filter(
    (c) => !board.includes(c) && !heroCards.includes(c),
  );
  const prefix = [
    ...heroCards,
    spare[0],
    spare[1],
    spare[2],
    ...board.slice(0, 3),
    spare[3],
    board[3],
    spare[4],
    board[4],
  ];
  const deck = [...prefix, ...cards.filter((c) => !prefix.includes(c))];
  const preflop: GameAction[] = potName
    ? receipt.source.path.map(
        (a: {
          position: string;
          kind: GameAction["kind"];
          amount?: number;
        }) => ({
          actor: a.position === "BB" ? 0 : 1,
          kind: a.kind,
          ...(a.kind === "raise" ? { amount: a.amount } : {}),
        }),
      )
    : [
        { actor: 1, kind: "raise", amount: 250 },
        { actor: 0, kind: "call" },
      ];
  const actions: GameAction[] = [
    ...preflop,
    ...[1, 2, 3].flatMap(() => [
      { actor: 0, kind: "check" as const },
      { actor: 1, kind: "check" as const },
    ]),
  ];
  const state = await rules.replay({
    players: 2,
    deck,
    actions,
    stacks: [depth * 100, depth * 100],
  });
  assert(state.complete);
  assert.deepEqual(state.board, board);
  assert.deepEqual(state.holes[0], heroCards);
  const pack = JSON.parse(
    readFileSync(
      join(
        resolve(
          process.env.RIVERLINE_REFERENCE_DIRECTORY ??
            "../.baseline-recovery/external/gtopen-hu-initial",
        ),
        `hu-${depth}bb-final-2000.pack.json`,
      ),
      "utf8",
    ),
  );
  const source = await call("game_strategy_import", { pack });
  await call("game_strategy_accept", {
    hash: source.hash,
    evidence:
      "H05 local acceptance: exact H04 audited initial-model export, conditional full-range flow only; not full poker GTO certification.",
  });
  const existingHands = await call("game_list");
  const hand = {
    id: crypto.randomUUID(),
    number: Math.max(0, ...existingHands.map((h: any) => h.number)) + 1,
    revision: 0,
    players: 2,
    hero: 0,
    stackBb: depth,
    deck,
    actions,
    marks: [preflop.length, preflop.length + 2, preflop.length + 4],
    state,
    created: new Date().toISOString(),
  };
  const payload = { version: "riverline-hands/1", hands: [hand], studies: [] };
  await call("game_import", {
    backup: { payload, checksum: hash(payload), privateReplayData: true },
  });
  const jobsBefore = Object.keys(service.state.real!.jobs).length;
  const report = await awaitReport(hand.id);
  assert.equal(report.referenceHash, source.hash);
  const post = report.nodes.filter((n) => n.street >= 1);
  assert.equal(post.length, 3);
  for (const node of post) {
    assert.equal(node.status, "completed", node.reason);
    assert.equal(node.solutionId, solutionId);
    assert.deepEqual(node.rangeCounts, [1176, 1176]);
    assert(
      node.rangeClasses?.flat().every((label) => typeof label === "string"),
    );
    assert.equal(node.rangeLineage?.packHash, source.hash);
    if (potName)
      assert.equal(node.rangeLineage?.rangeHash, receipt.source.rangeHash);
    assert(Number.isFinite(node.gapBb));
    const before = await call("game_review", {
      handId: hand.id,
      decision: node.sequence,
    });
    const opened = await call("game_review_open", {
      handId: hand.id,
      decision: node.sequence,
    });
    assert.equal(opened.solutionId, solutionId);
    const view = await call("real_browse_get", { solutionId });
    assert.deepEqual(view.turnPath, node.turnPath);
    assert.equal(view.labels.length, node.turnPath?.length);
    if (node.street >= 2) assert(view.labels.includes("转牌 3s"));
    if (node.street === 3) assert(view.labels.includes("河牌 4s"));
    assert.equal(view.hero, before.heroCards.join(""));
    const returned = await call("game_review", {
      handId: hand.id,
      decision: node.sequence,
    });
    assert.equal(hash(returned), hash(before));
    measurements.push({
      street: node.street,
      sequence: node.sequence,
      solutionId: node.solutionId,
      turnPath: node.turnPath,
      gapBb: node.gapBb,
      rangeHash: node.rangeLineage?.rangeHash,
    });
  }
  assert.equal(
    Object.keys(service.state.real!.jobs).length,
    jobsBefore,
    "all streets must share the already validated exact fixed input",
  );
  if (potName) {
    // Editing a hypothesis must not relink the immutable original report to
    // the latest case version or prevent its original solution reopening.
    const originalCase = receipt.case;
    const revised = await call("real_case_revise", {
      caseId: originalCase.id,
      board: ["2c", "7d", "Th"],
    });
    assert(revised.ref.version > originalCase.version);
    const reopened = await call("game_review_open", {
      handId: hand.id,
      decision: post[2].sequence,
    });
    assert.deepEqual(reopened.caseRef, originalCase);
    const study = await call("game_study_get", { studyId: reopened.sourceId });
    assert.deepEqual(study.caseRef, originalCase);
    assert.equal(reopened.solutionId, solutionId);
    service.close();
    service = new AnalysisService(
      new DiskStore(join(directory, "workspace"), "local"),
    );
    const recovered = await call<ReviewReport>("game_review_report", {
      handId: hand.id,
      reportId: report.reportId,
    });
    assert.deepEqual(recovered.nodes, report.nodes);
    writeFileSync(
      join(
        directory,
        `auto-review-${potName}${depth === 100 ? "" : `-${depth}`}-acceptance.json`,
      ),
      JSON.stringify(
        {
          depth,
          potName,
          handId: hand.id,
          sourceHash: source.hash,
          reportId: report.reportId,
          jobs: jobsBefore,
          sameSolution: true,
          counts: [1176, 1176],
          originalDecisionRestored: true,
          restart: true,
          immutableCaseLink: true,
          measurements,
        },
        null,
        2,
      ) + "\n",
    );
    console.log(
      JSON.stringify({
        passed: true,
        potName,
        streets: post.length,
        sameSolution: true,
        restart: true,
      }),
    );
  } else {
    const replacement = structuredClone(pack);
    replacement.version += "-custody-repack";
    replacement.name += " · acceptance custody repack";
    const updatedSource = await call("game_strategy_import", {
      pack: replacement,
    });
    await call("game_strategy_accept", {
      hash: updatedSource.hash,
      evidence:
        "H05 test-only repack of the exact same audited source bytes and model, used to verify immutable source upgrades; no new strategy truth.",
    });
    assert.equal(
      (await call<ReviewReport>("game_review_report", { handId: hand.id }))
        .referenceHash,
      source.hash,
    );
    await call("game_review_retry", {
      handId: hand.id,
      useLatestReference: true,
    });
    const updated = await awaitReport(hand.id);
    assert.notEqual(updated.reportId, report.reportId);
    assert.equal(updated.referenceHash, updatedSource.hash);
    const archived = await call<ReviewReport>("game_review_report", {
      handId: hand.id,
      reportId: report.reportId,
    });
    assert.equal(archived.referenceHash, source.hash);
    assert.deepEqual(archived.nodes, report.nodes);
    await call("game_review_open", {
      handId: hand.id,
      reportId: report.reportId,
      decision: 6,
    });
    service.close();
    service = new AnalysisService(
      new DiskStore(join(directory, "workspace"), "local"),
    );
    const recovered = await call<ReviewReport>("game_review_report", {
      handId: hand.id,
      reportId: report.reportId,
    });
    assert.deepEqual(recovered.nodes, report.nodes);
    assert.equal(
      (await call<ReviewReport>("game_review_report", { handId: hand.id }))
        .referenceHash,
      updatedSource.hash,
    );
    writeFileSync(
      join(directory, "auto-review-acceptance.json"),
      JSON.stringify(
        {
          handId: hand.id,
          sourceHash: source.hash,
          replacementHash: updatedSource.hash,
          reportId: report.reportId,
          updatedReportId: updated.reportId,
          jobs: jobsBefore,
          sameSolution: true,
          counts: [1176, 1176],
          originalDecisionRestored: true,
          restartAndSourceHistory: true,
          measurements,
        },
        null,
        2,
      ) + "\n",
    );
    console.log(
      JSON.stringify({
        passed: true,
        streets: post.length,
        sameSolution: true,
        sourceHistory: true,
      }),
    );
  }
} finally {
  rules.close();
  service.close();
}
