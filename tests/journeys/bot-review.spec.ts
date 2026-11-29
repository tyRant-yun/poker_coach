import { test, expect, type APIRequestContext } from "@playwright/test";
import { mkdirSync } from "node:fs";
import type { HandView } from "../../src/modules/play/domain";
import type { ReviewReport } from "../../src/modules/play/review";
import { handClasses } from "../../src/modules/study/domain";
import { canonicalCombo } from "../../src/modules/play/strategy";
async function call<T>(
  request: APIRequestContext,
  tool: string,
  input: Record<string, unknown> = {},
  attempt = 0,
): Promise<T> {
  const session = await (await request.get("/api/analysis/session")).json();
  const result = await (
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
  if (!result.ok && result.code === "REVISION_CONFLICT" && attempt < 8)
    return call(request, tool, input, attempt + 1);
  expect(result.ok, JSON.stringify(result)).toBe(true);
  return result.data;
}
test("Bot review shows real multi-size EV charts and range flow, preserves separate models and research return", async ({
  page,
  request,
}) => {
  test.setTimeout(120000);
  let hand = await call<HandView>(request, "game_create", {
    players: 2,
    botId: "baseline-heuristic/1",
    positionMode: "fixed",
    fixedPosition: 0,
  });
  for (let n = 0; !hand.complete && n < 60; n++) {
    const a =
      hand.legal.find((a) => a.kind === "check") ??
      hand.legal.find((a) => a.kind === "call");
    hand = await call<HandView>(request, "game_act", {
      handId: hand.id,
      handRevision: hand.revision,
      kind: a!.kind,
    });
  }
  expect(hand.complete).toBe(true);
  let report: ReviewReport;
  await expect
    .poll(
      async () => {
        report = await call<ReviewReport>(request, "game_review_report", {
          handId: hand.id,
        });
        return report.status;
      },
      { timeout: 90000 },
    )
    .toBe("completed");
  expect(report!.target).toBe("bot");
  const river = report!.nodes.find((n) => n.street === 3 && n.actions)!;
  expect(river).toBeDefined();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/hands?hand=${hand.id}&decision=${river.sequence}`);
  const panel = page.getByLabel("自动复盘报告", { exact: true }),
    chart = panel.getByLabel("真实行动EV比较", { exact: true });
  await expect(chart).toBeVisible();
  await expect(panel.getByLabel("复盘目标", { exact: true })).toHaveValue(
    "bot",
  );
  await expect(panel.getByLabel("Bot范围匹配与筛选")).toContainText(
    "baseline-heuristic/1",
  );
  const rangePanel = panel.getByLabel("Bot范围匹配与筛选");
  const rangeToggle = rangePanel.getByText(
    `展开筛选后的实际范围（${river.botRange!.positiveCombos}组合）`,
    { exact: true },
  );
  await rangeToggle.click();
  const rangeMatrix = rangePanel.getByLabel("筛选后的13×13牌类范围", {
    exact: true,
  });
  await expect(rangeMatrix.getByRole("button")).toHaveCount(169);
  const [firstCombo, firstWeight] = Object.entries(river.botRange!.weights!)[0];
  const h = handClasses.find((h) =>
    h.combos.some((c) => canonicalCombo(c) === canonicalCombo(firstCombo)),
  )!;
  const shownCombo = h.combos.find(
    (c) => canonicalCombo(c) === canonicalCombo(firstCombo),
  )!;
  await rangeMatrix
    .getByRole("button", { name: new RegExp(`^${h.label}：保留`) })
    .click();
  const maxWeight = Math.max(...Object.values(river.botRange!.weights!));
  const totalWeight = Object.values(river.botRange!.weights!).reduce(
    (a, b) => a + b,
    0,
  );
  await expect(
    rangePanel.getByLabel(`${shownCombo} 保留权重`, { exact: true }),
  ).toHaveText(`${((firstWeight / maxWeight) * 100).toFixed(1)}%`);
  await expect(
    rangePanel.getByLabel(`${shownCombo} 本范围占比`, { exact: true }),
  ).toHaveText(`${((firstWeight / totalWeight) * 100).toFixed(1)}%`);
  await expect(chart.getByText("实际选择", { exact: true })).toBeVisible();
  await expect(chart.getByRole("listitem")).toHaveCount(river.actions!.length);
  await expect(
    chart.getByRole("radio", { name: "距最佳行动的EV差", exact: true }),
  ).toBeChecked();
  await expect(
    panel
      .locator("details")
      .filter({ has: page.getByText("模型与计算依据", { exact: true }) }),
  ).not.toHaveAttribute("open", "");
  await chart.getByRole("radio", { name: "行动EV", exact: true }).check();
  await expect(
    chart.getByRole("img", { name: /横轴范围.*零点为 行动EV为零/ }),
  ).toBeVisible();
  await chart
    .getByRole("radio", { name: "距最佳行动的EV差", exact: true })
    .check();
  mkdirSync(".artifacts/bot-review-20261129/screenshots", { recursive: true });
  await chart.screenshot({
    path: ".artifacts/bot-review-20261129/screenshots/chart-desktop.png",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await chart.screenshot({
    path: ".artifacts/bot-review-20261129/screenshots/chart-mobile.png",
  });
  await panel.getByLabel("Bot范围匹配与筛选").screenshot({
    path: ".artifacts/bot-review-20261129/screenshots/range-mobile.png",
  });
  mkdirSync(".artifacts/combo-frequency-20261129/screenshots", {
    recursive: true,
  });
  await rangePanel.screenshot({
    path: ".artifacts/combo-frequency-20261129/screenshots/actual-bot-range-mobile.png",
  });
  await rangeToggle.click();
  await panel
    .getByRole("button", { name: "图形深入研究", exact: true })
    .click();
  await expect(page).toHaveURL(/solver\/real\?session=/);
  await expect(page.getByLabel("真实结果矩阵", { exact: true })).toBeVisible();
  await page
    .getByRole("link", { name: /返回原手牌|返回复盘/, exact: true })
    .click();
  await expect(panel).toHaveAttribute("data-report-id", report!.reportId!);
  await expect(chart).toBeVisible();
  await panel
    .getByRole("navigation", { name: "复盘街道" })
    .getByRole("button", { name: /^翻牌/ })
    .click();
  await expect(chart).toHaveCount(0);
  await page.getByRole("button", { name: "研究此决策", exact: true }).click();
  await expect(page).toHaveURL(/solver\/real\?session=/);
  const unknown = page.getByText(
    /原报告采用Bot动作条件范围，当前决定尚无固定结果/,
  );
  if (!(await unknown.isVisible()))
    await page.getByText("原决策与研究笔记", { exact: true }).click();
  await expect(unknown).toBeVisible();
  const expand = page.getByRole("button", {
    name: "展开研究输入",
    exact: true,
  });
  if (await expand.isVisible()) await expand.click();
  await expect(page.getByLabel("研究起点", { exact: true })).toHaveValue(
    "flop-wide",
  );
  await expect(page.getByLabel("OOP 输入范围", { exact: true })).toHaveValue(
    "",
  );
  await page
    .getByRole("link", { name: /返回原手牌|返回复盘/, exact: true })
    .click();
  await panel
    .getByRole("navigation", { name: "复盘街道" })
    .getByRole("button", { name: /^河牌/ })
    .click();
  await expect(chart).toBeVisible();
  await panel.getByLabel("复盘目标", { exact: true }).selectOption("reference");
  await panel.getByRole("button", { name: "重新分析", exact: true }).click();
  await expect
    .poll(
      async () => {
        const r = await call<ReviewReport>(request, "game_review_report", {
          handId: hand.id,
        });
        return `${r.target}:${r.status}`;
      },
      { timeout: 90000 },
    )
    .toBe("reference:completed");
  await panel
    .getByLabel("报告版本", { exact: true })
    .selectOption(report!.reportId!);
  await expect(panel.getByLabel("复盘目标", { exact: true })).toBeDisabled();
  await expect(panel.getByLabel("复盘目标", { exact: true })).toHaveValue(
    "bot",
  );
  await expect(chart.getByRole("listitem")).toHaveCount(river.actions!.length);
});
