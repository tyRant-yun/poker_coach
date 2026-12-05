import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { hash } from "../store.ts";
import {
  PolicyRegistry,
  type PolicyAction,
  type ActionFrequency,
  type ComparisonResult,
  type RangeResult,
} from "../../engines/policy-core/index.ts";
import {
  publicPolicyFacts,
  livePolicyContext,
  type PublicObservation,
} from "../../engines/policy-core/live.ts";
import {
  PracticalPolicyEngine,
  practicalCombos,
  practicalCombo,
  practicalFrequencies,
  preparePracticalSnapshot,
  validatePracticalProfile,
  type PracticalProfile,
  type PracticalSnapshot,
} from "../../engines/policy-core/practical.ts";
import { publicObservationSchema } from "./session-schema.ts";

export const practicalProfileSchema = z
  .object({
    version: z.literal("hu-practical/1"),
    equitySamples: z.number().int().min(16).max(512),
    openBb: z.number().finite(),
    threeBetMultiplier: z.number().finite(),
    betPotFractions: z.tuple([z.number(), z.number(), z.number()]),
    realization: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    valueEquity: z.number(),
    transitionWidth: z.number(),
    humanActionNoise: z.number(),
    bluffEquity: z.number(),
    bluffWidth: z.number(),
    bluffWeight: z.number(),
    improvementAggression: z.number(),
    openEquity: z.number(),
    openAggression: z.number(),
    outOfPositionPenalty: z.number(),
  })
  .strict()
  .superRefine((p, c) => {
    try {
      validatePracticalProfile(p);
    } catch {
      c.addIssue({ code: "custom", message: "invalid practical profile" });
    }
  });
const rangeSchema = z
  .record(
    z.string().regex(/^(?:[2-9TJQKA][cdhs]){2}$/),
    z.number().finite().min(0).max(1),
  )
  .refine((r) => Object.keys(r).length <= 1326);
const actionSchema = z
  .object({
    position: z.enum(["BB", "BTN/SB"]),
    kind: z.enum(["fold", "check", "call", "raise"]),
    amount: z.number().int().positive().optional(),
  })
  .strict();
const actionFrequencySchema = z
  .object({
    action: actionSchema,
    frequency: z.number().finite().min(0).max(1),
  })
  .strict();
export const practicalSessionSchema = z
  .object({
    schema: z.literal("practical-session/1"),
    releaseHash: z.string().regex(/^[0-9a-f]{64}$/),
    componentHash: z.string().regex(/^[0-9a-f]{64}$/),
    profile: practicalProfileSchema,
    fixedSourceHash: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    initialRanges: z.tuple([rangeSchema, rangeSchema]),
    ranges: z.tuple([rangeSchema, rangeSchema]),
    steps: z
      .array(
        z
          .object({
            sequence: z.number().int().nonnegative().max(300),
            observation: publicObservationSchema,
            action: actionSchema,
            method: z.enum(["fixed-reference", "theory-approximation"]),
            weights: rangeSchema,
            sourceHash: z.string().optional(),
            distribution: z.array(actionFrequencySchema).max(16).optional(),
            equity: z.number().min(0).max(1).optional(),
            standardError: z.number().nonnegative().optional(),
            elapsedMs: z.number().nonnegative().optional(),
          })
          .strict(),
      )
      .max(300),
  })
  .strict()
  .superRefine((s, c) => {
    if (
      s.releaseHash !==
      hash({ profile: s.profile, componentHash: s.componentHash })
    )
      c.addIssue({
        code: "custom",
        message: "practical release/profile binding differs",
      });
    for (const [i, step] of s.steps.entries())
      if (
        step.sequence !== i ||
        step.observation.history.length !== i ||
        step.action.position !==
          (step.observation.actor === step.observation.dealerSeat
            ? "BTN/SB"
            : "BB")
      )
        c.addIssue({
          code: "custom",
          message: "practical public sequence differs",
        });
  });
