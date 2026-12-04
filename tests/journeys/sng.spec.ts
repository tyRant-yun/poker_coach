import { test, expect } from "./test";
import { mkdirSync } from "node:fs";
import type { HandView } from "../../src/modules/play/domain";

test("HU SNG: UI carries chips for eleven hands, raises blinds, restores on mobile and starts a separate match", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/play");
  await page.getByLabel("行动节奏", { exact: true }).selectOption("instant");
  await page.getByLabel("对局模式", { exact: true }).selectOption("sng");
  await expect(
    page.getByRole("heading", { name: "单挑 SNG", exact: true }),
  ).toBeVisible();
  const requestResult = (tool: string) =>
    page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/analysis/call") &&
        r.request().postDataJSON()?.tool === tool,
    );
  const created = requestResult("game_create");
  await page.getByRole("button", { name: "开始 SNG", exact: true }).click();
  const first = await (await created).json();
  expect(first.ok).toBe(true);
  let hand: HandView = first.data;
  const session = hand.session!.sessionId;
  const progress = page.getByLabel("SNG 比赛进度", { exact: true });
  for (let n = 1; n <= 11; n++) {
    await expect(progress).toContainText(`本场第 ${n} 手`);
    expect(hand.sng!.bigBlind).toBe(n <= 10 ? 100 : 150);
    if (n === 11) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
      await expect(page.getByLabel("对局模式", { exact: true })).toHaveValue(
        "sng",
      );
      await expect(progress).toContainText("第 2 级");
      await expect(progress).toContainText("盲注 75/150 筹码");
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      mkdirSync(".artifacts/sng-20261203-browser", { recursive: true });
      await page.screenshot({
        path: ".artifacts/sng-20261203-browser/mobile-level2.png",
        fullPage: true,
      });
      await expect(page.getByLabel("下注单位", { exact: true })).toHaveValue(
        "bb",
      );
      await page.getByLabel("下注单位", { exact: true }).selectOption("chips");
      await expect(
        page.getByLabel("下注/加注至筹码", { exact: true }),
      ).toBeVisible();
      await page.getByLabel("下注单位", { exact: true }).selectOption("bb");
      await page.getByLabel("下注/加注至 bb", { exact: true }).fill("2");
      const raised = requestResult("game_act");
      await page
        .getByRole("button", { name: "下注/加注", exact: true })
        .click();
      const raisedReply = await (await raised).json();
      expect(raisedReply.ok, JSON.stringify(raisedReply)).toBe(true);
      hand = raisedReply.data;
      expect(
        hand.events.find((e) => e.actor === hand.hero && e.kind === "raise")
          ?.amount,
      ).toBe(300);
    }
    for (let a = 0; !hand.complete && a < 80; a++) {
      const action =
        hand.legal.find((a) => a.kind === "fold") ??
        hand.legal.find((a) => a.kind === "check" || a.kind === "call")!;
      const acted = requestResult("game_act");
      await page
        .getByLabel("行动区", { exact: true })
        .getByRole("button", {
          name:
            action.kind === "fold"
              ? /^弃牌/
              : action.kind === "check"
                ? /^过牌/
                : /^跟注/,
        })
        .first()
        .click();
      const reply = await (await acted).json();
      expect(reply.ok, JSON.stringify(reply)).toBe(true);
      hand = reply.data;
    }
    expect(hand.complete).toBe(true);
    expect(hand.stacks.reduce((a, b) => a + b, 0)).toBe(20000);
    if (n < 11) {
      const previous = hand,
        next = requestResult("game_next");
      await page
        .getByRole("button", { name: "下一手", exact: true })
        .first()
        .click();
      const reply = await (await next).json();
      expect(reply.ok, JSON.stringify(reply)).toBe(true);
      hand = reply.data;
      expect(hand.sng!.startingStacks).toEqual(previous.stacks);
      expect(hand.session!.sessionId).toBe(session);
    }
  }
  await page.getByLabel("对局模式", { exact: true }).selectOption("practice");
  const changed = requestResult("game_create");
  await page
    .getByRole("button", { name: "按设置新建练习", exact: true })
    .first()
    .click();
  const reply = await (await changed).json();
  expect(reply.ok).toBe(true);
  expect(reply.data.sng).toBeUndefined();
  expect(reply.data.session.sessionId).not.toBe(session);
});
