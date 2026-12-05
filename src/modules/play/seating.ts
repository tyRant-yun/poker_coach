import { z } from "zod";
export const positions = (players: number) =>
  players === 2 ? ["BB", "BTN/SB"] : ["SB", "BB", "UTG", "HJ", "CO", "BTN"];

export const botIdSchema = z.enum([
  "baseline-heuristic/1",
  "hu-v2.2.2-experimental",
  "sixmax-reference/0.2",
  "hu-cfr-reference/0.1",
  "hu-cfr-reference/0.4",
  "hu-cfr-reference/0.5",
  "hu-solver-preview/1",
  "hu-practical/1",
]);
export const huPracticalId = "hu-practical/1" as const;
export const huSolverPreviewId = "hu-solver-preview/1" as const;
export const huReferenceId = "hu-cfr-reference/0.1" as const;
export const huLegacySngReferenceId = "hu-cfr-reference/0.4" as const;
export const huSngReferenceId = "hu-cfr-reference/0.5" as const;
export const isReferenceBot = (
  id: string,
): id is
  | typeof huReferenceId
  | typeof huSngReferenceId
  | typeof huLegacySngReferenceId =>
  id === huReferenceId ||
  id === huSngReferenceId ||
  id === huLegacySngReferenceId;
export const referenceScenarioSchema = z.enum(["old-limp", "new-no-rake"]);
export const referenceIdentitySchema = z
  .object({
    scenarioId: referenceScenarioSchema,
    manifestSha256: z.string().regex(/^[0-9a-f]{64}$/),
    blueprintSha256: z.string().regex(/^[0-9a-f]{64}$/),
    treeHash: z.string().regex(/^[0-9a-f]{64}$/),
    sourceSha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export type ReferenceIdentity = z.infer<typeof referenceIdentitySchema>;
export const referenceScenarioNames = {
  "old-limp": "2.5BB 开池 · 含跟入",
  "new-no-rake": "2 / 2.5 / 3BB 多尺度开池",
} as const;
export const seatingSchema = z
  .object({
    version: z.literal("seating/1"),
    sessionId: z.string().uuid(),
    handIndex: z.number().int().positive(),
    mode: z.enum(["rotate", "fixed", "random"]),
    fixedPosition: z.number().int().min(0).max(5),
    dealerSeat: z.number().int().min(0).max(5),
    heroSeat: z.number().int().min(0).max(5),
    ruleToPhysical: z.array(z.number().int().min(0).max(5)).min(2).max(6),
    playerIds: z.array(z.string().min(1)).min(2).max(6),
    botId: botIdSchema,
    reference: referenceIdentitySchema.optional(),
  })
  .strict();
export type Seating = z.infer<typeof seatingSchema>;
export type SeatContext = Omit<Seating, "ruleToPhysical"> & {
  positions: string[];
};
export function seatContext(layout: Seating): SeatContext {
  const { ruleToPhysical, ...rest } = layout;
  const labels = positions(ruleToPhysical.length),
    mapped = Array<string>(labels.length);
  ruleToPhysical.forEach((physical, rule) => (mapped[physical] = labels[rule]));
  return { ...rest, positions: mapped };
}

export const botSupportsTable = (id: string, players: number) =>
  id === "baseline-heuristic/1" ||
  ([
    "hu-v2.2.2-experimental",
    huReferenceId,
    huSngReferenceId,
    huLegacySngReferenceId,
    huSolverPreviewId,
    huPracticalId,
  ].includes(id) &&
    players === 2) ||
  (id === "sixmax-reference/0.2" && players === 6);