export type PracticalSession = z.infer<typeof practicalSessionSchema>;
type Step = PracticalSession["steps"][number];
type Evidence = Pick<
  Step,
  | "method"
  | "sourceHash"
  | "distribution"
  | "equity"
  | "standardError"
  | "elapsedMs"
>;
const publicRange = (board: readonly string[]) =>
  Object.fromEntries(
    practicalCombos
      .filter(
        (c) => !board.includes(c.slice(0, 2)) && !board.includes(c.slice(2)),
      )
      .map((c) => [c, 1]),
  );
const role = (s: PublicObservation) => (s.actor === s.dealerSeat ? 1 : 0);
const position = (s: PublicObservation) =>
  role(s) === 0 ? ("BB" as const) : ("BTN/SB" as const);
const bareActions = (a: ActionFrequency[]) =>
  a.map((x) => ({ action: x.action, frequency: x.frequency }));

/** Product lifecycle only. All equity, menus, probabilities and sampling are in the pinned core. */
export class PracticalPolicyRuntime {
  readonly profile: PracticalProfile;
  readonly releaseHash: string;
  readonly componentHash: string;
  readonly engine: PracticalPolicyEngine;
  private snapshots = new Map<string, PracticalSnapshot>();
  constructor(private registry: PolicyRegistry) {
    this.profile = practicalProfileSchema.parse(
      JSON.parse(readFileSync(resolve("config/practical-policy.json"), "utf8")),
    );
    this.componentHash = hash(
      JSON.parse(readFileSync(resolve("components.lock.json"), "utf8"))
        .components.policyCore,
    );
    this.releaseHash = hash({
      profile: this.profile,
      componentHash: this.componentHash,
    });
    this.engine = new PracticalPolicyEngine((c) =>
      this.snapshots.get(c.postflopStateHash ?? ""),
    );
    try {
      registry.get(this.engine.id);
      registry.replace(this.engine);
    } catch {
      registry.register(this.engine);
    }
  }
  close() {
    this.snapshots.clear();
  }
  newSession(raw: PublicObservation): PracticalSession {
    const s = publicPolicyFacts(raw),
      c = livePolicyContext(s),
      fixed = this.registry.get("fixed-table/1"),
      a = fixed.range(c, { allowApproximateDepth: false, position: "BB" }),
      b = fixed.range(c, { allowApproximateDepth: false, position: "BTN/SB" });
    const exact =
      a.status === "available" &&
      b.status === "available" &&
      !a.approximate &&
      !b.approximate &&
      a.source?.hash === b.source?.hash;
    const ranges: PracticalSession["ranges"] = exact
      ? [a.weights!, b.weights!]
      : [publicRange(s.board), publicRange(s.board)];
    return {
      schema: "practical-session/1",
      releaseHash: this.releaseHash,
      componentHash: this.componentHash,
      profile: structuredClone(this.profile),
      ...(exact ? { fixedSourceHash: a.source!.hash } : {}),
      initialRanges: structuredClone(ranges),
      ranges,
      steps: [],
    };
  }
  private context(
    id: string,
    raw: PublicObservation,
    session: PracticalSession,
    ranges = session.ranges,
  ) {
    const s = publicPolicyFacts(raw);
    return livePolicyContext(
      s,
      session.fixedSourceHash,
      hash([id, session.releaseHash, s, ranges]),
    );
  }
  private check(raw: PublicObservation, session: PracticalSession) {
    if (session.releaseHash !== this.releaseHash)
      throw Error("近似策略版本已变化，请保留本手并在原版本继续或新开练习");
    if (session.steps.length !== raw.history.length)
      throw Error("近似策略公开行动序列不一致");
  }
  private prepare(
    id: string,
    raw: PublicObservation,
    session: PracticalSession,
    ranges = session.ranges,
  ) {
    const context = this.context(id, raw, session, ranges),
      key = context.postflopStateHash!;
    let snapshot = this.snapshots.get(key);
    if (!snapshot) {
      snapshot = preparePracticalSnapshot({
        context,
        observation: raw,
        ranges,
        sourceHash: session.releaseHash,
        profile: session.profile,
      });
      this.snapshots.set(key, snapshot);
      while (this.snapshots.size > 2)
        this.snapshots.delete(this.snapshots.keys().next().value!);
    }
    return snapshot;
  }
  choose(
    id: string,
    raw: PublicObservation,
    cards: readonly string[],
    session: PracticalSession,
  ) {
    const started = performance.now(),
      s = publicPolicyFacts(raw);
    this.check(s, session);
    const context = this.context(id, s, session),
      random =
        Number(
          BigInt(
            `0x${hash([id, s.history.length, session.releaseHash, "practical-action"]).slice(0, 14)}`,
          ) >> 3n,
        ) /
        2 ** 53;
    const fixed = this.registry.get("fixed-table/1");
    if (s.street === 0) {
      const d = fixed.decide(context, cards, random, s.legal);
      if (d.status === "available" && d.selectedAction && d.actions) {
        session.fixedSourceHash ??= d.source?.hash;
        return {
          action: d.selectedAction,
          evidence: {
            method: "fixed-reference" as const,
            sourceHash: d.source?.hash,
            distribution: bareActions(d.actions),
            elapsedMs: performance.now() - started,
          },
        };
      }
    }
    const snapshot = this.prepare(id, s, session),
      d = this.registry
        .get(this.engine.id)
        .decide(snapshot.context, cards, random, s.legal);
    if (d.status !== "available" || !d.selectedAction || !d.actions)
      throw Error(d.reason ?? "近似策略当前手牌不可用");
    const row = snapshot.rows[practicalCombo(cards)];
    return {
      action: d.selectedAction,
      evidence: {
        method: "theory-approximation" as const,
        sourceHash: session.releaseHash,
        distribution: bareActions(d.actions),
        equity: row?.equity,
        standardError: row?.standardError,
        elapsedMs: performance.now() - started,
      },
    };
  }
  observe(
    id: string,
    raw: PublicObservation,
    actual: { kind: PolicyAction["kind"]; amount?: number },
    session: PracticalSession,
    human: boolean,
    evidence?: Evidence,
  ) {
    const s = publicPolicyFacts(raw);
    this.check(s, session);
    const c = this.context(id, s, session),
      p = role(s),
      action: PolicyAction = {
        position: position(s),
        kind: actual.kind,
        ...(actual.kind === "raise" ? { amount: actual.amount } : {}),
      },
      fixed = this.registry.get("fixed-table/1");
    let before: Record<string, number> | undefined,
      after: Record<string, number> | undefined,
      method: Step["method"] = "theory-approximation",
      sourceHash: string | undefined;
    if (s.street === 0) {
      const a = fixed.range(c, { allowApproximateDepth: false }),
        b = fixed.range(
          { ...c, path: [...c.path, action] },
          { allowApproximateDepth: false },
        );
      if (
        a.status === "available" &&
        b.status === "available" &&
        !a.approximate &&
        !b.approximate &&
        a.source?.hash === b.source?.hash
      ) {
        before = a.weights;
        after = b.weights;
        method = "fixed-reference";
        sourceHash = a.source?.hash;
        session.fixedSourceHash ??= sourceHash;
      }
    }
    const snapshot = after ? undefined : this.prepare(id, s, session),
      weights: Record<string, number> = {};
    for (const [combo, w] of Object.entries(session.ranges[p])) {
      if (
        w <= 0 ||
        s.board.includes(combo.slice(0, 2)) ||
        s.board.includes(combo.slice(2))
      )
        continue;
      let likelihood = 0;
      if (after && before)
        likelihood =
          (before[combo] ?? 0) > 0 ? (after[combo] ?? 0) / before[combo] : 0;
      else {
        const row = snapshot!.rows[combo];
        if (row) {
          const menu = snapshot!.actions.map((a) =>
              a.kind === "raise" && actual.kind === "raise"
                ? { ...a, amount: actual.amount }
                : a,
            ),
            i = menu.findIndex((a) => a.kind === actual.kind);
          if (i >= 0)
            likelihood = practicalFrequencies(s, session.profile, menu, row)[i];
        }
      }
      const noise = human ? session.profile.humanActionNoise : 0;
      likelihood =
        (1 - noise) * Math.max(0, Math.min(1, likelihood)) +
        noise / Math.max(1, s.legal.length);
      weights[combo] = w * likelihood;
    }
    session.ranges[p] = weights;
    session.steps.push({
      sequence: s.history.length,
      observation: publicObservationSchema.parse(s),
      action,
      method,
      weights,
      ...(sourceHash ? { sourceHash } : {}),
      ...evidence,
    });
  }
  review(
    id: string,
    session: PracticalSession,
    sequence: number,
    cards: readonly string[],
  ) {
    if (session.releaseHash !== this.releaseHash)
      throw Error(
        "原近似策略版本与当前版本不同，保留历史记录，不用新策略冒充原策略复盘",
      );
    const step = session.steps[sequence];
    if (!step) throw Error("原近似策略决定不存在");
    const ranges = structuredClone(session.initialRanges);
    for (const previous of session.steps.slice(0, sequence)) {
      ranges[role(previous.observation)] = previous.weights;
    }
    const c = this.context(id, step.observation, session, ranges),
      fixed = this.registry.get("fixed-table/1");
    let comparison: ComparisonResult;
    if (step.method === "fixed-reference") {
      const d = fixed.compare(c, cards, step.action);
      comparison = {
        status: d.status,
        source: d.source,
        reason: d.reason,
        frequency: d.frequency,
        actions: d.actions ? bareActions(d.actions) : undefined,
      };
    } else {
      const node = this.prepare(id, step.observation, session, ranges);
      comparison = this.registry
        .get(this.engine.id)
        .compare(node.context, cards, step.action);
    }
    const range = (p: 0 | 1): RangeResult => ({
      status: "available",
      weights: Object.fromEntries(
        Object.entries(ranges[p]).filter(
          ([h, w]) =>
            w > 0 &&
            !step.observation.board.includes(h.slice(0, 2)) &&
            !step.observation.board.includes(h.slice(2)),
        ),
      ),
      approximate: true,
      adjustments: ["理论近似范围估计，不作GTO EV评分"],
      path: c.path,
      source: {
        hash: session.releaseHash,
        name: "HU理论近似范围模型",
        depthBb: Math.min(...c.startingStacks) / c.bigBlind,
      },
    });
    const previousRanges = structuredClone(session.initialRanges),
      lineage = session.steps
        .slice(0, sequence)
        .map((previous) => {
          const p = role(previous.observation),
            board = previous.observation.board;
          const before = Object.entries(previousRanges[p])
            .filter(
              ([c, w]) =>
                w > 0 &&
                !board.includes(c.slice(0, 2)) &&
                !board.includes(c.slice(2)),
            )
            .reduce((n, [, w]) => n + w, 0);
          const after = Object.values(previous.weights).reduce(
            (n, w) => n + w,
            0,
          );
          previousRanges[p] = previous.weights;
          return {
            sequence: previous.sequence,
            street: previous.observation.street,
            position: previous.action.position,
            action:
              previous.action.kind === "raise"
                ? `Raise(${previous.action.amount})`
                : previous.action.kind,
            remaining: Object.values(previous.weights).filter((w) => w > 0)
              .length,
            retainedFrequency: before > 0 ? after / before : undefined,
            reason:
              previous.method === "fixed-reference"
                ? "同深度翻前参考表的动作似然"
                : "范围权益、底池赔率与位置的近似动作似然",
          };
        })
        .filter((previous) => previous.position !== step.action.position);
    return {
      comparison,
      lineage,
      actorRange: range(role(step.observation)),
      opponentRange: range((1 - role(step.observation)) as 0 | 1),
      binding: {
        executionReleaseHash: session.releaseHash,
        readerReleaseHash: this.releaseHash,
        sourceHash: session.fixedSourceHash,
      },
      practical: {
        method: step.method,
        sourceHash: step.sourceHash,
        equity: step.equity,
        standardError: step.standardError,
        samples: session.profile.equitySamples,
      },
    };
  }
}
