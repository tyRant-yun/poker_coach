import { huSngReferenceId } from "../../src/modules/play/seating";
import { test, expect } from "./test";
import { mkdirSync } from "node:fs";
import type { HandView } from "../../src/modules/play/domain";
import { heroPreflopWeights } from "../../src/modules/play/hero-range-model";
import { hash } from "../../runtime/store";

test("data enhanced SNG: preflop EV, fractional ranges, flop multi-size EV and exact research return", async ({
  page,
  request,
}) => {
  test.setTimeout(180000);
  await page.goto("/play");
  await page.getByLabel("行动节奏", { exact: true }).selectOption("instant");
  await page.getByLabel("对局模式", { exact: true }).selectOption("sng");
  const responseFor = (tool: string) =>
    page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/analysis/call") &&
        r.request().postDataJSON()?.tool === tool,
    );
  const created = responseFor("game_create");
  await page.getByRole("button", { name: "开始 SNG", exact: true }).click();
  const start = await (await created).json();
  expect(start.ok).toBe(true);
  let hand: HandView = start.data;
  expect(hand.session!.botId).toBe(huSngReferenceId);
  for (let n = 0; !hand.complete && n < 100; n++) {
    const a =
      hand.legal.find((a) => a.kind === "check") ??
      hand.legal.find((a) => a.kind === "call") ??
      hand.legal[0];
    const acted = responseFor("game_act");
    await page
      .getByLabel("行动区", { exact: true })
      .getByRole("button", {
        name:
          a.kind === "check" ? /^过牌/ : a.kind === "call" ? /^跟注/ : /^弃牌/,
      })
      .first()
      .click();
    const r = await (await acted).json();
    expect(r.ok).toBe(true);
    hand = r.data;
  }
  expect(hand.complete).toBe(true);
  expect(hand.decisions.some((d) => d.street === 1)).toBe(true);
  let report: any;
  await expect
    .poll(
      async () => {
        const session = await (
          await request.get("/api/analysis/session")
        ).json();
        const r = await (
          await request.post("/api/analysis/call", {
            headers: { "X-Riverline-Session": session.token },
            data: {
              tool: "game_review_report",
              input: { workspaceId: "local", handId: hand.id },
            },
          })
        ).json();
        expect(r.ok).toBe(true);
        report = r.data;
        return report.status;
      },
      { timeout: 140000, intervals: [500, 1000] },
    )
    .toBe("completed");
  const preflop = report.nodes.find((n: any) => n.street === 0 && n.estimate),
    flop = report.nodes.find((n: any) => n.street === 1 && n.solutionId);
  expect(preflop?.estimate.samples).toBeGreaterThanOrEqual(16);
  expect(report.preflopFlow?.length).toBeGreaterThanOrEqual(2);
  expect(report.preflopFlow[0].action).toContain("limp");
  await page
    .getByLabel("复盘街道", { exact: true })
    .getByRole("button", { name: /^翻前/ })
    .click();
  await expect(
    page.getByLabel("真实行动EV比较", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByLabel("真实行动EV比较", { exact: true }),
  ).toContainText("limp");
  await expect(
    page.getByLabel("四街决定EV差时间线").getByRole("button").first(),
  ).not.toContainText("未评价");
  await expect(page.getByLabel("本决定建议")).not.toContainText(
    "暂无可用EV比较",
  );
  const flow = page.getByLabel("翻前行动范围筛选", { exact: true });
  await flow.locator("summary").first().click();
  await expect(flow).toContainText("Hero · 策略假设");
  await expect(flow).toContainText("Bot · 实际策略");
  for (const step of report.preflopFlow)
    await expect(flow).toContainText(step.action);
  await flow.locator("details summary").first().click();
  await expect(
    flow.getByLabel("筛选后的13×13牌类范围", { exact: true }).first(),
  ).toBeVisible();
  expect(
    flop,
    JSON.stringify(
      report.nodes.map((n: any) => ({
        street: n.street,
        status: n.status,
        reason: n.reason,
      })),
    ),
  ).toBeTruthy();
  expect(flop.actions.length).toBeGreaterThan(3);
  expect(flop.heroRangeModel).toBe("same-bot-preflop");
  const heroWeights = heroPreflopWeights(
    report.preflopFlow,
    hand.hero,
    flop.sequence,
    flop.board,
  )!;
  expect(flop.heroRangeHash).toBe(
    hash(
      Object.fromEntries(
        Object.entries(heroWeights).map(([c, w]) => [c, w * 10000]),
      ),
    ),
  );
  expect(flop.coverage.continuation).toBe("checkdown");
  expect(
    Object.values(flop.botRange.weights).some((w: any) => w > 0 && w < 1),
  ).toBe(true);
  await page
    .getByLabel("复盘街道", { exact: true })
    .getByRole("button", { name: /^翻牌/ })
    .click();
  await expect(
    page.getByLabel("真实行动EV比较", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("仅比较当前街简化模型，先核对范围与续街", { exact: true }),
  ).toBeVisible();
  const range = page
    .locator("summary")
    .filter({ hasText: /展开筛选后的实际范围/ });
  await range.click();
  await expect(
    page
      .getByLabel("筛选后的13×13牌类范围", { exact: true })
      .locator("button small")
      .first(),
  ).toContainText("%");
  await page.getByRole("button", { name: "研究此决策", exact: true }).click();
  await expect(
    page.getByLabel("固定解研究工作台", { exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await page
    .getByRole("link", { name: /返回复盘|返回原手牌/ })
    .first()
    .click();
  await expect(page.getByLabel("自动复盘报告", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  mkdirSync(".artifacts/reference-repair-browser", { recursive: true });
  await page.screenshot({
    path: ".artifacts/reference-repair-browser/sng-report-mobile.png",
    fullPage: true,
  });
});
