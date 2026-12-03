import { test, expect, type APIRequestContext } from "@playwright/test";
import { mkdirSync } from "node:fs";
import type { HandView } from "../../src/modules/play/domain";

async function call<T>(
  request: APIRequestContext,
  tool: string,
  input: Record<string, unknown> = {},
): Promise<T> {
  const s = await (await request.get("/api/analysis/session")).json();
  const r = await (
    await request.post("/api/analysis/call", {
      headers: { "X-Riverline-Session": s.token },
      data: {
        tool,
        input: {
          workspaceId: s.workspaceId,
          requestId: crypto.randomUUID(),
          expectedRevision: s.revision,
          ...input,
        },
      },
    })
  ).json();
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return r.data;
}
test("two real HU reference scenarios play, survive reload and continue on desktop/mobile", async ({
  page,
  request,
}) => {
  for (const [scenario, width] of [
    ["old-limp", 1440],
    ["new-no-rake", 390],
  ] as const) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/play");
    await expect(
      page.getByRole("heading", { name: "整手练习", exact: true }),
    ).toBeVisible();
    await page.getByLabel("行动节奏", { exact: true }).selectOption("instant");
    await page.getByLabel("桌型", { exact: true }).selectOption("2");
    const opponent = page.getByLabel("对手", { exact: true });
    if (!(await opponent.isVisible()))
      await page.getByText("位置与对手", { exact: true }).click();
    await opponent.selectOption("hu-cfr-reference/0.1");
    await expect(page.getByLabel("起始筹码", { exact: true })).toHaveValue(
      "100",
    );
    await expect(
      page
        .getByLabel("起始筹码", { exact: true })
        .locator('option[value="50"]'),
    ).toBeDisabled();
    await page.getByLabel("参考场景", { exact: true }).selectOption(scenario);
    await page.getByText("位置与对手", { exact: true }).click();
    const created = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/analysis/call") &&
        ["game_create", "game_next"].includes(r.request().postDataJSON()?.tool),
    );
    await page
      .getByRole("button", { name: /^(开始练习|下一手)$/ })
      .first()
      .click();
    const body = await (await created).json();
    expect(body.ok, JSON.stringify(body)).toBe(true);
    let hand: HandView = body.data;
    expect(hand.session!.reference!.scenarioId).toBe(scenario);
    expect(JSON.stringify(body.data)).not.toContain('"policy"');
    for (let i = 0; !hand.complete && i < 100; i++) {
      const a =
        hand.legal.find((a) => a.kind === "check") ??
        hand.legal.find((a) => a.kind === "call") ??
        hand.legal[0];
      const acted = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/analysis/call") &&
          r.request().postDataJSON()?.tool === "game_act",
      );
      await page
        .getByLabel("行动区", { exact: true })
        .getByRole("button")
        .filter({
          hasText:
            a.kind === "check" ? "过牌" : a.kind === "call" ? "跟注" : "弃牌",
        })
        .click();
      const r = await (await acted).json();
      expect(r.ok, JSON.stringify(r)).toBe(true);
      hand = r.data;
    }
    expect(hand.complete).toBe(true);
    expect(
      hand.botDecisions!.every((d) => d.executed === "hu-cfr-reference/0.1"),
    ).toBe(true);
    await expect(page.getByLabel("本手结果", { exact: true })).toBeVisible();
    await page.reload();
    if (!(await opponent.isVisible()))
      await page.getByText("位置与对手", { exact: true }).click();
    await expect(opponent).toHaveValue("hu-cfr-reference/0.1");
    await expect(page.getByLabel("参考场景", { exact: true })).toHaveValue(
      scenario,
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    mkdirSync(".artifacts/hu-reference-entry-20261203", { recursive: true });
    await page.screenshot({
      path: `.artifacts/hu-reference-entry-20261203/${width}.png`,
      fullPage: true,
    });
    await page.getByText("位置与对手", { exact: true }).click();
    const next = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/analysis/call") &&
        r.request().postDataJSON()?.tool === "game_next",
    );
    await page
      .getByRole("button", { name: "下一手", exact: true })
      .first()
      .click();
    let h: HandView = (await (await next).json()).data;
    expect(h.session!.reference).toEqual(hand.session!.reference);
    for (let i = 0; !h.complete && i < 100; i++) {
      const a =
        h.legal.find((a) => a.kind === "fold") ??
        h.legal.find((a) => a.kind === "check") ??
        h.legal[0];
      h = await call(request, "game_act", {
        handId: h.id,
        handRevision: h.revision,
        kind: a.kind,
        ...(a.kind === "raise" ? { amount: a.min } : {}),
      });
    }
    expect(h.complete).toBe(true);
  }
});
