import { test } from "node:test";
import assert from "node:assert/strict";
import { hash } from "../../runtime/store.ts";
import {
  PolicyRegistry,
  FixedTablePolicyEngine,
} from "../../engines/policy-core/index.ts";
import { PracticalPolicyRuntime } from "../../runtime/policy/practical-runtime.ts";
import {
  packPracticalSession,
  unpackPracticalSession,
  unpackPracticalBackup,
} from "../../runtime/policy/practical-backup.ts";

test("private approximate evidence transport is lossless, rejects corruption and bounds expanded allocation", () => {
  const runtime = new PracticalPolicyRuntime(
    new PolicyRegistry().register(new FixedTablePolicyEngine([])),
  );
  try {
    const session = runtime.newSession({
      originPlayers: 2,
      actor: 1,
      dealerSeat: 1,
      street: 0,
      board: [],
      stacks: [9900, 9950],
      startingStacks: [10000, 10000],
      bets: [100, 50],
      active: [true, true],
      pot: 150,
      smallBlind: 50,
      bigBlind: 100,
      history: [],
      legal: [
        { kind: "fold" },
        { kind: "call", amount: 50 },
        { kind: "raise", min: 200, max: 10000 },
      ],
    });
    session.initialRanges[0]["AcAd"] = 0.1379462384756;
    session.ranges[0]["AcAd"] = 0.1379462384756;
    const packed = packPracticalSession(session);
    assert.deepEqual(unpackPracticalSession(packed), session);
    assert(JSON.stringify(packed).length < JSON.stringify(session).length / 3);
    assert.throws(
      () => unpackPracticalSession({ ...packed, digest: "0".repeat(64) }),
      /校验/,
    );
    assert.throws(
      () =>
        unpackPracticalSession({ ...packed, rawBytes: packed.rawBytes + 1 }),
      /长度/,
    );
    assert.throws(
      () => unpackPracticalSession(packed, packed.rawBytes - 1),
      /容量/,
    );
    const payload = {
      hands: Array.from({ length: 1000 }, () => ({ practicalSession: packed })),
    };
    assert.throws(
      () => unpackPracticalBackup({ payload, checksum: hash(payload) }),
      /容量/,
    );
    assert.throws(
      () =>
        unpackPracticalBackup({
          payload: { hands: [] },
          checksum: "0".repeat(64),
        }),
      /校验/,
    );
  } finally {
    runtime.close();
  }
});
