import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AnalysisService } from "../../runtime/service.ts";
import { DiskStore, hash } from "../../runtime/store.ts";
import { Rules } from "../../runtime/game/rules.ts";

test(
  "legacy 100BB research refresh preserves notes, fixed case links and replay-verified backups with legacy optional depth",
  { timeout: 30000 },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "legacy-research-"));
    const restored = mkdtempSync(join(tmpdir(), "legacy-research-restore-"));
    const service = new AnalysisService(new DiskStore(directory, "local"));
    let target: AnalysisService | undefined;
    const rules = new Rules();
    const raw = (
      s: AnalysisService,
      name: string,
      input: Record<string, unknown> = {},
    ) =>
      s.executeAsync(name, {
        workspaceId: "local",
        expectedRevision: s.state.revision,
        requestId: crypto.randomUUID(),
        ...input,
      });
    const call = async (
      s: AnalysisService,
      name: string,
      input: Record<string, unknown> = {},
    ) => {
      const r = await raw(s, name, input);
      assert.equal(r.ok, true, JSON.stringify(r));
      return (r as { data: any }).data;
    };
    try {
      const deck = [..."23456789TJQKA"].flatMap((r) =>
        [..."cdhs"].map((s) => r + s),
      );
      const actions = [
        { actor: 1, kind: "call" as const },
        { actor: 0, kind: "check" as const },
        ...[0, 1, 2].flatMap(() => [
          { actor: 0, kind: "check" as const },
          { actor: 1, kind: "check" as const },
        ]),
      ];
      const state = await rules.replay({ players: 2, deck, actions });
      const hand = {
        id: crypto.randomUUID(),
        number: 1,
        revision: 0,
        players: 2,
        hero: 0,
        deck,
        actions,
        marks: [],
        state,
        created: new Date().toISOString(),
      };
      const payload = {
        version: "riverline-hands/1",
        hands: [hand],
        studies: [],
      };
      await call(service, "game_import", {
        backup: { payload, checksum: hash(payload), privateReplayData: true },
      });
      const original = await call(service, "game_research", {
        handId: hand.id,
        decision: 2,
      });
      await call(service, "game_study_note", {
        studyId: original.id,
        note: "保留的原手研究笔记",
      });
      // Prior releases stored flop studies as ineligible, with no root or depth.
      const db = new DatabaseSync(join(directory, "hands.sqlite"));
      const old = JSON.parse(
        (
          db
            .prepare("SELECT document FROM studies WHERE id=?")
            .get(original.id) as { document: string }
        ).document,
      );
      old.eligible = false;
      old.reason = "old bounded model";
      delete old.root;
      delete old.snapshot.stackBb;
      db.prepare("UPDATE studies SET document=? WHERE id=?").run(
        JSON.stringify(old),
        old.id,
      );
      db.close();
      const refreshed = await call(service, "game_research", {
        handId: hand.id,
        decision: 2,
      });
      assert.equal(refreshed.eligible, true);
      assert.equal(refreshed.root.board.length, 3);
      assert.equal(refreshed.snapshot.stackBb, 100);
      assert.equal(refreshed.note, "保留的原手研究笔记");
      const c = await call(service, "real_case_create", {
        name: "original fixed hypothesis",
        board: refreshed.root.board,
        pot: refreshed.root.pot,
        stack: refreshed.root.stack,
        betPercent: "50",
        turn: {
          kind: "hu-flop/6",
          flopBets: [0, 0],
          turnBets: [0, 0],
          riverBets: [0, 0],
        },
        ranges: [{ AcAd: 10000 }, { AhAs: 10000 }],
      });
      await call(service, "real_case_revise", {
        caseId: c.ref.id,
        board: ["Ac", "Kd", "Jh"],
      });
      const linked = await call(service, "game_study_link", {
        studyId: original.id,
        caseId: `${c.ref.id}@${c.ref.version}`,
      });
      assert.deepEqual(linked.caseRef, c.ref);
      const backup = await call(service, "game_export");
      delete backup.payload.studies[0].snapshot.stackBb;
      backup.checksum = hash(backup.payload);
      target = new AnalysisService(new DiskStore(restored, "local"));
      await call(target, "game_import", { backup });
      const imported = await call(target, "game_study_get", {
        studyId: original.id,
      });
      assert.equal(imported.note, refreshed.note);
      for (const change of [
        (s: any) => {
          s.board[0] = "As";
        },
        (s: any) => {
          s.stackBb = 50;
        },
      ]) {
        const forged = structuredClone(backup);
        change(forged.payload.studies[0].snapshot);
        forged.checksum = hash(forged.payload);
        const revision: number = target.state.revision;
        assert.equal(
          (await raw(target, "game_import", { backup: forged })).ok,
          false,
        );
        assert.equal(target.state.revision, revision);
      }
    } finally {
      service.close();
      target?.close();
      rules.close();
      rmSync(directory, { recursive: true, force: true });
      rmSync(restored, { recursive: true, force: true });
    }
  },
);
