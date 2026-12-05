import { bindBotV3Request } from "../../contracts/bot-v3-context.ts";
import { type BotV3Request, type BotV3Result } from "../../contracts/bot-v3.ts";

// Synthetic contract examples only. These hashes are not qualification certificates.
export const exampleSha = "0".repeat(64);
export function v3Request(): BotV3Request {
  return bindBotV3Request({
    contract: "riverline-bot/3",
    type: "decide",
    provider: "hu-equilibrium/1",
    requestId: "00000000-0000-4000-8000-000000000001",
    sessionId: "00000000-0000-4000-8000-000000000002",
    handId: "00000000-0000-4000-8000-000000000003",
    revision: 1,
    sequence: 0,
    generation: 0,
    policyReleaseSha256: exampleSha,
    registrationSha256: exampleSha,
    publicState: {
      originPlayers: 2,
      mode: "hu-sng",
      actor: 0,
      dealerSeat: 0,
      street: 0,
      board: [],
      smallBlind: 50,
      bigBlind: 100,
      ante: 0,
      rake: "zero",
      handIndex: 10,
      startingStacks: [10000, 10000],
      stacks: [9950, 9900],
      streetBets: [50, 100],
      totalContributions: [50, 100],
      active: [true, true],
      raiseRights: [true, true],
      lastFullRaiseIncrement: 100,
      pot: 150,
      history: [],
      sng: {
        scheduleId: "hu-ten-hands/1",
        level: 1,
        handsUntilNextLevel: 0,
        totalChips: 20000,
      },
    },
    ownCards: ["As", "Kd"],
    legal: [
      { kind: "fold" },
      { kind: "call", amount: 50 },
      { kind: "raise", minRaiseTo: 200, maxRaiseTo: 10000 },
    ],
    random: {
      algorithm: "sha256-counter/1",
      seed: "contract-example",
      counter: 0,
    },
    budget: {
      profile: "standard",
      issuedAtUnixMs: 100000,
      deadlineAtUnixMs: 102000,
      endToEndMs: 2000,
      processTreeMemoryMiB: 1024,
      activeSearchSlots: 1,
    },
  });
}
export function rebind(request: BotV3Request): BotV3Request {
  const {
    publicStateSha256: _public,
    decisionInputSha256: _input,
    ...payload
  } = request;
  return bindBotV3Request(payload);
}
export function v3Result(
  r = v3Request(),
): Extract<BotV3Result, { status: "action" }> {
  return {
    contract: r.contract,
    type: "result",
    provider: r.provider,
    requestId: r.requestId,
    sessionId: r.sessionId,
    handId: r.handId,
    revision: r.revision,
    sequence: r.sequence,
    generation: r.generation,
    status: "action",
    action: { kind: "call", amount: 50 },
    distribution: [
      { action: { kind: "call", amount: 50 }, probability: 0.25 },
      { action: { kind: "fold" }, probability: 0.75 },
    ],
    evidence: {
      publicStateSha256: r.publicStateSha256,
      decisionInputSha256: r.decisionInputSha256,
      identity: {
        sourceSha256: exampleSha,
        engineSha256: exampleSha,
        policyReleaseSha256: r.policyReleaseSha256,
        treeSha256: exampleSha,
        rangeStateSha256: exampleSha,
        boundarySha256: exampleSha,
        valueModelSha256: null,
        utility: "current-hand-chip-ev/1",
        coverageManifestSha256: exampleSha,
        registrationSha256: r.registrationSha256,
      },
      origin: "pack",
      quality: {
        kind: "hu-certified-bound",
        domainSha256: exampleSha,
        exploitabilityUpperBoundBb: 0.01,
        errorBudgetUpperBoundBb: 0.001,
        compositionCertified: true,
        certificateSha256: exampleSha,
      },
      usage: {
        elapsedMs: 20,
        queueMs: 1,
        serializationMs: 1,
        searchMs: 10,
        validationMs: 1,
        processTreePeakRssBytes: 100000,
        iterations: 0,
        cache: "not-applicable",
      },
      random: { algorithm: "sha256-counter/1", counter: 0 },
    },
  };
}
