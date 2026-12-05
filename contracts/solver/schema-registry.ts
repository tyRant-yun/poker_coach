import {
  engineCommandSchema,
  engineEventSchema,
  riverInputSchema,
} from "./engine";
import {
  explicitRiverSchema,
  nativeQuerySchema,
  nativePageSchema,
} from "./river-tree";
import {
  turnInputSchema,
  flopInputSchema,
  turnNodeSchema,
  turnPathSchema,
  turnPageSchema,
  turnPageQuerySchema,
  wideFlopInputSchema,
  wideFlopPageSchema,
  wideFlopPageQuerySchema,
} from "./turn";
import {
  widePostflopInputSchema,
  widePostflopProfileSchema,
  widePostflopPageSchema,
  widePostflopPageQuerySchema,
} from "./wide-postflop";
import {
  compressedPostflopInputSchema,
  compressedPostflopProfileSchema,
  compressedPostflopPageSchema,
  compressedPostflopPageQuerySchema,
  generalPostflopInputSchema,
  generalPostflopProfileSchema,
  generalPostflopPageSchema,
  generalPostflopPageQuerySchema,
} from "./general-postflop";

/** Every checked-in native JSON schema has one generation/checking entry. */
export const nativeJsonSchemas = {
  command: engineCommandSchema,
  event: engineEventSchema,
  river: riverInputSchema,
  "river-tree": explicitRiverSchema,
  "native-query": nativeQuerySchema,
  "native-page": nativePageSchema,
  turn: turnInputSchema,
  flop: flopInputSchema,
  "turn-node": turnNodeSchema,
  "turn-path": turnPathSchema,
  "turn-page": turnPageSchema,
  "turn-page-query": turnPageQuerySchema,
  "flop-wide": wideFlopInputSchema,
  "flop-wide-page": wideFlopPageSchema,
  "flop-wide-page-query": wideFlopPageQuerySchema,
  "wide-postflop": widePostflopInputSchema,
  "wide-postflop-profile": widePostflopProfileSchema,
  "wide-postflop-page": widePostflopPageSchema,
  "wide-postflop-page-query": widePostflopPageQuerySchema,
  "compressed-postflop": compressedPostflopInputSchema,
  "compressed-postflop-profile": compressedPostflopProfileSchema,
  "compressed-postflop-page": compressedPostflopPageSchema,
  "compressed-postflop-page-query": compressedPostflopPageQuerySchema,
  "general-postflop": generalPostflopInputSchema,
  "general-postflop-profile": generalPostflopProfileSchema,
  "general-postflop-page": generalPostflopPageSchema,
  "general-postflop-page-query": generalPostflopPageQuerySchema,
} as const;
