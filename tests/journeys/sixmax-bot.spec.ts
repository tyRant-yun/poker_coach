import { huSngReferenceId } from "../../src/modules/play/seating";
import { test, expect, type APIRequestContext } from "./test";
import { mkdirSync } from "node:fs";
import type { HandView } from "../../src/modules/play/domain";

async function call<T>(
  request: APIRequestContext,
  tool: string,
  input: Record<string, unknown> = {},
): Promise<T> {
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
  return r.data;
}
test("sixmax candidate plays through the desktop/mobile UI, persists and switches safely back to HU", async ({
  page,
  request,
}) => {
  test.setTimeout(120000);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/play");
    await expect(
      page.getByRole("heading", { name: "整手练习", exact: true }),
    ).toBeVisible();
    await page.getByLabel("行动节奏", { exact: true }).selectOption("instant");
    await page.getByLabel("桌型", { exact: true }).selectOption("6");
    await page.getByText("位置与对手", { exact: true }).click();
    await page.getByLabel("位置安排", { exact: true }).selectOption("fixed");
    await page.getByLabel("Hero位置", { exact: true }).selectOption("1");
    await page
      .getByLabel("对手", { exact: true })
      .selectOption("sixmax-reference/0.2");
    await expect(page.getByText(/六人0.2限100BB无抽水/)).toBeVisible();
    await page.getByText("位置与对手", { exact: true }).click();
    const created = page.waitForResponse(
      async (r) =>
        r.url().endsWith("/api/analysis/call") &&
        r.request().method() === "POST" &&
        ["game_create", "game_next"].includes(
          r.request().postDataJSON()?.tool,
        ) &&
        (await r.json()).ok,
    );
    await page
      .getByRole("button", { name: /^(开始练习|下一手)$/ })
      .first()
      .click();
    let hand: HandView = (await (await created).json()).data;
    expect(hand.session!.botId).toBe("sixmax-reference/0.2");
    await page.reload();
    await expect(page.getByLabel("起始筹码", { exact: true })).toHaveValue(
      "100",
    );
    for (let i = 0; !hand.complete && i < 100; i++) {
      const a =
        hand.legal.find((a) => a.kind === "check") ??
        hand.legal.find((a) => a.kind === "call") ??
        hand.legal[0];
      const acted = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/analysis/call") &&
          r.request().method() === "POST" &&
          r.request().postDataJSON()?.tool === "game_act",
      );
      const buttons = page
        .getByLabel("行动区", { exact: true })
        .getByRole("button");
      await buttons
        .filter({
          hasText:
            a.kind === "check" ? "过牌" : a.kind === "call" ? "跟注" : "弃牌",
        })
        .click();
      const response = await (await acted).json();
      expect(response.ok, JSON.stringify(response)).toBe(true);
      hand = response.data;
    }
    expect(hand.complete).toBe(true);
    expect(hand.botDecisions!.length).toBeGreaterThan(0);
    expect(
      hand.botDecisions!.every((d) => d.executed === "sixmax-reference/0.2"),
    ).toBe(true);
    await expect(page.getByLabel("本手结果", { exact: true })).toBeVisible();
    const nextResponse = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/analysis/call") &&
        r.request().method() === "POST" &&
        r.request().postDataJSON()?.tool === "game_next",
    );
    await page
      .getByRole("button", { name: "下一手", exact: true })
      .first()
      .click();
    hand = (await (await nextResponse).json()).data;
    expect(hand.session!.botId).toBe("sixmax-reference/0.2");
    for (let i = 0; !hand.complete && i < 100; i++) {
      const a = hand.legal.find((a) => a.kind === "fold") ?? hand.legal[0];
      hand = await call(request, "game_act", {
        handId: hand.id,
        handRevision: hand.revision,
        kind: a.kind,
        ...(a.kind === "raise" ? { amount: a.min } : {}),
      });
    }
    await page.reload();
    if (await page.getByText("位置与对手", { exact: true }).isVisible()) {
      const opponent = page.getByLabel("对手", { exact: true });
      if (!(await opponent.isVisible()))
        await page.getByText("位置与对手", { exact: true }).click();
      await expect(opponent).toHaveValue("sixmax-reference/0.2");
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      mkdirSync(".artifacts/sixmax-integration-20261128", { recursive: true });
      await page.screenshot({
        path: `.artifacts/sixmax-integration-20261128/${width}.png`,
        fullPage: true,
      });
      await page.getByLabel("桌型", { exact: true }).selectOption("2");
      await expect(opponent).toHaveValue(huSngReferenceId);
      await expect(
        opponent.locator('option[value="sixmax-reference/0.2"]'),
      ).toHaveCount(0);
    }
  }
});
