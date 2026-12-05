import { test, expect } from "./test";
import type { HandView } from "../../src/modules/play/domain.ts";

test("双方行动复盘：街道计数、Bot直达与Hero切换读取各自的行动前状态", async ({
  page,
  request,
}) => {
  test.setTimeout(180000);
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
  const h = hand!,
    bot = h.events.findIndex((e) => e.street === 1 && e.actor !== h.hero),
    hero = h.events.findIndex((e) => e.street === 1 && e.actor === h.hero);
  await page.goto(`/hands?hand=${h.id}&decision=${bot}`);
  const panel = page.getByLabel("自动复盘报告", { exact: true }),
    detail = panel.getByLabel("所选行动分析", { exact: true });
  await expect(
    page.getByRole("heading", { name: "全手行动", exact: true }),
  ).toBeVisible();
  await expect(detail).toContainText(`Bot · 行动 ${bot + 1}`, {
    timeout: 30000,
  });
  const streets = panel.getByRole("navigation", { name: "复盘街道" });
  for (const [i, name] of ["翻前", "翻牌", "转牌", "河牌"].entries()) {
    await expect(
      streets.getByRole("button", { name: new RegExp(`^${name}`) }),
    ).toContainText(`${h.events.filter((e) => e.street === i).length} 次行动`);
  }
  await expect(
    panel.getByRole("button", { name: new RegExp(`^Bot · 行动 ${bot + 1} ·`) }),
  ).toHaveAttribute("aria-pressed", "true");
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/analysis/call") &&
      r.request().postDataJSON()?.tool === "game_review" &&
      r.request().postDataJSON()?.input.decision === hero,
  );
  await panel
    .getByRole("button", { name: new RegExp(`^Hero · 行动 ${hero + 1} ·`) })
    .click();
  const selected = await (await response).json();
  expect(selected.ok).toBe(true);
  expect(selected.data.events.length).toBe(hero);
  expect(selected.data.heroCards).toEqual(h.heroCards);
  await expect(detail).toContainText(`Hero · 行动 ${hero + 1}`);
  await page.reload();
  await expect(detail).toContainText(`Hero · 行动 ${hero + 1}`, {
    timeout: 30000,
  });
  await expect(panel).not.toContainText("固定表对照");
});
