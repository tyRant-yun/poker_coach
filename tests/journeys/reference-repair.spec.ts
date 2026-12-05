import { huSngReferenceId } from "../../src/modules/play/seating";
import { test, expect } from "./test";
import { mkdirSync } from "node:fs";
import type { HandView } from "../../src/modules/play/domain";
import { handClasses } from "../../src/modules/study/domain";
import { canonicalCombo } from "../../src/modules/play/strategy";
import { hash } from "../../runtime/store";

test("experimental SNG: fixed preflop frequencies, fractional ranges, flop EV and research return", async ({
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
  const preflop = report.nodes.find(
      (n: any) => n.street === 0 && n.referenceStrategy,
    ),
    flop = report.nodes.find((n: any) => n.street === 1 && n.solutionId);
  expect(preflop?.quality).toBe("frequency-only");
  expect(preflop?.gapBb).toBeUndefined();
  expect(preflop?.estimate).toBeUndefined();
  expect(report.preflopFlow?.length).toBeGreaterThanOrEqual(2);
  expect(report.preflopFlow[0].action).toContain("limp");
  await page
    .getByLabel("复盘街道", { exact: true })
    .getByRole("button", { name: /^翻前/ })
    .click();
  await expect(
    page.getByLabel("来源策略频率（无EV评价）", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByLabel("来源策略频率（无EV评价）", { exact: true }),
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
  // This clean journey workspace has no accepted reference pack.
  expect(flop.heroRangeModel).toBe("uniform-public");
  const heroWeights = Object.fromEntries(
    handClasses
      .flatMap((h) => h.combos)
      .filter(
        (c) =>
          !flop.board.includes(c.slice(0, 2)) &&
          !flop.board.includes(c.slice(2)),
      )
      .map((c) => [canonicalCombo(c), 1]),
  );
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
  const botTheory = page.getByLabel("Bot动作理论对照", { exact: true });
  await botTheory.locator("summary").click();
  await expect(botTheory).toContainText("可对照 0 /", { timeout: 30000 });
  await expect(botTheory).toContainText("未覆盖不能证明动作合理");
  await range.click();
  await expect(
    page
      .getByLabel("筛选后的13×13牌类范围", { exact: true })
      .locator("button small")
      .first(),
  ).toContainText("%");
  const botRange = page.getByLabel("Bot范围匹配与筛选", { exact: true });
  await expect(botRange.getByLabel("对手范围筛选路径")).not.toContainText(
    "公共牌过滤",
  );
  const actionStep = botRange
    .getByLabel("对手范围筛选路径")
    .getByRole("button")
    .filter({ hasText: "本步动作频率" })
    .first();
  await expect(actionStep).toContainText(
    /Bot.*limp|Bot.*过牌|Bot.*跟注|Bot.*加注|Bot.*下注/,
  );
  await actionStep.click();
  await expect(botRange.getByLabel("所选范围步骤依据")).toContainText(
    "固定策略",
  );
  await expect(
    botRange.getByText("本步动作频率", { exact: true }),
  ).toBeVisible();
  const heroRange = page.getByLabel("Hero可能范围", { exact: true });
  await expect(heroRange).toHaveCount(1);
  await expect(heroRange).toContainText("本机没有已接纳的标准参考表");
  await heroRange
    .getByRole("button", { name: "当前解范围", exact: true })
    .click();
  await expect(heroRange).toContainText("当前解 · 等权先验");
  await heroRange
    .locator("summary")
    .filter({ hasText: "展开Hero可能范围" })
    .click();
  await expect(
    heroRange.getByLabel("筛选后的13×13牌类范围", { exact: true }),
  ).toBeVisible();
  mkdirSync(".artifacts/range-step-hero-browser", { recursive: true });
  await botRange.screenshot({
    path: ".artifacts/range-step-hero-browser/bot-desktop.png",
  });
  await heroRange.screenshot({
    path: ".artifacts/range-step-hero-browser/hero-desktop.png",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await botRange.screenshot({
    path: ".artifacts/range-step-hero-browser/bot-mobile.png",
  });
  await heroRange.screenshot({
    path: ".artifacts/range-step-hero-browser/hero-mobile.png",
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  const comparison = page.getByLabel("双方范围权益与EV对比", { exact: true });
  await comparison.locator("summary").click();
  const distribution = page.getByRole("region", {
    name: "双方范围分布",
    exact: true,
  });
  const slider = distribution.getByRole("slider");
  await expect(slider).toBeVisible({ timeout: 30000 });
  const selectedHands = () =>
    distribution
      .locator('[aria-label*="分位手牌"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  await slider.press("Home");
  await expect(slider).toHaveValue("0");
  const firstHands = await selectedHands();
  await slider.press("ArrowRight");
  expect(await selectedHands()).not.toEqual(firstHands);
  for (let i = 0; i < 8; i++) {
    const before = await selectedHands();
    await slider.press("ArrowRight");
    expect(await selectedHands()).not.toEqual(before);
  }
  await slider.evaluate((input) => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
    );
    for (let i = 0; i < 12; i++)
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowRight",
          repeat: true,
          bubbles: true,
        }),
      );
  });
  const held = await slider.inputValue();
  await slider.evaluate((input) => {
    for (let i = 0; i < 12; i++)
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowRight",
          repeat: true,
          bubbles: true,
        }),
      );
  });
  await expect(slider).toHaveValue(held);
  await slider.press("End");
  await expect(slider).toHaveValue("100");
  await expect(slider).toHaveAttribute("aria-valuetext", "100.0% 范围分位");
  const lastHands = await selectedHands();
  await slider.press("ArrowLeft");
  expect(await selectedHands()).not.toEqual(lastHands);
  await distribution
    .getByRole("button", { name: "最右 100%", exact: true })
    .click();
  expect(await selectedHands()).toEqual(lastHands);
  expect(await slider.evaluate((e) => getComputedStyle(e).padding)).toBe("0px");
  const track = await slider.boundingBox();
  expect(track).toBeTruthy();
  await slider.press("Home");
  await page.mouse.move(track!.x + 2, track!.y + track!.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    track!.x + track!.width - 1,
    track!.y + track!.height / 2,
    { steps: 8 },
  );
  await page.mouse.up();
  await expect(slider).toHaveValue("100");
  await page.setViewportSize({ width: 390, height: 844 });
  await distribution
    .getByRole("button", { name: "最左 0%", exact: true })
    .click();
  await expect(slider).toHaveValue("0");
  await distribution
    .getByRole("button", { name: "最右 100%", exact: true })
    .click();
  await expect(slider).toHaveValue("100");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  mkdirSync(".artifacts/range-inspector-browser", { recursive: true });
  await distribution.screenshot({
    path: ".artifacts/range-inspector-browser/mobile.png",
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await distribution.screenshot({
    path: ".artifacts/range-inspector-browser/desktop.png",
  });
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
