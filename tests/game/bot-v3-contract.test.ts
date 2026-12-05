import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import {
  botV3RequestSchema,
  botV3ResultSchema,
  botV3CancelSchema,
  botV3CancelAckSchema,
  validateBotV3Result,
  policyCoverageSchema,
  sampleBotV3Action,
} from "../../contracts/bot-v3.ts";
import {
  nativeHuPrice,
  verifyBotV3Request,
  botV3Draw,
} from "../../contracts/bot-v3-context.ts";
import { botRequestSchema } from "../../contracts/bot.ts";
import {
  v3Request,
  v3Result,
  rebind,
  exampleSha,
} from "../helpers/bot-v3-fixture.ts";

test("published synthetic examples obey structural and semantic gates without enabling a provider", () => {
  const examples = JSON.parse(
    readFileSync(
      new URL("../../contracts/bot-v3/examples.json", import.meta.url),
      "utf8",
    ),
  );
  assert.equal(examples.productionUsable, false);
  const requests = new Map<string, unknown>();
  for (const item of examples.requests)
    requests.set(item.id, verifyBotV3Request(item.value));
  for (const item of examples.results)
    validateBotV3Result(
      requests.get(item.request),
      item.value,
      item.elapsedAtReceiptMs,
    );
  botV3CancelSchema.parse(examples.cancel);
  botV3CancelAckSchema.parse(examples.cancelAck);
});

test("hand 10/11 preserves current BB, carried chips, seats and distinct input identity", () => {
  const a = v3Request(),
    b = v3Request();
  b.publicState.handIndex = 11;
  b.publicState.dealerSeat = 1;
  b.publicState.actor = 1;
  b.publicState.bigBlind = 150;
  b.publicState.smallBlind = 75;
  b.publicState.lastFullRaiseIncrement = 150;
  b.publicState.startingStacks = [12000, 8000];
  b.publicState.stacks = [11850, 7925];
  b.publicState.streetBets = b.publicState.totalContributions = [150, 75];
  b.publicState.pot = 225;
  b.publicState.sng = {
    scheduleId: "hu-ten-hands/1",
    level: 2,
    handsUntilNextLevel: 9,
    totalChips: 20000,
  };
  b.legal = [
    { kind: "fold" },
    { kind: "call", amount: 75 },
    { kind: "raise", minRaiseTo: 300, maxRaiseTo: 8000 },
  ];
  const bound = rebind(b);
  assert.equal(nativeHuPrice(bound).effectiveCall, 75);
  assert.deepEqual(nativeHuPrice(bound).chipsToCurrentBb, {
    numerator: 1,
    denominator: 150,
  });
  assert.notEqual(a.publicStateSha256, bound.publicStateSha256);
  const wrong = structuredClone(bound);
  wrong.publicState.bigBlind = 100;
  assert.equal(botV3RequestSchema.safeParse(wrong).success, false);
});

test("short blind and deep announced all-in preserve effective call and refund", () => {
  const short = v3Request();
  Object.assign(short.publicState, {
    startingStacks: [80, 19920],
    stacks: [30, 19820],
  });
  short.legal = [{ kind: "fold" }, { kind: "call", amount: 30 }];
  assert.deepEqual(nativeHuPrice(rebind(short)), {
    nominalCall: 50,
    effectiveCall: 30,
    uncalledRefundIfCall: 20,
    contestablePotAfterCall: 160,
    chipsToCurrentBb: { numerator: 1, denominator: 100 },
  });
  const deep = v3Request();
  Object.assign(deep.publicState, {
    startingStacks: [100, 19900],
    stacks: [50, 0],
    streetBets: [50, 19900],
    totalContributions: [50, 19900],
    pot: 19950,
    history: [
      {
        kind: "action",
        actor: 1,
        street: 0,
        action: { kind: "raise", raiseTo: 19900 },
      },
    ],
  });
  deep.legal = [{ kind: "fold" }, { kind: "call", amount: 50 }];
  assert.deepEqual(nativeHuPrice(rebind(deep)), {
    nominalCall: 19850,
    effectiveCall: 50,
    uncalledRefundIfCall: 19800,
    contestablePotAfterCall: 200,
    chipsToCurrentBb: { numerator: 1, denominator: 100 },
  });
  deep.legal.push({ kind: "raise", minRaiseTo: 20000, maxRaiseTo: 20000 });
  assert.equal(botV3RequestSchema.safeParse(deep).success, false);
});

