import { test, expect, type APIRequestContext } from "./test";
import { mkdirSync } from "node:fs";
import type { HandView } from "../../src/modules/play/domain";

async function call<T>(
  request: APIRequestContext,
  tool: string,
  input: Record<string, unknown> = {},
): Promise<T> {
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
}

test("rounded practice table uses safe live cards, exact bets and readable non-overlapping layouts", async ({
  page,
  request,
}) => {
  test.setTimeout(90000);
  mkdirSync(".artifacts/practice-ui-implementation-20261129/screenshots", {
    recursive: true,
  });
  await page.goto("/play");
  await page.evaluate(() =>
    localStorage.setItem("riverline-play-speed", "instant"),
  );
  for (const players of [2, 6]) {
    let hand = await call<HandView>(request, "game_create", {
      players,
      botId: "baseline-heuristic/1",
      positionMode: "fixed",
      fixedPosition: 0,
    });
    for (const phase of ["preflop", "river"]) {
      if (phase === "river") {
        for (
          let n = 0;
          !hand.complete && hand.board.length < 5 && n < 60;
          n++
        ) {
          const action =
            hand.legal.find((a) => a.kind === "check") ??
            hand.legal.find((a) => a.kind === "call");
          expect(action).toBeDefined();
          hand = await call<HandView>(request, "game_act", {
            handId: hand.id,
            handRevision: hand.revision,
            kind: action!.kind,
          });
        }
        expect(hand.board).toHaveLength(5);
      }
      await page.goto(`/play?hand=${hand.id}`);
      const table = page.getByLabel("当前牌桌", { exact: true });
      if (hand.complete)
        await page
          .getByRole("button", { name: "查看本手牌桌", exact: true })
          .click();
      await expect(table).toBeVisible();
      await expect(table.locator("[data-seat]")).toHaveCount(players);
      await expect(table.locator("[data-suit]")).toHaveCount(
        hand.board.length +
          hand.heroCards.length +
          hand.revealed.reduce(
            (n, c, i) => n + (i === hand.hero ? 0 : c.length),
            0,
          ),
      );
      const bets = table.locator("[data-bet-seat]");
      await expect(bets).toHaveCount(hand.bets.filter((b) => b > 0).length);
      for (const bet of await bets.all()) {
        const seat = Number(await bet.getAttribute("data-bet-seat"));
        const amount = (hand.bets[seat] / 100).toFixed(
          hand.bets[seat] % 100 ? 2 : 0,
        );
        await expect(bet).toContainText(`${amount} bb`);
      }
      for (const viewport of [
        { width: 1920, height: 893 },
        { width: 1440, height: 900 },
        { width: 1024, height: 768 },
        { width: 1280, height: 608 },
        { width: 390, height: 844 },
      ]) {
        await page.setViewportSize(viewport);
        const geometry = await table.evaluate((el) => {
          const rect = (node: Element) => {
            const r = node.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height };
          };
          const cards = [...el.querySelectorAll<HTMLElement>("[data-suit]")]
            .filter((c) => getComputedStyle(c).visibility !== "hidden")
            .map(rect);
          const hero = el.querySelector('[data-hero="true"]')!;
          const plaques = [
            ...el.querySelectorAll("[data-seat] > div:last-child"),
          ].map(rect);
          const bets = [...el.querySelectorAll("[data-bet-seat]")].map(rect);
          const board = [
            ...el.querySelectorAll('[aria-label="公共牌"] [data-suit]'),
          ].map(rect);
          return {
            cards,
            board,
            hero: rect(hero),
            plaques,
            bets,
            table: rect(el),
            width: document.documentElement.scrollWidth,
            viewport: innerWidth,
          };
        });
        expect(geometry.width).toBeLessThanOrEqual(geometry.viewport);
        expect(geometry.table.width).toBeGreaterThan(
          viewport.width < 761 ? viewport.width - 35 : 500,
        );
        const heroCard = await table
          .locator('[data-hero="true"] [data-suit]')
          .first()
          .boundingBox();
        expect(heroCard!.width).toBeGreaterThanOrEqual(
          viewport.width < 761 ? 44 : viewport.height <= 700 ? 44 : 58,
        );
        for (let a = 0; a < geometry.cards.length; a++)
          for (let b = a + 1; b < geometry.cards.length; b++) {
            const x = geometry.cards[a],
              y = geometry.cards[b];
            const overlap =
              Math.min(x.x + x.width, y.x + y.width) > Math.max(x.x, y.x) + 1 &&
              Math.min(x.y + x.height, y.y + y.height) > Math.max(x.y, y.y) + 1;
            expect(
              overlap,
              JSON.stringify({ players, phase, viewport, a, b }),
            ).toBe(false);
          }
        const overlaps = (
          x: { x: number; y: number; width: number; height: number },
          y: typeof x,
        ) =>
          Math.min(x.x + x.width, y.x + y.width) > Math.max(x.x, y.x) + 1 &&
          Math.min(x.y + x.height, y.y + y.height) > Math.max(x.y, y.y) + 1;
        for (const card of geometry.cards)
          for (const plaque of geometry.plaques)
            expect(
              overlaps(card, plaque),
              JSON.stringify({ players, phase, viewport, card, plaque }),
            ).toBe(false);
        for (const bet of geometry.bets)
          for (const other of [...geometry.cards, ...geometry.plaques])
            expect(
              overlaps(bet, other),
              JSON.stringify({ players, phase, viewport, bet, other }),
            ).toBe(false);
        if (geometry.board.length)
          expect(
            Math.max(...geometry.board.map((c) => c.y)) -
              Math.min(...geometry.board.map((c) => c.y)),
          ).toBeLessThan(1);
        const area = page.getByRole("region", { name: "行动区", exact: true });
        if (!hand.complete) {
          const box = await area.boundingBox();
          expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
        }
        await page.screenshot({
          path: `.artifacts/practice-ui-implementation-20261129/screenshots/${players}-${phase}-${viewport.width}.png`,
          fullPage: true,
        });
      }
    }
    for (let n = 0; !hand.complete && n < 60; n++) {
      const action =
        hand.legal.find((a) => a.kind === "check") ??
        hand.legal.find((a) => a.kind === "call");
      hand = await call<HandView>(request, "game_act", {
        handId: hand.id,
        handRevision: hand.revision,
        kind: action!.kind,
      });
    }
    expect(hand.complete).toBe(true);
  }
});
