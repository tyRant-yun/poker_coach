import { referenceSkip } from "../helpers/reference-requirements";
import { test, expect } from "./test";
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

test("H05 actual full-range report opens the same three-street solution, survives refresh and returns to the original decision on desktop/mobile", async ({
  page,
  request,
}) => {
  const directory = process.env.RIVERLINE_H05_DIRECTORY;
  const missingReference = referenceSkip("RIVERLINE_H05_DIRECTORY");
  test.skip(!!missingReference, missingReference || undefined);
  test.setTimeout(240000);
  const receipt = JSON.parse(
    readFileSync(join(directory!, "auto-review-acceptance.json"), "utf8"),
  );
  const call = async (tool: string, input: Record<string, unknown> = {}) => {
    const session = await (await request.get("/api/analysis/session")).json();
    const reply = await (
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
    expect(reply.ok, JSON.stringify(reply)).toBe(true);
    return reply.data;
  };
  for (const [width, decision] of [
    [1440, 2],
    [390, 6],
  ]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`/hands?hand=${receipt.handId}&decision=${decision}`);
    const panel = page.getByLabel("自动复盘报告", { exact: true });
    await expect(panel).toBeVisible();
    await expect(panel.getByText("图形深入研究", { exact: true })).toBeVisible({
      timeout: 20000,
    });
    const before = await call("game_review", {
      handId: receipt.handId,
      decision,
    });
    await panel
      .getByRole("button", { name: "图形深入研究", exact: true })
      .click();
    await expect(page).toHaveURL(/solver\/real\?session=/);
    await expect(page.getByLabel("真实结果矩阵", { exact: true })).toBeVisible({
      timeout: 60000,
    });
    await expect(page.getByLabel("Hero行动EV图", { exact: true })).toBeVisible({
      timeout: 60000,
    });
    await page
      .getByRole("button", { name: "展开研究输入", exact: true })
      .click();
    await expect(
      page.getByRole("combobox", { name: "研究起点", exact: true }),
    ).toHaveValue("flop-wide");
    await expect(page.getByLabel("Hero 具体组合", { exact: true })).toHaveValue(
      before.heroCards.join(""),
    );
    if (decision === 6) {
      const navigation = page.getByRole("navigation", { name: "研究行动路径" });
      await expect(navigation).toContainText("转牌 3s");
      await expect(navigation).toContainText("河牌 4s");
      await navigation.getByRole("button", { name: /转牌 3s/ }).click();
      await expect(
        page.getByLabel("Hero行动EV图", { exact: true }),
      ).toBeVisible({ timeout: 60000 });
      const actions = page.getByRole("group", { name: "当前节点行动" });
      await actions.getByRole("button", { name: "过牌", exact: true }).click();
      await expect(page.getByText(/IP 行动.*底池/)).toBeVisible({
        timeout: 60000,
      });
      await actions.getByRole("button", { name: "过牌", exact: true }).click();
      await expect(page.getByLabel("合法河牌", { exact: true })).toBeVisible({
        timeout: 60000,
      });
      await page.getByRole("button", { name: "河牌 4s", exact: true }).click();
      await expect(
        page.getByLabel("Hero行动EV图", { exact: true }),
      ).toBeVisible({ timeout: 60000 });
    }
    const view = await call("real_browse_get", {
      solutionId: receipt.measurements[0].solutionId,
    });
    expect(view.turnPath).toEqual(
      receipt.measurements.find((n: any) => n.sequence === decision).turnPath,
    );
    await expect(
      page.getByLabel("研究位置保存状态", { exact: true }),
    ).toContainText("已保存");
    await page.reload();
    await expect(page.getByLabel("真实结果矩阵", { exact: true })).toBeVisible({
      timeout: 60000,
    });
    await page.getByRole("link", { name: "返回复盘", exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp(`hand=${receipt.handId}.*decision=${decision}`),
    );
    const returned = await call("game_review", {
      handId: receipt.handId,
      decision,
    });
    expect(returned).toEqual(before);
    await expect(page.getByLabel("报告版本", { exact: true })).toBeVisible();
    await page
      .getByLabel("报告版本", { exact: true })
      .selectOption(receipt.reportId);
    await expect(panel.getByText(/来源：HU 100BB/)).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(
      (await panel.getByText("报告版本", { exact: true }).boundingBox())!
        .height,
    ).toBeLessThan(30);
    mkdirSync(".artifacts/hu-h05-browser", { recursive: true });
    await page.screenshot({
      path: `.artifacts/hu-h05-browser/${width}.png`,
      fullPage: true,
    });
  }
});
