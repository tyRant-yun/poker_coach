import { referenceSkip } from "../helpers/reference-requirements.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { AnalysisService } from "../../runtime/service.ts";
import { DiskStore, hash } from "../../runtime/store.ts";
import { Rules } from "../../runtime/game/rules.ts";
import type { ReviewReport } from "../../src/modules/play/review.ts";

test(
  "H05 queued reports pin source immediately; queue-full retries preserve old versions and replacement of a queued report keeps its slot",
  { timeout: 30000, skip: referenceSkip("RIVERLINE_REFERENCE_DIRECTORY") },
  async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const directory = mkdtempSync(join(tmpdir(), "report-source-pin-"));
    const rules = new Rules();
    const service = new AnalysisService(new DiskStore(directory, "local"));
    const raw = (name: string, input: Record<string, unknown> = {}) =>
      service.executeAsync(name, {
        workspaceId: "local",
        requestId: crypto.randomUUID(),
        expectedRevision: service.state.revision,
        ...input,
      });
    const call = async <T = any>(
      name: string,
      input: Record<string, unknown> = {},
    ) => {
      const r = await raw(name, input);
      assert.equal(r.ok, true, JSON.stringify(r));
      return (r as { data: T }).data;
    };
    try {
      const pack = JSON.parse(
        readFileSync(
          join(
            process.env.RIVERLINE_REFERENCE_DIRECTORY!,
            "hu-100bb-final-2000.pack.json",
          ),
          "utf8",
        ),
      );
      const source = await call("game_strategy_import", { pack });
      const evidence =
        "H04 actual audited initial model, queue/source identity regression only; no additional strategy truth claimed.";
      await call("game_strategy_accept", { hash: source.hash, evidence });
      const deck = [..."23456789TJQKA"].flatMap((r) =>
        [..."cdhs"].map((s) => r + s),
      );
      const actions = [{ actor: 1, kind: "fold" as const }];
      const state = await rules.replay({ players: 2, deck, actions });
      assert(state.complete);
      const hands = Array.from({ length: 5 }, (_, i) => ({
        id: crypto.randomUUID(),
        number: i + 1,
        revision: 0,
        players: 2,
        hero: 1,
        stackBb: 100,
        deck,
        actions,
        marks: [],
        state,
        created: new Date().toISOString(),
      }));
      const payload = { version: "riverline-hands/1", hands, studies: [] };
      await call("game_import", {
        backup: { payload, checksum: hash(payload), privateReplayData: true },
      });
      const queued: ReviewReport[] = [];
      for (const hand of hands.slice(0, 4)) {
        const r = await call<ReviewReport>("game_review_report", {
          handId: hand.id,
        });
        assert.equal(r.status, "queued");
        assert.equal(r.referenceHash, source.hash);
        queued.push(r);
      }
      assert.equal(
        (await raw("game_review_report", { handId: hands[4].id })).ok,
        false,
      );
      const replacement = await call<ReviewReport>("game_review_retry", {
        handId: hands[0].id,
      });
      assert.equal(replacement.status, "queued");
      assert.notEqual(replacement.reportId, queued[0].reportId);
      assert.equal(replacement.referenceHash, source.hash);
      const repack = structuredClone(pack);
      repack.version += "-queue-custody";
      repack.name += " · queue custody regression";
      const second = await call("game_strategy_import", { pack: repack });
      await call("game_strategy_accept", { hash: second.hash, evidence });
      assert.equal(
        (
          await call<ReviewReport>("game_review_report", {
            handId: hands[0].id,
          })
        ).referenceHash,
        source.hash,
      );
      t.mock.timers.tick(250);
      let completed = await call<ReviewReport>("game_review_report", {
        handId: hands[0].id,
      });
      for (let i = 0; i < 100 && completed.status !== "completed"; i++) {
        await wait(30);
        completed = await call("game_review_report", { handId: hands[0].id });
      }
      assert.equal(completed.status, "completed");
      assert.equal(completed.nodes[0].reference?.hash, source.hash);
      await call("game_review_report", { handId: hands[4].id });
      assert.equal(
        (
          await raw("game_review_retry", {
            handId: hands[0].id,
            useLatestReference: true,
          })
        ).ok,
        false,
      );
      const preserved = await call<ReviewReport>("game_review_report", {
        handId: hands[0].id,
      });
      assert.equal(preserved.reportId, completed.reportId);
      assert.deepEqual(preserved.nodes, completed.nodes);
      assert.deepEqual(preserved.previousReports, completed.previousReports);
      for (const hand of hands.slice(1))
        await call("game_review_cancel", { handId: hand.id });
      const updated = await call<ReviewReport>("game_review_retry", {
        handId: hands[0].id,
        useLatestReference: true,
      });
      assert.equal(updated.referenceHash, second.hash);
      const archived = await call<ReviewReport>("game_review_report", {
        handId: hands[0].id,
        reportId: completed.reportId,
      });
      assert.equal(archived.referenceHash, source.hash);
      assert.deepEqual(archived.nodes, completed.nodes);
      for (const tool of ["game_mark", "game_research"])
        assert.equal(
          (
            await raw(tool, {
              handId: hands[0].id,
              decision: 0,
              reportId: "unrelated",
            })
          ).ok,
          false,
        );
    } finally {
      service.close();
      rules.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
