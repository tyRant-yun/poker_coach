import { test, expect } from "./test";
import type { HandView } from "../../src/modules/play/domain.ts";

test("真实研究闭环：清晰范围、可见权益曲线、研究操作及原决定返回", async ({
  page,
  request,
}) => {
  test.setTimeout(240000);
  async function call<T>(
    tool: string,
    input: Record<string, unknown> = {},
  ): Promise<T> {
    for (let i = 0; i < 8; i++) {
      const session = await (await request.get("/api/analysis/session")).json();
      const r = await (
        await request.post("/api/analysis/call", {
          headers: { "X-Riverline-Session": session.token },
          data: {
            tool,
            input: {
              workspaceId: "local",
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
  let hand: HandView | undefined;
  for (let attempt = 0; attempt < 6; attempt++) {
    let h = await call<HandView>("game_create", {
      players: 2,
      botId: "hu-practical/1",
      stackBb: 100,
      positionMode: "fixed",
      fixedPosition: 0,
    });
    for (let i = 0; i < 40 && !h.complete; i++) {
      const a =
        h.legal.find((a) => a.kind === "check") ??
        h.legal.find((a) => a.kind === "call");
      expect(a).toBeTruthy();
      h = await call<HandView>("game_act", {
        handId: h.id,
        handRevision: h.revision,
        kind: a!.kind,
      });
    }
    expect(h.complete).toBe(true);
    if (
      h.events.some((e) => e.street === 1 && e.actor !== h.hero) &&
      h.events.some((e) => e.street === 1 && e.actor === h.hero)
    ) {
      hand = h;
      break;
    }
  }
  expect(
    hand,
    "a genuine postflop hand with both actors is required",
  ).toBeTruthy();
  const h = hand!;
  const selected = h.events
    .map((e, sequence) => ({ ...e, sequence }))
    .filter((e) => e.street > 0 && e.actor === h.hero)
    .at(-1)!;
  let report: any;
  for (let i = 0; i < 480; i++) {
    report = await call<any>("game_review_report", { handId: h.id });
    if (
      report.nodes.find((n: any) => n.sequence === selected.sequence)
        ?.solutionId
    )
      break;
    await new Promise((r) => setTimeout(r, 250));
  }
  expect(
    report.nodes.find((n: any) => n.sequence === selected.sequence)?.solutionId,
    "actual native solution required",
  ).toBeTruthy();
  await page.goto(`/hands?hand=${h.id}&decision=${selected.sequence}`);
  const panel = page.getByLabel("自动复盘报告", { exact: true });
  const tabs = panel.getByRole("tablist", { name: "复盘分析视图" });
  await expect(
    tabs.getByRole("tab", { name: "权益曲线", exact: true }),
  ).toBeVisible();
  await tabs.getByRole("tab", { name: "权益曲线", exact: true }).click();
  await expect(
    panel.getByRole("img", { name: /权益的条件概率加权分位阶梯图/ }),
  ).toBeVisible({ timeout: 60000 });
  await expect(
    panel.getByLabel("双方范围权益与EV对比", { exact: true }),
  ).toBeVisible();
  await tabs.getByRole("tab", { name: "双方范围", exact: true }).click();
  await panel
    .getByText(/查看近似条件范围（/)
    .first()
    .click();
  const matrix = panel.getByLabel("筛选后的13×13牌类范围").first();
  await expect(matrix.getByRole("button")).toHaveCount(169);
  const low = matrix.locator("[data-range-weight]");
  expect(await low.count()).toBe(169);
  await page.screenshot({
    path: process.env.RIVERLINE_E2E_OUTPUT + "/range-contrast.png",
    fullPage: true,
  });
  await panel.getByRole("button", { name: "进入研究", exact: true }).click();
  await expect(page).toHaveURL(/\/solver\/real.*session=/);
  await expect(page.getByLabel("研究局面摘要", { exact: true })).toBeVisible({
    timeout: 30000,
  });
  const work = page.getByLabel("固定解研究工作台", { exact: true });
  await expect(
    work.getByRole("heading", { name: "策略与范围", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "调整局面与范围", exact: true }),
  ).toBeVisible();
  await work.getByRole("tab", { name: "双方范围", exact: true }).click();
  await expect(
    work.getByRole("img", { name: /权益的条件概率加权分位阶梯图/ }),
  ).toBeVisible({ timeout: 60000 });
  await page.screenshot({
    path: process.env.RIVERLINE_E2E_OUTPUT + "/research-ranges.png",
    fullPage: true,
  });
  const action = page
    .getByRole("group", { name: "当前节点行动", exact: true })
    .getByRole("button")
    .first();
  if (await action.count()) {
    await action.click();
    await expect(
      page.getByRole("button", { name: "上一步", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "回到原决策节点", exact: true })
      .click();
    await expect(
      page.getByLabel("研究局面摘要", { exact: true }),
    ).toContainText("原决策节点");
  }
  await page.getByRole("link", { name: "返回复盘", exact: true }).click();
  await expect(page).toHaveURL(
    new RegExp(`hand=${h.id}.*decision=${selected.sequence}`),
  );
  await expect(panel.getByLabel("所选行动分析", { exact: true })).toContainText(
    `Hero · 行动 ${selected.sequence + 1}`,
  );
  await expect(
    panel.getByRole("tab", { name: "权益曲线", exact: true }),
  ).toBeVisible();
  await page.route("**/build.json", (route) =>
    route.fulfill({ json: { id: "newer-display-build-test" } }),
  );
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await expect(page.getByLabel("界面更新提示", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`hand=${h.id}`));
});