test("off-tree 237 raise-to is preserved and legal mixed support is fractional", () => {
  const request = v3Request(),
    reply = v3Result(request);
  reply.action = { kind: "raise", raiseTo: 237 };
  reply.distribution = [
    { action: reply.action, probability: 0.999 },
    { action: { kind: "fold" }, probability: 0.001 },
  ];
  assert.equal(validateBotV3Result(request, reply, 25).status, "action");
  reply.action = { kind: "raise", raiseTo: 199 };
  assert.throws(() => validateBotV3Result(request, reply, 25), /distribution/);
});

test("stale identity, late result, cancellation and impossible resource usage are rejected", () => {
  const request = v3Request();
  for (const mutate of [
    (r: ReturnType<typeof v3Result>) => {
      r.generation++;
    },
    (r: ReturnType<typeof v3Result>) => {
      r.evidence.decisionInputSha256 = "1".repeat(64);
    },
    (r: ReturnType<typeof v3Result>) => {
      r.evidence.identity.policyReleaseSha256 = "1".repeat(64);
    },
    (r: ReturnType<typeof v3Result>) => {
      r.evidence.usage.processTreePeakRssBytes = 2 ** 31;
    },
    (r: ReturnType<typeof v3Result>) => {
      r.evidence.usage.searchMs = 100;
    },
    (r: ReturnType<typeof v3Result>) => {
      r.evidence.random.counter++;
    },
  ]) {
    const reply = v3Result(request);
    mutate(reply);
    assert.throws(() => validateBotV3Result(request, reply, 25));
  }
  assert.throws(
    () => validateBotV3Result(request, v3Result(request), 2000),
    /late/,
  );
  assert.throws(
    () => validateBotV3Result(request, v3Result(request), 25, true),
    /cancelled/,
  );
  assert.throws(
    () => validateBotV3Result(request, v3Result(request), NaN),
    /clock/,
  );
});

test("pause is actionless; cancellation acknowledges exact generation without making an action valid", () => {
  const request = v3Request(),
    action = v3Result(request);
  const {
    status: _status,
    action: _action,
    distribution: _dist,
    evidence,
    ...base
  } = action;
  const paused = {
    ...base,
    status: "paused",
    reason: "coverage-missing",
    detail: "No qualified source",
    publicStateSha256: request.publicStateSha256,
    decisionInputSha256: request.decisionInputSha256,
    usage: evidence.usage,
  };
  assert.equal(
    validateBotV3Result(request, paused, 2100, true).status,
    "paused",
  );
  assert.equal(
    botV3ResultSchema.safeParse({ ...paused, action: { kind: "fold" } })
      .success,
    false,
  );
  const cancel = {
    contract: request.contract,
    type: "cancel",
    requestId: request.requestId,
    sessionId: request.sessionId,
    handId: request.handId,
    revision: request.revision,
    sequence: request.sequence,
    generation: request.generation,
    reason: "deadline",
  };
  assert.equal(botV3CancelSchema.safeParse(cancel).success, true);
  const { reason: _reason, ...ack } = cancel;
  assert.equal(
    botV3CancelAckSchema.safeParse({
      ...ack,
      type: "cancel-ack",
      outcome: "cancelled",
      releasedSearchSlot: true,
    }).success,
    true,
  );
  assert.equal(
    botV3CancelSchema.safeParse({ ...cancel, action: { kind: "check" } })
      .success,
    false,
  );
});

test("one raise interval is not one legal action; only-legal requires rule evidence", () => {
  const request = v3Request(),
    reply = v3Result(request);
  reply.evidence.origin = "only-legal";
  reply.evidence.quality = { kind: "rule-determined" };
  assert.throws(
    () => validateBotV3Result(request, reply, 25),
    /rule-determined/,
  );
  const check = v3Request();
  check.publicState.mode = "fixed-stack";
  check.publicState.sng = null;
  Object.assign(check.publicState, {
    startingStacks: [10000, 100],
    stacks: [9900, 0],
    streetBets: [100, 100],
    totalContributions: [100, 100],
    pot: 200,
  });
  check.legal = [{ kind: "check" }];
  const bound = rebind(check),
    only = v3Result(bound);
  only.action = { kind: "check" };
  only.distribution = [{ action: only.action, probability: 1 }];
  only.evidence.origin = "only-legal";
  only.evidence.quality = { kind: "rule-determined" };
  assert.equal(validateBotV3Result(bound, only, 25).status, "action");
});

