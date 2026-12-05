import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { StrategyService } from "../../runtime/analysis/strategy-service.ts";
import type {
  PolicyEngine,
  PolicyAction,
} from "../../engines/policy-core/index.ts";
import type { ReviewInput } from "../../src/modules/play/review.ts";

// Protocol-only injected engines verify replacement; never imported strategy sources.
function engine(id: string, frequency: number): PolicyEngine {
  const source = { hash: id, name: "test-only injected engine", depthBb: 100 };
  const actions = [
    {
      action: { position: "BTN/SB", kind: "call" } as PolicyAction,
      frequency,
      evBb: 1,
    },
    {
      action: {
        position: "BTN/SB",
        kind: "raise",
        amount: 250,
      } as PolicyAction,
      frequency: 1 - frequency,
      evBb: 2,
    },
  ];
  return {
    id,
    range: () => ({
      status: "available",
      weights: { AcAd: frequency },
      source,
      actualDepthBb: 100,
      approximate: false,
      adjustments: [],
      path: [],
    }),
    distribution: () => ({ status: "available", source, actions }),
    decide: () => ({
      status: "available",
      source,
      actions,
      selectedAction: actions[0].action,
      frequency,
    }),
    compare: () => ({
      status: "available",
      source,
      actions,
      frequency,
      chosenEvBb: 1,
      bestEvBb: 2,
      gapBb: 1,
    }),
  };
}
test("one workspace policy replacement changes Hero, execution port, reference EV and Bot audit together", () => {
  const directory = mkdtempSync(join(tmpdir(), "unified-policy-"));
  const service = new StrategyService(directory);
  const input = {
    sequence: 0,
    snapshot: {
      players: 2,
      hero: 1,
      heroCards: ["As", "Ah"],
      board: [],
      events: [],
      stackBb: 100,
      session: { positions: ["BB", "BTN/SB"] },
    },
    chosen: { actor: 1, kind: "call" },
  } as unknown as ReviewInput;
  try {
    for (const [id, f] of [
      ["test-a", 0.2],
      ["test-b", 0.7],
    ] as const) {
      service.usePolicy(engine(id, f));
      assert.equal(
        service.heroReference(input, { allowApproximateDepth: false }).weights!
          .AcAd,
        f,
      );
      assert.equal(
        service.decideBot(input, 0.1, [{ kind: "call" }]).frequency,
        f,
      );
      assert.equal(service.evaluate(input)!.actions![0].frequency, f);
      const audit = service.auditBot("test-hand", [input]);
      assert.equal(audit.engineId, id);
      assert.equal(audit.nodes[0].frequency, f);
      assert.equal(audit.nodes[0].gapBb, 1);
    }
    service.usePolicy(engine("test-b", 0.4));
    assert.equal(
      service.auditBot("test-hand", [input]).nodes[0].frequency,
      0.4,
    );
  } finally {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
