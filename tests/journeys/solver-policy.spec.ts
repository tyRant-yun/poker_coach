import { test, expect } from "./test";
import type { HandView } from "../../src/modules/play/domain.ts";
import {
  huSolverPreviewId,
  huPracticalId,
} from "../../src/modules/play/seating.ts";

test("理论近似：可选连续SNG，中间深度续玩及刷新保持对手", async ({ page }) => {
  test.setTimeout(90000);
  await page.goto("/play");
  await page.getByLabel("行动节奏", { exact: true }).selectOption("instant");
  await page.getByLabel("对局模式", { exact: true }).selectOption("sng");
  if (!(await page.getByLabel("对手", { exact: true }).isVisible()))
    await page.getByText("位置与对手", { exact: true }).click();
  await page.getByLabel("对手", { exact: true }).selectOption(huPracticalId);
  await page.getByLabel("对局模式", { exact: true }).selectOption("practice");
  await page.getByLabel("对局模式", { exact: true }).selectOption("sng");
  await expect(page.getByLabel("对手", { exact: true })).toHaveValue(
    huPracticalId,
  );
  const response = (tool: string) =>
    page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/analysis/call") &&
        r.request().postDataJSON()?.tool === tool,
    );
  const created = response("game_create");
  await page
    .getByRole("button", {
      name: /^(开始 SNG|按设置开始新练习|按设置新开一场 SNG)$/,
    })
    .click();
  const start = await (await created).json();
  expect(start.ok, JSON.stringify(start)).toBe(true);
  expect(start.data.session.botId).toBe(huPracticalId);
  const acted = response("game_act");
  await page
    .getByLabel("行动区", { exact: true })
    .getByRole("button", { name: /^弃牌/ })
    .click();
  const done = await (await acted).json();
  expect(done.ok).toBe(true);
  expect(done.data.complete).toBe(true);
  const next = response("game_next");
  await page
    .getByRole("button", { name: "下一手", exact: true })
    .first()
    .click();
  const continued = await (await next).json();
  expect(continued.ok, JSON.stringify(continued)).toBe(true);
  expect(continued.data.session.botId).toBe(huPracticalId);
  expect(continued.data.sng.startingStacks).toEqual(done.data.stacks);
  expect(continued.data.solverPause).toBeUndefined();
  expect(JSON.stringify(continued.data)).not.toContain('"practicalSession"');
  await page.reload();
  await expect(page.getByLabel("对手", { exact: true })).toHaveValue(
    huPracticalId,
  );
  await expect(
    page.getByLabel("Solver策略已暂停", { exact: true }),
  ).toHaveCount(0);
});
test("Solver预览：真实SNG深度暂停、刷新重试和无胜负停止", async ({ page }) => {
  await page.goto("/play");
  await page.getByLabel("行动节奏", { exact: true }).selectOption("instant");
  await page.getByLabel("对局模式", { exact: true }).selectOption("sng");
  if (!(await page.getByLabel("对手", { exact: true }).isVisible()))
    await page.getByText("位置与对手", { exact: true }).click();
  await page
    .getByLabel("对手", { exact: true })
    .selectOption(huSolverPreviewId);
  const response = (tool: string) =>
    page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/analysis/call") &&
        r.request().postDataJSON()?.tool === tool,
    );
  const created = response("game_create");
  await page
    .getByRole("button", {
      name: /^(开始 SNG|按设置开始新练习|按设置新开一场 SNG)$/,
    })
    .click();
  const start = await (await created).json();
  expect(start.ok).toBe(true);
  expect(start.data.session.botId).toBe(huSolverPreviewId);
  const acted = response("game_act");
  await page
    .getByLabel("行动区", { exact: true })
    .getByRole("button", { name: /^弃牌/ })
    .click();
  expect((await (await acted).json()).data.complete).toBe(true);
  const next = response("game_next");
  await page
    .getByRole("button", { name: "下一手", exact: true })
    .first()
    .click();
  const paused = await (await next).json();
  expect(paused.ok).toBe(true);
  expect(paused.data.solverPause).toBeTruthy();
  expect(JSON.stringify(paused.data)).not.toContain('"solverSession"');
  expect(JSON.stringify(paused.data)).not.toContain('"distribution"');
  await expect(
    page.getByLabel("Solver策略已暂停", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByLabel("Solver策略已暂停", { exact: true }),
  ).toBeVisible();
  const retried = response("game_solver_resume");
  await page.getByRole("button", { name: "重试当前策略", exact: true }).click();
  const again = await (await retried).json();
  expect(again.ok).toBe(true);
  expect(again.data.events).toEqual(paused.data.events);
  expect(again.data.pot).toBe(paused.data.pot);
  const stopped = response("game_solver_stop");
  await page
    .getByRole("button", { name: "停止本手，不计胜负", exact: true })
    .click();
  const stop = await (await stopped).json();
  expect(stop.ok).toBe(true);
  expect(stop.data.stopped).toBe(true);
  expect(stop.data.complete).toBe(false);
  expect(stop.data.stacks).toEqual(paused.data.stacks);
  await expect(page.getByLabel("本手已停止", { exact: true })).toBeVisible();
  await expect(page.getByLabel("行动区", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "按设置开始新练习", exact: true }),
  ).toBeEnabled();
});