test("unknown fields, future board, wrong ledger, duplicate cards and silent old fallback are rejected", () => {
  for (const mutate of [
    (r: ReturnType<typeof v3Request>) => {
      r.publicState.stacks[0]++;
    },
    (r: ReturnType<typeof v3Request>) => {
      r.publicState.board = ["2s", "3s", "4s"];
    },
    (r: ReturnType<typeof v3Request>) => {
      r.ownCards = ["As", "As"];
    },
    (r: ReturnType<typeof v3Request>) => {
      r.legal[1] = { kind: "call", amount: 100 };
    },
    (r: ReturnType<typeof v3Request>) => {
      r.budget.endToEndMs = 8000;
    },
  ]) {
    const request = v3Request();
    mutate(request);
    assert.equal(botV3RequestSchema.safeParse(request).success, false);
  }
  assert.equal(
    botV3RequestSchema.safeParse({
      ...v3Request(),
      opponentCards: ["Ah", "Ad"],
    }).success,
    false,
  );
  const request = v3Request();
  request.random.seed = "changed";
  assert.throws(() => verifyBotV3Request(request), /hash/);
  const reply = v3Result();
  assert.equal(
    botV3ResultSchema.safeParse({ ...reply, fallback: "hu-v2.2.2" }).success,
    false,
  );
  assert.equal(botRequestSchema.safeParse(v3Request()).success, false);
});

test("sixmax origin is retained with two live players; native HU pricing and certificates cannot substitute", () => {
  const request = v3Request();
  request.provider = "sixmax-equilibrium/1";
  Object.assign(request.publicState, {
    originPlayers: 6,
    mode: "fixed-stack",
    sng: null,
    startingStacks: [10000, 10000, 10000, 10000, 10000, 10000],
    stacks: [9950, 9900, 10000, 10000, 10000, 10000],
    streetBets: [50, 100, 0, 0, 0, 0],
    totalContributions: [50, 100, 0, 0, 0, 0],
    active: [true, true, false, false, false, false],
    raiseRights: [true, true, false, false, false, false],
  });
  const bound = rebind(request);
  assert.throws(() => nativeHuPrice(bound), /native HU/);
  assert.throws(
    () => validateBotV3Result(bound, v3Result(bound), 25),
    /quality domain/,
  );
  bound.provider = "hu-equilibrium/1";
  assert.equal(botV3RequestSchema.safeParse(bound).success, false);
});

test("coverage cannot become qualified with missing provenance or sixmax correlation evidence", () => {
  const coverage = {
    contract: "riverline-policy-coverage/1",
    provider: "sixmax-equilibrium/1",
    status: "candidate",
    policyReleaseSha256: exampleSha,
    sourceSha256: exampleSha,
    engineSha256: exampleSha,
    rules: {
      originPlayers: 6,
      modes: ["fixed-stack"],
      rake: "zero",
      ante: 0,
      utility: "current-hand-chip-ev/1",
    },
    depthDomain: {
      minChips: 1,
      maxChips: 1000000,
      minBigBlind: 2,
      maxBigBlind: 20000,
      gridBb: [20, 100],
      betweenGrid: "unsupported",
      shortBlind: "unsupported",
    },
    streets: [0, 1, 2, 3],
    offTree: "unsupported",
    foldedPlayerCorrelation: "unqualified",
    numericalCertificateSha256: null,
    strengthCertificateSha256: null,
    resourceCertificateSha256: null,
    missingQualifiedAction: "pause",
    legacyCoreCallsAllowed: 0,
  };
  assert.equal(policyCoverageSchema.safeParse(coverage).success, true);
  assert.equal(
    policyCoverageSchema.safeParse({ ...coverage, status: "qualified" })
      .success,
    false,
  );
  assert.equal(
    policyCoverageSchema.safeParse({ ...coverage, legacyCoreCallsAllowed: 1 })
      .success,
    false,
  );
});

test("reverse short blind refunds the acting big blind; seat rotation preserves contestable pot", () => {
  const request = v3Request();
  Object.assign(request.publicState, {
    mode: "fixed-stack",
    sng: null,
    actor: 1,
    startingStacks: [40, 19960],
    stacks: [0, 19860],
    streetBets: [40, 100],
    totalContributions: [40, 100],
    pot: 140,
  });
  request.legal = [{ kind: "check" }];
  const a = nativeHuPrice(rebind(request));
  assert.equal(a.uncalledRefundIfCall, 60);
  assert.equal(a.contestablePotAfterCall, 80);
  Object.assign(request.publicState, {
    actor: 0,
    dealerSeat: 1,
    startingStacks: [19960, 40],
    stacks: [19860, 0],
    streetBets: [100, 40],
    totalContributions: [100, 40],
  });
  assert.deepEqual(nativeHuPrice(rebind(request)), a);
});

