import { z } from "zod";
import { refSchema } from "./domain.ts";
import { turnPathSchema } from "../../../contracts/solver/turn.ts";

export const researchViewSchema = z
  .object({
    solution: refSchema,
    path: z.array(z.number().int().min(0).max(128)).max(16),
    turnPath: turnPathSchema,
    labels: z.array(z.string().max(80)).max(24),
    player: z.union([z.literal(0), z.literal(1)]),
    hand: z.string().max(3),
    hero: z.string().regex(/^(?:[2-9TJQKA][cdhs]){2}$/),
    metric: z.enum(["strategy", "weight", "equity", "ev"]),
    showAll: z.boolean(),
    offset: z.number().int().min(0).max(1326),
  })
  .strict();
export type ResearchView = z.infer<typeof researchViewSchema>;

export const researchOriginSchema = z
  .object({
    workspaceId: z.string().min(1),
    handId: z.string().min(1),
    decision: z.number().int().nonnegative(),
    reportId: z.string().min(1).optional(),
    reportUpdated: z.string().optional(),
    referenceHash: z.string().nullable().optional(),
    analysisTarget: z.enum(["bot", "reference"]).optional(),
    sourceId: z.string().min(1),
    handHash: z.string().min(1),
    caseRef: refSchema.optional(),
    specRef: refSchema.optional(),
    original: researchViewSchema.optional(),
    facts: z
      .object({
        number: z.number().int().positive(),
        hero: z.number().int().min(0).max(5),
        street: z.number().int().min(0).max(3),
        board: z.array(z.string()).max(5),
        heroCards: z.array(z.string()).length(2),
        pot: z.number().int().nonnegative(),
        heroPosition: z.string(),
        heroDecisionOrdinal: z.number().int().positive(),
        rootBoard: z.array(z.string()).max(5),
      })
      .strict(),
  })
  .strict();
export const researchHypothesisSchema = z
  .object({
    draft: z
      .record(z.string().max(40), z.string().max(100000))
      .refine((v) => Object.keys(v).length <= 24),
    caseRef: refSchema.optional(),
    view: researchViewSchema.optional(),
    jobId: z.string().optional(),
  })
  .strict();
export const researchSessionSchema = z
  .object({
    id: z.string().min(1),
    version: z.number().int().positive(),
    origin: researchOriginSchema,
    mode: z.enum(["original", "hypothesis"]),
    view: researchViewSchema.optional(),
    hypothesis: researchHypothesisSchema.optional(),
  })
  .strict();
export type ResearchOrigin = z.infer<typeof researchOriginSchema>;
export type ResearchSession = z.infer<typeof researchSessionSchema>;
export type ResearchHypothesis = z.infer<typeof researchHypothesisSchema>;