test("内存超限：真实完整范围暂停后不提供无效重试，停止保留原牌局", async ({
  page,
  request,
}) => {
  test.setTimeout(120000);
  const call = async <T>(
    tool: string,
    input: Record<string, unknown> = {},
  ): Promise<T> => {
    for (let n = 0; n < 4; n++) {
      const session = await (await request.get("/api/analysis/session")).json();
      const r = await (
        await request.post("/api/analysis/call", {
          headers: { "X-Riverline-Session": session.token },
          data: {
            tool,
            input: {
              workspaceId: session.workspaceId,
              requestId: crypto.randomUUID(),
              expectedRevision: session.revision,
              ...input,
            },
          },
        })
      ).json();
      if (!r.ok && r.code === "REVISION_CONFLICT") continue;
      expect(r.ok, JSON.stringify(r)).toBe(true);
      return r.data;
    }
    throw Error("Workspace remained busy");
  };
  let paused: HandView | undefined;
  // Genuine deals and tables only; never inject a fabricated pause or solver result.
  for (let attempt = 0; attempt < 8 && !paused; attempt++) {
    let h = await call<HandView>("game_create", {
      players: 2,
      stackBb: 100,
      botId: huSolverPreviewId,
      positionMode: "fixed",
      fixedPosition: 1,
    });
    for (let i = 0; i < 12 && !h.complete && !h.solverPause; i++) {
      const a =
        h.legal.find((a) => a.kind === "call") ??
        h.legal.find((a) => a.kind === "check") ??
        h.legal.find((a) => a.kind === "fold");
      expect(a).toBeTruthy();
      h = await call<HandView>("game_act", {
        handId: h.id,
        handRevision: h.revision,
        kind: a!.kind,
      });
    }
    if (h.solverPause?.reason === "memory-limit") paused = h;
    else if (h.solverPause)
      await call("game_solver_stop", {
        handId: h.id,
        handRevision: h.revision,
      });
    else expect(h.complete).toBe(true);
  }
  expect(
    paused,
    "a real full-range memory rejection is required; no skipped or synthetic success",
  ).toBeTruthy();
  await page.goto("/play");
  const panel = page.getByLabel("Solver策略已暂停", { exact: true });
  await expect(panel).toContainText("相同设置下重试仍会失败");
  await expect(
    panel.getByRole("button", { name: "重试当前策略", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await expect(
    panel.getByRole("button", { name: "重试当前策略", exact: true }),
  ).toHaveCount(0);
  await expect(panel).toBeVisible();
  await panel
    .getByRole("button", { name: "停止本手，不计胜负", exact: true })
    .click();
  await expect(page.getByLabel("本手已停止", { exact: true })).toBeVisible();
  const stopped = await call<HandView>("game_get", { handId: paused!.id });
  expect(stopped.complete).toBe(false);
  expect(stopped.events).toEqual(paused!.events);
  expect(stopped.stacks).toEqual(paused!.stacks);
});
