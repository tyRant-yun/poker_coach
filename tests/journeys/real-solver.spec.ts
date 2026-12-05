import { test, expect } from "./test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdirSync, writeFileSync } from "node:fs";
import type { Reply } from "../../src/modules/analysis/domain";
import type {
  RealCase,
  RealSolution,
} from "../../src/modules/analysis/real-domain";
import { hash } from "../../runtime/store";

test.setTimeout(60000);
async function connect() {
  const client = new Client({ name: "real-solver-browser", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "tsx", "runtime/mcp.ts"],
      env: {
        ...process.env,
        RIVERLINE_RUNTIME:
          process.env.RIVERLINE_RUNTIME ?? "http://127.0.0.1:5174",
      },
      stderr: "pipe",
    }),
  );
  return client;
}
async function tool<T>(
  client: Client,
  name: string,
  input: Record<string, unknown> = {},
  attempt = 0,
): Promise<T> {
  const workspace = await client.callTool({
    name: "workspace_get",
    arguments: { workspaceId: "local" },
  });
  const revision = (workspace.structuredContent as Extract<Reply, { ok: true }>)
    .revision;
  const result = await client.callTool({
    name,
    arguments: {
      workspaceId: "local",
      requestId: crypto.randomUUID(),
      expectedRevision: revision,
      ...input,
    },
  });
  const reply = result.structuredContent as Reply;
  if (
    !reply.ok &&
    reply.code === "REVISION_CONFLICT" &&
    name === "workspace_import" &&
    attempt < 5
  )
    return tool<T>(client, name, input, attempt + 1);
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return (reply as Extract<Reply, { ok: true }>).data as T;
}
test.beforeEach(async () => {
  const client = await connect();
  try {
    const state = await tool<{ independent?: unknown }>(
      client,
      "workspace_get",
    );
    if (state.independent) await tool(client, "teaching_reveal");
  } finally {
    await client.close();
  }
});

