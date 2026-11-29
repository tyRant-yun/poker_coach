import { test } from "node:test";
import assert from "node:assert/strict";
import { gameCall } from "../../src/modules/play/client.ts";

test("game client refreshes rejected workspace envelopes but preserves selected depth and hand guards", async () => {
  const original = globalThis.fetch;
  const writes: Record<string, any>[] = [];
  let revision = 1;
  globalThis.fetch = async (_url, options) => {
    if (!options?.method)
      return Response.json({
        workspaceId: "local",
        token: "test",
        revision: revision++,
      });
    const body = JSON.parse(String(options.body));
    writes.push(body.input);
    return writes.length === 1
      ? Response.json({
          ok: false,
          code: "REVISION_CONFLICT",
          message: "工作区已更新，请刷新后重试",
        })
      : Response.json({ ok: true, data: { stackBb: body.input.stackBb } });
  };
  try {
    assert.deepEqual(
      await gameCall("game_create", {
        players: 2,
        stackBb: 30,
        handRevision: 7,
      }),
      { stackBb: 30 },
    );
    assert.equal(writes.length, 2);
    assert.equal(writes[0].expectedRevision, 1);
    assert.equal(writes[1].expectedRevision, 2);
    assert.equal(writes[1].stackBb, 30);
    assert.equal(writes[1].handRevision, 7);
  } finally {
    globalThis.fetch = original;
  }
});

test("game client does not reinterpret hand or other business conflicts as workspace progress", async () => {
  const original = globalThis.fetch;
  let writes = 0;
  globalThis.fetch = async (_url, options) => {
    if (!options?.method)
      return Response.json({
        workspaceId: "local",
        token: "test",
        revision: 1,
      });
    writes++;
    return Response.json({
      ok: false,
      code: "REVISION_CONFLICT",
      message: "手牌版本已变化",
    });
  };
  try {
    await assert.rejects(gameCall("game_act", { handRevision: 7 }), /手牌版本/);
    assert.equal(writes, 1);
  } finally {
    globalThis.fetch = original;
  }
});
