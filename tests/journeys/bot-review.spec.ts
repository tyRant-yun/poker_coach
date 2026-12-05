import { test, expect, type APIRequestContext } from "./test";
import { mkdirSync } from "node:fs";
import type { HandView } from "../../src/modules/play/domain";
import type { ReviewReport } from "../../src/modules/play/review";
import { handClasses } from "../../src/modules/study/domain";
import { canonicalCombo } from "../../src/modules/play/strategy";
import { rangeStepLabel } from "../../src/modules/play/range-step-view";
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
  test.setTimeout(600000);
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
      { timeout: 540000 },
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
  const snapshots = river.botRange!.snapshots!;
  await expect(
    rangePanel.getByLabel("对手范围筛选路径").getByRole("button"),
  ).toHaveCount(
    snapshots.filter((snapshot) => snapshot.kind !== "board").length,
  );
  await expect(rangePanel.getByLabel("对手范围筛选路径")).not.toContainText(
    "公共牌过滤",
  );
  await rangePanel
    .getByRole("button", { name: "查看初始先验后的范围", exact: true })
    .click();
  await expect(
    rangePanel.getByText("初始先验后的实际范围（1326组合）", { exact: true }),
  ).toBeVisible();
  const early = snapshots.find((s) => s.kind === "action")!;
  await rangePanel
    .getByRole("button", {
      name: `查看${rangeStepLabel(early, hand, river.sequence, river.bigBlind ?? 100)}后的范围`,
      exact: true,
    })
    .click();
  const futureCombo = early.combos.find(
    (c) =>
      river.board.some((card) => c.includes(card)) &&
      !early.board.some((card) => c.includes(card)),
  )!;
  expect(futureCombo).toBeTruthy();
  const futureClass = handClasses.find((h) =>
    h.combos.some((c) => canonicalCombo(c) === canonicalCombo(futureCombo)),
  )!;
  const futureShown = futureClass.combos.find(
    (c) => canonicalCombo(c) === canonicalCombo(futureCombo),
  )!;
  await rangePanel
    .getByLabel("筛选后的13×13牌类范围")
    .getByRole("button", { name: new RegExp(`^${futureClass.label}：保留`) })
    .click();
  await expect(
    rangePanel.getByLabel(`${futureShown} 保留权重`, { exact: true }),
  ).toHaveText("100.0%");
  mkdirSync(".artifacts/range-timeline-20261129/screenshots", {
    recursive: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await rangePanel.screenshot({
    path: ".artifacts/range-timeline-20261129/screenshots/timeline-mobile.png",
  });
  const comparison = panel.getByLabel("双方范围权益与EV对比", { exact: true });
  await comparison.locator("summary").click();
  const rangeChart = comparison.getByRole("region", {
    name: "双方范围分布",
    exact: true,
  });
  await expect(rangeChart).toBeVisible();
  await expect(
    rangeChart.getByText("平均范围 EV", { exact: true }),
  ).toHaveCount(2);
  const expected = [];
  for (const player of [0, 1]) {
    let offset: number | null = 0;
    const rows: {
      conditionalProbability: number | null;
      equity: number | null;
      evBb: number | null;
    }[] = [];
    while (offset !== null) {
      const q: { items: typeof rows; nextOffset: number | null } = await call(
        request,
        "real_solution_query",
        {
          solutionId: river.solutionId,
          path: river.path,
          player,
          offset,
          limit: 200,
          inRangeOnly: true,
        },
      );
      rows.push(...q.items);
      offset = q.nextOffset;
    }
    const mass = rows.reduce((n, r) => n + (r.conditionalProbability ?? 0), 0);
    expected.push(
      rows.reduce(
        (n, r) => n + (r.conditionalProbability ?? 0) * (r.evBb ?? 0),
        0,
      ) / mass,
    );
  }
  for (const value of expected)
    await expect(
      rangeChart.getByText(`${value.toFixed(2)} bb`, { exact: true }).first(),
    ).toBeVisible();
  await rangeChart.getByRole("radio", { name: "EV 分布", exact: true }).check();
  const quantile = rangeChart.getByRole("slider");
  await quantile.fill("75");
  await quantile.press("ArrowRight");
  await expect(quantile).toHaveValue("75.1");
  await rangeChart.screenshot({
    path: ".artifacts/range-timeline-20261129/screenshots/curves-mobile.png",
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await comparison.locator("summary").click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  const rangeMatrix = rangePanel.getByLabel("筛选后的13×13牌类范围", {
    exact: true,
  });
  await rangePanel
    .getByRole("button", { name: "查看当前决定的最终范围", exact: true })
    .click();
  await rangeToggle.click();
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
  await comparison.locator("summary").click();
  for (const street of ["翻牌", "转牌", "河牌"]) {
    await rangeChart
      .getByRole("button", { name: `切换到${street}范围曲线`, exact: true })
      .click();
    await expect(
      rangeChart.getByLabel("曲线当前街道", { exact: true }),
    ).toHaveText(`${street} · 当前固定解节点`, { timeout: 30000 });
    await expect(comparison).toHaveAttribute("open", "");
  }
  await comparison.locator("summary").click();
  await rangeToggle.click();
  await panel
    .getByRole("button", { name: "进入研究", exact: true })
    .click();
  await expect(page).toHaveURL(/solver\/real\?session=/);
  await expect(page.getByLabel("真实结果矩阵", { exact: true })).toBeVisible();
  const workbench = page.getByLabel("固定解研究工作台", { exact: true });
  await workbench.getByRole("tab", { name: "双方范围", exact: true }).click();
  await expect(
    workbench.getByRole("region", { name: "双方范围分布", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: /返回原手牌|返回复盘/, exact: true })
    .click();
  await expect(panel).toHaveAttribute("data-report-id", report!.reportId!);
  await expect(chart).toBeVisible();
  await panel
    .getByRole("navigation", { name: "复盘街道" })
    .getByRole("button", { name: /^翻牌/ })
    .click();
  await expect(chart).toBeVisible();
  await expect(
    panel.getByText(
      "当前街多尺度局部参考；后续街过牌摊牌，不等于完整翻后GTO。",
      { exact: false },
    ),
  ).toBeVisible();
  await expect(
    panel.getByText(/当前候选下注后也未包含对手再加注/),
  ).toBeVisible();
  expect(report!.nodes.some((n) => n.street === 1 && n.actions?.length)).toBe(
    true,
  );
  expect(report!.nodes.some((n) => n.street === 2 && n.actions?.length)).toBe(
    true,
  );
  await page.getByRole("button", { name: "研究此决策", exact: true }).click();
  await expect(page).toHaveURL(/solver\/real\?session=/);
  await expect(
    page.getByLabel("固定解研究工作台", { exact: true }),
  ).toBeVisible();
  const expand = page.getByRole("button", {
    name: "调整局面与范围",
    exact: true,
  });
  if (await expand.isVisible()) await expand.click();
  await expect(page.getByLabel("研究起点", { exact: true })).toHaveValue(
    "postflop",
  );
  await page
    .getByRole("link", { name: /返回原手牌|返回复盘/, exact: true })
    .click();
  await expect(panel).toHaveAttribute("data-report-id", report!.reportId!);
  await panel
    .getByRole("navigation", { name: "复盘街道" })
    .getByRole("button", { name: /^转牌/ })
    .click();
  await expect(chart).toBeVisible();
  await panel.screenshot({
    path: ".artifacts/workbench-postflop-20261129/screenshots/turn-report-mobile.png",
  });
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

test("Training reveal appears only after the hand ends and hides again on next hand", async ({
  page,
  request,
}) => {
  let hand = await call<HandView>(request, "game_create", {
    players: 2,
    botId: "baseline-heuristic/1",
    positionMode: "fixed",
    fixedPosition: 1,
  });
  expect(hand.complete).toBe(false);
  expect(hand.trainingRevealed).toBeUndefined();
  hand = await call<HandView>(request, "game_act", {
    handId: hand.id,
    handRevision: hand.revision,
    kind: "fold",
  });
  expect(hand.complete).toBe(true);
  expect(hand.trainingRevealed!.filter((c) => c.length === 2)).toHaveLength(1);
  await page.goto(`/play?hand=${hand.id}`);
  await expect(
    page.getByLabel("Bot手后实际底牌", { exact: true }),
  ).toBeVisible();
  mkdirSync(".artifacts/range-timeline-20261129/screenshots", {
    recursive: true,
  });
  await page.getByLabel("Bot手后实际底牌", { exact: true }).screenshot({
    path: ".artifacts/range-timeline-20261129/screenshots/training-reveal.png",
  });
  await page.getByRole("button", { name: "查看本手牌桌", exact: true }).click();
  const table = page.getByLabel("当前牌桌", { exact: true });
  await expect(
    table.getByLabel("Bot手后训练秀牌", { exact: true }),
  ).toBeVisible();
  const next = await call<HandView>(request, "game_next", { handId: hand.id });
  expect(next.trainingRevealed).toBeUndefined();
  await page.goto(`/play?hand=${next.id}`);
  await expect(page.getByLabel("Bot手后实际底牌", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    table.getByLabel("Bot手后训练秀牌", { exact: true }),
  ).toHaveCount(0);
});
