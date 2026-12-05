import {
  botV3RequestSchema,
  botV3DrawForRequest,
  type BotV3Request,
} from "./bot-v3.ts";
import { botV3Hash } from "./bot-v3-hash.ts";
export { botV3Hash } from "./bot-v3-hash.ts";
export function bindBotV3Request(
  input: Omit<BotV3Request, "publicStateSha256" | "decisionInputSha256">,
): BotV3Request {
  return botV3RequestSchema.parse({
    ...input,
    publicStateSha256: botV3Hash(input.publicState),
    decisionInputSha256: botV3Hash(input),
  });
}
export function verifyBotV3Request(input: unknown): BotV3Request {
  const v = botV3RequestSchema.parse(input);
  const { publicStateSha256, decisionInputSha256, ...payload } = v;
  if (
    publicStateSha256 !== botV3Hash(v.publicState) ||
    decisionInputSha256 !== botV3Hash(payload)
  )
    throw Error("input hash mismatch");
  return v;
}
/** Audit helper for native HU only; never reuse it for sixmax-to-HU side pots. */
export function nativeHuPrice(input: unknown) {
  const { publicState: s } = verifyBotV3Request(input);
  if (s.originPlayers !== 2) throw Error("native HU required");
  const actor = s.actor,
    other = 1 - actor;
  const nominalCall = Math.max(0, s.streetBets[other] - s.streetBets[actor]);
  const effectiveCall = Math.min(s.stacks[actor], nominalCall);
  const uncalledRefundIfCall =
    s.stacks[actor] === effectiveCall || s.stacks[other] === 0
      ? Math.abs(s.streetBets[actor] + effectiveCall - s.streetBets[other])
      : 0;
  return {
    nominalCall,
    effectiveCall,
    uncalledRefundIfCall,
    contestablePotAfterCall: s.pot + effectiveCall - uncalledRefundIfCall,
    chipsToCurrentBb: { numerator: 1, denominator: s.bigBlind },
  };
}

/** Byte-level sampler shared by future live/probability/replay implementations. */
export function botV3Draw(requestInput: unknown) {
  return botV3DrawForRequest(verifyBotV3Request(requestInput));
}