for (const model of ["general", "compressed"])
  test(`${model} 每街菜单：真实混合均衡、节点切换与刷新保留`, async ({
    page,
  }) => {
    await page.goto("/solver/real");
    await page.getByLabel("研究起点", { exact: true }).selectOption(model);
    await expect(
      page.getByRole("heading", { name: "多街范围研究", exact: true }),
    ).toBeVisible();
    await page
      .getByLabel("作品名称", { exact: true })
      .fill("schema8 浏览器独立均衡");
    await page.getByText("公共牌牌码输入", { exact: true }).click();
    await page.getByLabel("公共牌", { exact: true }).fill("2c 3d 7h 9s Jc");
    await page.getByLabel("根底池 bb", { exact: true }).fill("2");
    await page.getByLabel("有效后手 bb", { exact: true }).fill("10");
    for (const street of ["翻牌", "转牌", "河牌"])
      for (const position of ["OOP", "IP"]) {
        await page
          .getByLabel(`${street} ${position} 下注`, { exact: true })
          .fill(street === "河牌" && position === "OOP" ? "50%" : "");
        await page
          .getByLabel(`${street} ${position} 加注`, { exact: true })
          .fill("");
      }
    await page.getByText("范围文本输入", { exact: true }).click();
    await page
      .getByLabel("OOP 输入范围", { exact: true })
      .fill("AcAd:100\nQcQd:50");
    await page.getByLabel("IP 输入范围", { exact: true }).fill("KcKd:100");
    await page.getByText("分步保存与计算", { exact: true }).click();
    await page
      .getByRole("button", { name: "保存局面与范围", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText(
      "局面与范围版本已保存",
    );
    await page
      .getByRole("button", { name: "固定规格并预检", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("原生引擎预检通过");
    await page
      .getByRole("button", { name: "运行真实分析", exact: true })
      .click();
    await expect(
      page.getByText("执行完成", { exact: true }).first(),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "打开真实解", exact: true })
      .first()
      .click();
    await expect(
      page.getByRole("heading", { name: "全范围与 Hero", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "下注至 1 bb · 50%底池", exact: true })
      .click();
    await expect(page.getByText(/IP 行动/).first()).toBeVisible();
    await expect(
      page.getByText("研究位置已保存", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("研究起点", { exact: true })).toHaveValue(
      model,
    );
    await expect(page.getByLabel("河牌 OOP 下注", { exact: true })).toHaveValue(
      "50%",
    );
    await expect(page.getByText(/IP 行动/).first()).toBeVisible();
  });

test("R2 HU: new ranges and nonfixture input → real solve → Hero/full range → derive → refresh and export", async ({
  page,
}) => {
  const name = `真实旅程 ${Date.now()}`;
  await page.goto("/solver/real");
  await expect(
    page.getByRole("heading", { name: "河牌研究", exact: true }),
  ).toBeVisible();
  await page.getByLabel("作品名称", { exact: true }).fill(name);
  await page.getByText("公共牌牌码输入", { exact: true }).click();
  await page.getByText("范围文本输入", { exact: true }).click();
  await page.getByLabel("根底池 bb", { exact: true }).fill("12.34");
  await page.getByLabel("有效后手 bb", { exact: true }).fill("20");
  await page.getByText("行动树设置", { exact: true }).click();
  await page.getByLabel("河牌树模型", { exact: true }).selectOption("simple");
  await page.getByLabel("下注百分比", { exact: true }).fill("50");
  if (
    !(await page
      .getByRole("button", { name: "保存局面与范围", exact: true })
      .isVisible())
  )
    await page.getByText("分步保存与计算", { exact: true }).click();
  await page
    .getByRole("button", { name: "保存局面与范围", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("局面与范围版本已保存");
  await page.getByRole("button", { name: "固定规格并预检" }).click();
  await expect(page.getByRole("status")).toContainText("原生引擎预检通过");
  await page.getByRole("button", { name: "运行真实分析", exact: true }).click();
  await expect(
    page.getByText("执行完成", { exact: true }).first(),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "打开真实解", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "全范围与 Hero", exact: true }),
  ).toBeVisible();
  await expect(page.locator('button[title*="条件占比"]')).toHaveCount(169);
  await page.getByText("Hero牌码输入", { exact: true }).click();
  await page.getByLabel("Hero 具体组合", { exact: true }).fill("AcAd");
  await expect(page.getByText(/权益 100\.0%/).first()).toBeVisible();
  await page
    .getByRole("button", { name: "下注至 6.17 bb · 50%底池", exact: true })
    .click();
  await expect(page.getByText(/IP 行动/).first()).toBeVisible();
  await page.getByRole("button", { name: "IP", exact: true }).click();
  await page.getByLabel("Hero 具体组合", { exact: true }).fill("KhKd");
  await page.getByText("组合明细与派生范围", { exact: true }).click();
  await page.getByRole("button", { name: "保存跟注后的范围" }).click();
  await expect(page.getByRole("status")).toContainText("来源与原解保留");
  const url = page.url();
  await page.reload();
  await expect(page.getByLabel("作品名称", { exact: true })).toHaveValue(name);
  await page
    .getByRole("button", { name: "打开真实解", exact: true })
    .first()
    .click();
  await expect(page.locator('button[title*="条件占比"]')).toHaveCount(169);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出研究", exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("riverline-analysis-backup.json");
  mkdirSync(".artifacts/solver/r2", { recursive: true });
  await page.screenshot({
    path: ".artifacts/solver/r2/real-river-desktop.png",
    fullPage: true,
  });
  const client = await connect();
  try {
    const state = await tool<{
      cases: RealCase[];
      solutions: { ref: { id: string } }[];
    }>(client, "real_workspace_get");
    const c = state.cases.find((c) => c.name === name)!;
    expect(c.pot).toBe(1234);
    const solution = await tool<RealSolution>(client, "real_solution_load", {
      solutionId: state.solutions.at(-1)!.ref.id,
    });
    writeFileSync(
      ".artifacts/solver/r2/journey-evidence.json",
      JSON.stringify(
        {
          url,
          case: c.ref,
          solution: solution.ref,
          spec: solution.spec,
          engineCommit: solution.engineCommit,
          binaryHash: solution.binaryHash,
          native: solution.native,
          tests: [
            "real-input",
            "hero",
            "169-matrix",
            "derived-range",
            "refresh",
            "backup",
          ],
        },
        null,
        2,
      ),
    );
  } finally {
    await client.close();
  }
});

test("Matrix opens exact combo frequencies and percentage trees include native overbets", async ({
  page,
}) => {
  await page.goto("/solver/real");
  await page.getByRole("button", { name: "多尺寸与加注", exact: true }).click();
  await page
    .getByLabel("作品名称", { exact: true })
    .fill(`百分比与花色 ${Date.now()}`);
  await page.getByLabel("有效后手 bb", { exact: true }).fill("50");
  await page.getByText("范围文本输入", { exact: true }).click();
  await page
    .getByLabel("OOP 输入范围", { exact: true })
    .fill("AcAd:100\nAhAs:50");
  await page
    .getByLabel("IP 输入范围", { exact: true })
    .fill("KhKd:100\n8c8d:100");
  await page.getByText("行动树设置", { exact: true }).click();
  await page
    .getByRole("button", {
      name: "填入底池多尺度（含125% / 150% / 200%）",
      exact: true,
    })
    .click();
  await expect(page.getByLabel("下注与加注路径", { exact: true })).toHaveValue(
    /下注 150%/,
  );
  await page
    .getByLabel("下注与加注路径", { exact: true })
    .fill(
      "下注 50%\n下注 125%\n下注 150%\n下注 200%\n下注 50% > 加注 75%\n过牌 > 下注 150%",
    );
  await page.getByRole("button", { name: "开始分析", exact: true }).click();
  const matrix = page.getByLabel("真实结果矩阵", { exact: true });
  await expect(matrix).toBeVisible();
  const nodeActions = page.getByRole("group", {
    name: "当前节点行动",
    exact: true,
  });
  for (const [amount, pct] of [
    [12.5, 125],
    [15, 150],
    [20, 200],
  ])
    await expect(
      nodeActions.getByRole("button", {
        name: `下注至 ${amount} bb · ${pct}%底池`,
        exact: true,
      }),
    ).toBeVisible();
  const aa = matrix.getByRole("button", { name: "AA", exact: true });
  const wagerColors = await page
    .getByLabel("当前范围行动分布", { exact: true })
    .locator("span")
    .evaluateAll((spans) =>
      spans.flatMap((span) => {
        const swatch = span.querySelector("i"),
          amount = /下注至 ([\d.]+) bb/.exec(span.textContent ?? "");
        if (!swatch || !amount) return [];
        const rgb = getComputedStyle(swatch)
          .backgroundColor.match(/\d+/g)!
          .map(Number);
        return [{ amount: Number(amount[1]), rgb }];
      }),
    );
  wagerColors.sort((a, b) => a.amount - b.amount);
  expect(wagerColors.length).toBeGreaterThanOrEqual(4);
  for (let i = 1; i < wagerColors.length; i++) {
    expect(
      wagerColors[i].rgb.reduce((a, b) => a + b, 0),
      "larger wagers must be darker without colour cycling",
    ).toBeLessThan(wagerColors[i - 1].rgb.reduce((a, b) => a + b, 0));
  }
  await expect(aa.locator("span")).toHaveCSS("color", "rgb(23, 63, 87)");
  await aa.click();
  const workbench = page.getByLabel("固定解研究工作台", { exact: true });
  const details = workbench.getByLabel("具体组合明细", { exact: true });
  const combo = details.getByRole("article", {
    name: "AdAc 组合频率",
    exact: true,
  });
  await expect(
    combo.getByRole("button", { name: "查看此组合EV", exact: true }),
  ).toBeVisible();
  await expect(details.getByRole("article")).toHaveCount(6);
  await expect(
    details.getByRole("article", { name: "AsAd 组合频率", exact: true }),
  ).toContainText("不在输入范围中");
  await expect(combo).toContainText("150%底池");
  const client = await connect();
  try {
    const state = await tool<{ solutions: { ref: { id: string } }[] }>(
      client,
      "real_workspace_get",
    );
    const q = await tool<{
      node: { actions: string[] };
      items: { allocation: number[] }[];
    }>(client, "real_solution_query", {
      solutionId: state.solutions.at(-1)!.ref.id,
      player: 0,
      combos: ["AcAd"],
    });
    for (const f of q.items[0].allocation)
      await expect(
        combo.getByText(`${(f * 100).toFixed(1)}%`, { exact: true }).first(),
      ).toBeVisible();
  } finally {
    await client.close();
  }
  mkdirSync(".artifacts/workbench-postflop-20261129/screenshots", {
    recursive: true,
  });
  await workbench.screenshot({
    path: ".artifacts/workbench-postflop-20261129/screenshots/strategy-desktop.png",
  });
  await combo
    .getByRole("button", { name: "查看此组合EV", exact: true })
    .click();
  await expect(page.getByLabel("Hero行动EV图", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Hero 具体组合", { exact: true })).toHaveValue(
    "AdAc",
  );
  await matrix.getByRole("button", { name: "JJ", exact: true }).click();
  await expect(
    details.getByRole("article", { name: "JsJc 组合频率", exact: true }),
  ).toContainText("与公共牌冲突");
  await workbench.getByRole("tab", { name: "双方范围", exact: true }).click();
  const ranges = workbench.getByRole("tabpanel", {
    name: "双方范围",
    exact: true,
  });
  const chart = ranges.getByRole("region", {
    name: "双方范围分布",
    exact: true,
  });
  await expect(chart).toBeVisible();
  const means = await chart.innerText();
  await ranges.getByRole("button", { name: "75–100%", exact: true }).click();
  await expect(chart).toHaveText(means, { useInnerText: true });
  await expect(
    ranges.getByLabel("OOP范围矩阵", { exact: true }).getByRole("button"),
  ).toHaveCount(169);
  await expect(
    ranges.getByLabel("IP范围矩阵", { exact: true }).getByRole("button"),
  ).toHaveCount(169);
  await ranges.screenshot({
    path: ".artifacts/workbench-postflop-20261129/screenshots/ranges-desktop.png",
  });
  await workbench.getByRole("tab", { name: "动作构成", exact: true }).click();
  const composition = workbench.getByRole("tabpanel", {
    name: "动作构成",
    exact: true,
  });
  await expect(composition.getByRole("table")).toBeVisible();
  await expect(
    composition.getByRole("columnheader", { name: /该类选择动作概率/ }),
  ).toBeVisible();
  await composition.getByRole("checkbox").first().uncheck();
  await page.setViewportSize({ width: 390, height: 844 });
  await composition.screenshot({
    path: ".artifacts/workbench-postflop-20261129/screenshots/composition-mobile.png",
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await workbench.getByRole("tab", { name: "策略", exact: true }).click();
  await aa.click();
  await expect(combo).toBeVisible();
  await workbench.screenshot({
    path: ".artifacts/workbench-postflop-20261129/screenshots/strategy-mobile.png",
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await nodeActions
    .getByRole("button", { name: "下注至 5 bb · 50%底池", exact: true })
    .click();
  await expect(
    nodeActions.getByRole("button", {
      name: "加注至 20 bb · 75%跟注后底池",
      exact: true,
    }),
  ).toBeVisible();
});

test("Range curves identify flop, turn and river from the queried node and render hole cards", async ({
  page,
}) => {
  await page.goto("/solver/real");
  await page.getByLabel("研究起点", { exact: true }).selectOption("flop");
  await page.getByText("公共牌牌码输入", { exact: true }).click();
  await page.getByLabel("公共牌", { exact: true }).fill("2s 3h 4d");
  await page.getByText("范围文本输入", { exact: true }).click();
  await page.getByLabel("OOP 输入范围", { exact: true }).fill("AcAd:100");
  await page.getByLabel("IP 输入范围", { exact: true }).fill("KhKd:100");
  for (const street of ["翻牌", "转牌", "河牌"])
    for (const player of ["OOP", "IP"])
      await page
        .getByLabel(`${street} ${player} 下注 bb`, { exact: true })
        .fill("0");
  await page.getByRole("button", { name: "开始分析", exact: true }).click();
  const chart = page.getByRole("region", { name: "双方范围分布", exact: true });
  const actions = page.getByRole("group", {
    name: "当前节点行动",
    exact: true,
  });
  async function inspect(street: string, board: string[]) {
    await page.getByRole("tab", { name: "双方范围", exact: true }).click();
    await expect(chart.getByLabel("曲线当前街道", { exact: true })).toHaveText(
      `${street} · 当前固定解节点`,
    );
    const context = chart.getByLabel("曲线公共牌与街道", { exact: true });
    await expect(context.locator("[data-suit]")).toHaveCount(board.length);
    for (const card of board)
      await expect(context.getByLabel(card, { exact: true })).toBeVisible();
    await expect(context.locator('[aria-current="step"]')).toContainText(
      street,
    );
    const combo = chart.getByLabel(/^OOP 分位手牌 (AcAd|AdAc)$/);
    await expect(combo.locator("[data-suit]")).toHaveCount(2);
    await expect(combo.getByLabel("Ac", { exact: true })).toBeVisible();
    await expect(combo.getByLabel("Ad", { exact: true })).toBeVisible();
  }
  await inspect("翻牌", ["2s", "3h", "4d"]);
  const meanEquity = () => chart.locator("dl").first().locator("dd").first();
  const flopEquity = await meanEquity().innerText();
  expect(Number.parseFloat(flopEquity)).toBeGreaterThan(50);
  expect(Number.parseFloat(flopEquity)).toBeLessThan(100);
  for (const [street, card, board] of [
    ["转牌", "5c", ["2s", "3h", "4d", "5c"]],
    ["河牌", "9s", ["2s", "3h", "4d", "5c", "9s"]],
  ] as const) {
    for (let i = 0; i < 2; i++)
      await actions.getByRole("button", { name: "过牌", exact: true }).click();
    await page
      .getByRole("button", { name: `${street} ${card}`, exact: true })
      .click();
    await inspect(street, [...board]);
  }
  await expect(meanEquity()).toHaveText("100.0%");
  expect(await meanEquity().innerText()).not.toBe(flopEquity);
  await chart
    .getByRole("button", { name: "切换到翻牌范围曲线", exact: true })
    .click();
  await expect(
    page.getByRole("tab", { name: "双方范围", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await inspect("翻牌", ["2s", "3h", "4d"]);
  expect(Number.parseFloat(await meanEquity().innerText())).toBeLessThan(100);
  await chart
    .getByRole("button", { name: "切换到转牌范围曲线", exact: true })
    .click();
  await inspect("转牌", ["2s", "3h", "4d", "5c"]);
  await chart
    .getByRole("button", { name: "切换到河牌范围曲线", exact: true })
    .click();
  await inspect("河牌", ["2s", "3h", "4d", "5c", "9s"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(chart.getByLabel("曲线当前街道", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  mkdirSync(".artifacts/equity-streets", { recursive: true });
  await chart.screenshot({
    path: ".artifacts/equity-streets/river-mobile.png",
  });
});

test("R2 dual entry: UI → MCP revision → UI takeover, and concurrent edits preserve draft", async ({
  page,
}) => {
  const name = `双入口 ${Date.now()}`;
  await page.goto("/solver/real");
  await page.getByLabel("作品名称", { exact: true }).fill(name);
  if (
    !(await page
      .getByRole("button", { name: "保存局面与范围", exact: true })
      .isVisible())
  )
    await page.getByText("分步保存与计算", { exact: true }).click();
  await page
    .getByRole("button", { name: "保存局面与范围", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("已保存");
  const client = await connect();
  try {
    const state = await tool<{ cases: RealCase[] }>(
        client,
        "real_workspace_get",
      ),
      c = state.cases.find((c) => c.name === name)!;
    expect(c).toBeTruthy();
    await tool(client, "real_case_revise", {
      caseId: c.ref.id,
      name: `MCP ${name}`,
      pot: 1400,
    });
    await expect(page.getByLabel("作品名称", { exact: true })).toHaveValue(
      `MCP ${name}`,
    );
    await expect(page.getByLabel("根底池 bb", { exact: true })).toHaveValue(
      "14",
    );
    await page.getByLabel("作品名称", { exact: true }).fill(`UI ${name}`);
    if (
      !(await page
        .getByRole("button", { name: "保存局面与范围", exact: true })
        .isVisible())
    )
      await page.getByText("分步保存与计算", { exact: true }).click();
    await page
      .getByRole("button", { name: "保存局面与范围", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("版本已保存");
    expect(
      (
        await tool<{ cases: RealCase[] }>(client, "real_workspace_get")
      ).cases.find((x) => x.ref.id === c.ref.id)!.name,
    ).toBe(`UI ${name}`);
    await page.getByLabel("作品名称", { exact: true }).fill("保留本地草稿");
    await tool(client, "real_case_revise", {
      caseId: c.ref.id,
      name: "MCP 并发新版本",
    });
    await expect(page.getByText(/当前草稿保留/)).toBeVisible();
    if (
      !(await page
        .getByRole("button", { name: "保存局面与范围", exact: true })
        .isVisible())
    )
      await page.getByText("分步保存与计算", { exact: true }).click();
    await page
      .getByRole("button", { name: "保存局面与范围", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("REVISION_CONFLICT");
    await expect(page.getByLabel("作品名称", { exact: true })).toHaveValue(
      "保留本地草稿",
    );
    await page
      .getByRole("button", { name: "接收最新版本", exact: true })
      .click();
    await expect(page.getByLabel("作品名称", { exact: true })).toHaveValue(
      "MCP 并发新版本",
    );
  } finally {
    await client.close();
  }
});

test("R2 exceptions: unsupported board is preserved, and independent mode blocks real UI/MCP", async ({
  page,
}) => {
  await page.goto("/solver/real");
  await page.getByLabel("根底池 bb", { exact: true }).fill("0.29");
  await page
    .getByLabel("作品名称", { exact: true })
    .fill(`未覆盖 ${Date.now()}`);
  await page.getByText("公共牌牌码输入", { exact: true }).click();
  await page.getByLabel("公共牌", { exact: true }).fill("2c 2c 7h 9s Jc");
  if (
    !(await page
      .getByRole("button", { name: "保存局面与范围", exact: true })
      .isVisible())
  )
    await page.getByText("分步保存与计算", { exact: true }).click();
  await page
    .getByRole("button", { name: "保存局面与范围", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("版本已保存");
  await page
    .getByRole("button", { name: "固定规格并预检", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("未支持");
  await expect(page.getByLabel("公共牌", { exact: true })).toHaveValue(
    "2c 2c 7h 9s Jc",
  );
  await page.getByRole("button", { name: "运行真实分析", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("UNSUPPORTED_INPUT");
  const client = await connect();
  try {
    await tool(client, "teaching_begin");
    await expect(
      page.getByRole("heading", { name: "独立作答进行中" }),
    ).toBeVisible();
    await expect(page.getByLabel("OOP 输入范围", { exact: true })).toHaveCount(
      0,
    );
    const denied = await client.callTool({
      name: "real_solution_query",
      arguments: { workspaceId: "local", solutionId: "unavailable" },
    });
    expect(
      (denied.structuredContent as Extract<Reply, { ok: false }>).code,
    ).toBe("INFORMATION_RESTRICTED");
  } finally {
    await tool(client, "teaching_reveal");
    await client.close();
  }
});

test("R2 restore: MCP restores the shared workspace, clears removed result context and preserves UI draft", async ({
  page,
}) => {
  const client = await connect();
  try {
    const backup = await tool<{ ref: { id: string }; pages: number }>(
        client,
        "workspace_export",
      ),
      chunks: Buffer[] = [];
    for (let i = 0; i < backup.pages; i++) {
      const part = await tool<{ data: string }>(client, "artifact_page", {
        artifactId: backup.ref.id,
        page: i,
      });
      chunks.push(Buffer.from(part.data, "base64"));
    }
    const snapshot = JSON.parse(Buffer.concat(chunks).toString());
    await page.goto("/solver/real");
    const name = `恢复后保留草稿 ${Date.now()}`;
    await page.getByLabel("作品名称", { exact: true }).fill(name);
    if (
      !(await page
        .getByRole("button", { name: "保存局面与范围", exact: true })
        .isVisible())
    )
      await page.getByText("分步保存与计算", { exact: true }).click();
    await page
      .getByRole("button", { name: "保存局面与范围", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("版本已保存");
    const solutions = await tool<{ solutions: { ref: { id: string } }[] }>(
      client,
      "real_workspace_get",
    );
    if (solutions.solutions.length) {
      await page
        .getByRole("button", { name: /固定解 ·/ })
        .first()
        .click();
      await expect(
        page.getByRole("heading", { name: "全范围与 Hero", exact: true }),
      ).toBeVisible();
    }
    const archive = Buffer.from(JSON.stringify(snapshot));
    const session = await tool<{ ref: { id: string } }>(
      client,
      "workspace_import",
      { backup: { phase: "begin", checksum: hash(archive) } },
    );
    for (let at = 0; at < archive.length; at += 65536)
      await tool(client, "workspace_import", {
        backup: {
          phase: "chunk",
          id: session.ref.id,
          data: archive.subarray(at, at + 65536).toString("base64"),
        },
      });
    await tool(client, "workspace_import", {
      backup: { phase: "commit", id: session.ref.id },
    });
    await expect(page.getByRole("status")).toContainText("草稿保留，可另存");
    await expect(
      page.getByRole("heading", { name: "全范围与 Hero", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByLabel("作品名称", { exact: true })).toHaveValue(
      name,
    );
    await expect(
      page.getByRole("button", { name: "固定规格并预检", exact: true }),
    ).toBeDisabled();
  } finally {
    await client.close();
  }
});