test("minimum full raise, short all-in, unopened raise rights and request hash are enforced", () => {
  const bad = v3Request();
  bad.legal[2] = { kind: "raise", minRaiseTo: 101, maxRaiseTo: 10000 };
  assert.equal(botV3RequestSchema.safeParse(bad).success, false);
  const closed = v3Request();
  closed.publicState.raiseRights[0] = false;
  assert.equal(botV3RequestSchema.safeParse(closed).success, false);
  const short = v3Request();
  Object.assign(short.publicState, {
    startingStacks: [150, 19850],
    stacks: [100, 19750],
  });
  short.legal[2] = { kind: "raise", minRaiseTo: 150, maxRaiseTo: 150 };
  assert.equal(botV3RequestSchema.safeParse(short).success, true);
  const altered = v3Request(),
    reply = v3Result(altered);
  altered.ownCards = ["Ah", "Kd"];
  assert.throws(() => validateBotV3Result(altered, reply, 25), /hash/);
});

test("random draw has a stable cross-language vector and explicit counter semantics", () => {
  const request = v3Request();
  assert.equal(botV3Draw(request), 0.777571737263016);
  const unicode = v3Request();
  unicode.random.seed = "筹码🔢";
  assert.equal(botV3Draw(rebind(unicode)), 0.837562636392972);
  assert.equal(botV3Draw(request), botV3Draw(structuredClone(request)));
  const next = v3Request();
  next.random.counter = 1;
  assert.notEqual(botV3Draw(request), botV3Draw(rebind(next)));
  assert.ok(botV3Draw(request) >= 0 && botV3Draw(request) < 1);
  const reply = v3Result(request);
  assert.deepEqual(
    sampleBotV3Action(request, reply.distribution),
    sampleBotV3Action(request, [...reply.distribution].reverse()),
  );
  reply.action = { kind: "fold" };
  assert.throws(() => validateBotV3Result(request, reply, 25), /random draw/);
});

test("fixed PokerKit independently confirms sixmax short-BB and incomplete flop bet price boundaries", () => {
  const source = `
import json
from importlib.metadata import version
from pokerkit import Automation,Mode,NoLimitTexasHoldem
assert version('pokerkit') == '0.7.8'
cards=[r+u for r in '23456789TJQKA' for u in 'cdhs']
def create(stacks):
 s=NoLimitTexasHoldem.create_state((Automation.ANTE_POSTING,Automation.BET_COLLECTION,Automation.BLIND_OR_STRADDLE_POSTING),True,0,(50,100),100,tuple(stacks),6,mode=Mode.CASH_GAME)
 for i in range(6): s.deal_hole(''.join(cards[2*i:2*i+2]))
 return s
def view(s,starts,history):
 return dict(startingStacks=starts,stacks=s.stacks,streetBets=s.bets,totalContributions=[a-b for a,b in zip(starts,s.stacks)],active=s.statuses,pot=s.total_pot_amount,actor=s.actor_index,street=s.street_index,board=[repr(c) for c in s.get_board_cards(0)],history=history,call=s.checking_or_calling_amount,minimum=s.min_completion_betting_or_raising_to_amount,maximum=s.max_completion_betting_or_raising_to_amount)
starts=[10000,80,10000,10000,10000,10000]
a=view(create(starts),starts,[])
starts=[180,10000,10000,10000,10000,10000]
s=create(starts);s.check_or_call()
for _ in range(3):s.fold()
s.check_or_call();s.check_or_call();s.burn_card(cards[12]);s.deal_board(''.join(cards[13:16]));s.complete_bet_or_raise_to(80)
history=[dict(kind='deal',street=1,cards=cards[13:16]),dict(kind='action',actor=0,street=1,action=dict(kind='raise',raiseTo=80))]
b=view(s,starts,history)
print(json.dumps([a,b]))
`;
  const run = spawnSync(resolve(".venv-rules/Scripts/python.exe"), ["-"], {
    input: source,
    encoding: "utf8",
    windowsHide: true,
    timeout: 10000,
  });
  assert.equal(run.status, 0, run.stderr);
  const cases = JSON.parse(run.stdout);
  for (const snapshot of cases) {
    assert.equal(snapshot.call, 80);
    assert.equal(snapshot.minimum, 180);
    const request = v3Request();
    request.provider = "sixmax-equilibrium/1";
    const { call, minimum, maximum, ...publicFields } = snapshot;
    Object.assign(request.publicState, publicFields, {
      originPlayers: 6,
      mode: "fixed-stack",
      sng: null,
      raiseRights: [true, true, true, false, false, false],
      lastFullRaiseIncrement: 100,
    });
    request.ownCards = ["As", "Kd"];
    request.legal = [
      { kind: "fold" },
      { kind: "call", amount: call },
      { kind: "raise", minRaiseTo: minimum, maxRaiseTo: maximum },
    ];
    verifyBotV3Request(rebind(request));
  }
});
