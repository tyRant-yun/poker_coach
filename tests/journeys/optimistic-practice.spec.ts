import { test, expect } from "./test";
import type { HandView } from "../../src/modules/play/domain.ts";

test("真实练习：立即确认、延迟响应、重复点击隔离与丢失回包后同步", async ({
  page,
  request,
}) => {
  test.setTimeout(120000);
  async function call<T>(
    tool: string,
    input: Record<string, unknown> = {},
  ): Promise<T> {
    for (let n = 0; n < 8; n++) {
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
    throw Error("workspace stayed busy");
  }
  const h = await call<HandView>("game_create", {
    players: 2,
    botId: "hu-practical/1",
    positionMode: "fixed",
    fixedPosition: 0,
  });
  expect(h.complete).toBe(false);
  await page.addInitScript(() =>
    localStorage.setItem("riverline-play-speed", "instant"),
  );
  await page.goto(`/play?hand=${h.id}`);
  const area = page.getByRole("region", { name: "行动区", exact: true });
  const action =
    h.legal.find((a) => a.kind === "check") ??
    h.legal.find((a) => a.kind === "call")!;
  const label = action.kind === "check" ? /^过牌$/ : /^跟注 /;
  const button = area.getByRole("button", { name: label });
  await expect(button).toBeEnabled();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let writes = 0;
  await page.route("**/api/analysis/call", async (route) => {
    if (route.request().postDataJSON()?.tool !== "game_act")
      return route.continue();
    writes++;
    const response = await route.fetch(); // Real rules and policy; only delivery is delayed.
    await gate;
    await route.fulfill({ response });
  });
  const start = Date.now();
  await button.click();
  await expect(page.getByLabel("行动确认中", { exact: true })).toBeVisible();
  const feedbackMs = Date.now() - start;
  expect(feedbackMs).toBeLessThan(1000);
  const table = page.getByLabel("当前牌桌", { exact: true });
  const paid =
    action.kind === "call" ? Math.min(action.amount!, h.stacks[h.hero]) : 0;
  const pot = h.pot + paid;
  await expect(
    table.getByLabel(`总底池 ${(pot / 100).toFixed(pot % 100 ? 2 : 0)} bb`, {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    table.getByLabel("公共牌", { exact: true }).locator("[data-suit]"),
  ).toHaveCount(h.board.length);
  await expect(button).toBeDisabled();
  await page.waitForTimeout(1100);
  expect(writes).toBe(1);
  await page.screenshot({
    path: process.env.RIVERLINE_E2E_OUTPUT + "/optimistic-pending.png",
  });
  release();
  await expect(page.getByLabel("行动确认中", { exact: true })).toHaveCount(0, {
    timeout: 30000,
  });
  const saved = await call<HandView>("game_get", { handId: h.id });
  expect(saved.events.filter((e) => e.actor === h.hero)).toHaveLength(
    h.events.filter((e) => e.actor === h.hero).length + 1,
  );
  await page.unroute("**/api/analysis/call");

  // The server commits, but the transport loses its response. Do not send another action.
  expect(saved.complete).toBe(false);
  const second =
    saved.legal.find((a) => a.kind === "check") ??
    saved.legal.find((a) => a.kind === "call")!;
  await page.route("**/api/analysis/call", async (route) => {
    if (route.request().postDataJSON()?.tool !== "game_act")
      return route.continue();
    writes++;
    const real = await route.fetch();
    expect((await real.json()).ok).toBe(true);
    await route.abort("failed");
  });
  await area
    .getByRole("button", {
      name: second.kind === "check" ? /^过牌$/ : /^跟注 /,
    })
    .click();
  await expect(page.getByText(/请核对当前手牌后继续/)).toBeVisible({
    timeout: 30000,
  });
  await expect(page.getByLabel("行动确认中", { exact: true })).toHaveCount(0);
  const recovered = await call<HandView>("game_get", { handId: h.id });
  expect(recovered.events.filter((e) => e.actor === h.hero)).toHaveLength(
    saved.events.filter((e) => e.actor === h.hero).length + 1,
  );
  expect(writes).toBe(2);
  await page.unroute("**/api/analysis/call");
  console.log(
    JSON.stringify({
      immediateFeedbackMs: feedbackMs,
      heldResponseMs: 1100,
      writes,
      realPolicy: "hu-practical/1",
      recoveredRevision: recovered.revision,
    }),
  );
});

test("未提交即断网时回滚预览，同步失败则阻止继续行动", async ({
  page,
  request,
}) => {
  const call = async (tool: string, input: Record<string, unknown> = {}) => {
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
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data as HandView;
  };
  const h = await call("game_create", {
    players: 2,
    botId: "baseline-heuristic/1",
    positionMode: "fixed",
    fixedPosition: 0,
  });
  await page.goto(`/play?hand=${h.id}`);
  const area = page.getByRole("region", { name: "行动区", exact: true });
  const action =
    h.legal.find((a) => a.kind === "check") ??
    h.legal.find((a) => a.kind === "call")!;
  const button = area.getByRole("button", {
    name: action.kind === "check" ? /^过牌$/ : /^跟注 /,
  });
  await expect(button).toBeEnabled();
  let offline = true,
    writes = 0;
  await page.route("**/api/analysis/call", async (route) => {
    const tool = route.request().postDataJSON()?.tool;
    if (tool === "game_act") {
      writes++;
      return route.abort("failed");
    }
    if (offline && tool === "game_get") return route.abort("failed");
    return route.continue();
  });
  await button.click();
  const sync = area.getByRole("button", { name: "同步当前手牌", exact: true });
  await expect(sync).toBeEnabled();
  await expect(area).toContainText("尚未确认服务器状态");
  await expect(page.getByLabel("行动确认中", { exact: true })).toHaveCount(0);
  expect(await button.evaluate((el) => !!el.closest("[inert]"))).toBe(true);
  const unchanged = await call("game_get", { handId: h.id });
  expect(unchanged.events).toEqual(h.events);
  expect(unchanged.pot).toBe(h.pot);
  offline = false;
  await sync.click();
  await expect(sync).toHaveCount(0);
  await expect(button).toBeEnabled();
  expect(await button.evaluate((el) => !!el.closest("[inert]"))).toBe(false);
  expect(writes).toBe(1);
});
