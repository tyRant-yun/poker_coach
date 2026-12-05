import { z } from "zod";
import { generalPostflopInputSchema } from "../../contracts/solver/general-postflop.ts";
import { publicPolicyFacts } from "../../engines/policy-core/live.ts";
const sha = z.string().regex(/^[0-9a-f]{64}$/),
  chips = z.number().int().nonnegative().max(1000000),
  kind = z.enum(["fold", "check", "call", "raise"]);
const action = z
  .object({
    position: z.enum(["BB", "BTN/SB"]),
    kind,
    amount: chips.positive().optional(),
  })
  .strict();
export const publicObservationSchema = z
  .object({
    originPlayers: z.literal(2),
    actor: z.number().int().min(0).max(1),
    dealerSeat: z.number().int().min(0).max(1),
    street: z.number().int().min(0).max(3),
    board: z.array(z.string().regex(/^[2-9TJQKA][cdhs]$/)).max(5),
    stacks: z.array(chips).length(2),
    startingStacks: z.array(chips.positive()).length(2),
    bets: z.array(chips).length(2),
    active: z.array(z.boolean()).length(2),
    pot: chips,
    smallBlind: chips.positive(),
    bigBlind: chips.positive(),
    history: z
      .array(
        z
          .object({
            actor: z.number().int().min(0).max(1),
            street: z.number().int().min(0).max(3),
            kind,
            amount: chips.optional(),
          })
          .strict(),
      )
      .max(300),
    legal: z
      .array(
        z
          .object({
            kind,
            amount: chips.optional(),
            min: chips.optional(),
            max: chips.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(4),
  })
  .strict();
const observation = publicObservationSchema;
const menu = z
  .object({ bet: z.string().max(160), raise: z.string().max(160) })
  .strict();
const ranges = z
  .tuple([
    z.record(
      z.string().regex(/^(?:[2-9TJQKA][cdhs]){2}$/),
      z.number().finite().min(0).max(1),
    ),
    z.record(
      z.string().regex(/^(?:[2-9TJQKA][cdhs]){2}$/),
      z.number().finite().min(0).max(1),
    ),
  ])
  .refine((r) => r.every((v) => Object.keys(v).length <= 1326));
export const liveSessionSchema = z
  .object({
    releaseHash: sha,
    sourceHash: sha.optional(),
    generation: z.number().int().min(0).max(1000000),
    native: z
      .object({
        plan: z
          .object({
            sourceHash: sha,
            root: observation,
            board: z.array(z.string()).length(3),
            pot: chips.positive(),
            stack: chips.positive(),
            ranges,
            streetMenus: z
              .object({
                flop: z.tuple([menu, menu]),
                turn: z.tuple([menu, menu]),
                river: z.tuple([menu, menu]),
              })
              .strict(),
          })
          .strict(),
        root: z
          .object({
            schema: z.literal("native-policy-root/1"),
            input: generalPostflopInputSchema,
            inputHash: sha,
            native: z
              .object({
                hash: sha,
                bytes: z.number().int().positive().max(2147483648),
              })
              .strict(),
            summary: z
              .object({
                hash: sha,
                bytes: z.number().int().positive().max(67108864),
              })
              .strict(),
          })
          .strict(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!v.native) return;
    try {
      publicPolicyFacts(v.native.plan.root);
    } catch {
      ctx.addIssue({
        code: "custom",
        message: "invalid live root public ledger",
      });
    }
    if (v.sourceHash !== v.native.plan.sourceHash)
      ctx.addIssue({ code: "custom", message: "live range source differs" });
    for (const field of [
      "board",
      "pot",
      "stack",
      "ranges",
      "streetMenus",
    ] as const)
      if (
        JSON.stringify(v.native.plan[field]) !==
        JSON.stringify(v.native.root.input[field])
      )
        ctx.addIssue({
          code: "custom",
          message: `native root ${field} differs`,
        });
  });
export const livePauseSchema = z
  .object({
    sequence: z.number().int().nonnegative().max(300),
    generation: z.number().int().nonnegative(),
    reason: z.string().min(1).max(100),
    detail: z.string().max(240),
    memory: z
      .object({
        estimatedBytes: z.number().int().positive(),
        budgetBytes: z.number().int().positive().max(2147483648),
      })
      .strict()
      .refine(
        (v) => v.estimatedBytes > v.budgetBytes,
        "memory rejection must exceed budget",
      )
      .optional(),
  })
  .strict();
const model = z
  .object({
    scope: z.literal("given-range-discrete-tree"),
    model: z.string().max(160),
    inputHash: sha,
    solutionHash: sha,
    exploitabilityBb: z.number().finite().nonnegative(),
    targetExploitabilityBb: z.number().finite().positive(),
    conditionalEv: z.literal("unavailable-zero-opponent-reach").optional(),
  })
  .strict();
export const liveDecisionSchema = z
  .object({
    sequence: z.number().int().nonnegative().max(300),
    publicStateHash: sha,
    sourceHash: sha.optional(),
    selectedAction: action,
    distribution: z
      .array(
        z
          .object({
            action,
            frequency: z.number().finite().min(0).max(1),
            evBb: z.number().finite().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(16),
    model: model.optional(),
    frequency: z.number().finite().min(0).max(1),
    elapsedMs: z.number().finite().nonnegative(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const selected = v.distribution.find(
      (a) => JSON.stringify(a.action) === JSON.stringify(v.selectedAction),
    );
    if (
      !selected ||
      selected.frequency !== v.frequency ||
      Math.abs(v.distribution.reduce((s, a) => s + a.frequency, 0) - 1) > 1e-5
    )
      ctx.addIssue({
        code: "custom",
        message: "live action distribution differs",
      });
    if (v.model && v.model.exploitabilityBb > v.model.targetExploitabilityBb)
      ctx.addIssue({ code: "custom", message: "live model quality differs" });
  });
