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
} as const;
