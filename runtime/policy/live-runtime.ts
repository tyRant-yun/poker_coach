import { readFileSync, mkdirSync, existsSync, renameSync } from "node:fs";
import { resolve, join, relative, isAbsolute } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { botV3Hash } from "../../contracts/bot-v3-hash.ts";
import { generalPostflopInputSchema } from "../../contracts/solver/general-postflop.ts";
import {
  createFlopPolicyPlan,
  followLivePolicy,
  livePolicyContext,
  publicPolicyFacts,
  type PublicObservation,
  type FlopPolicyPlan,
} from "../../engines/policy-core/live.ts";
import type {
  DecisionResult,
  PolicyEngine,
  PolicyAction,
  ComparisonResult,
  RangeResult,
} from "../../engines/policy-core/index.ts";
import type { TurnPath } from "../../contracts/solver/turn.ts";
import { fingerprintFile } from "../blob-file.ts";
import {
  solverPauseDescription,
  type SolverPause,
} from "../../src/modules/play/solver-pause.ts";
import {
  NativePolicyProvider,
  type NativePolicyRoot,
} from "./native-provider.ts";

const fractions = z.tuple([
  z.number().positive().max(100).nullable(),
  z.number().positive().max(100).nullable(),
]);
const bets = z.tuple([z.string().max(160), z.string().max(160)]);
export const solverPolicyConfigSchema = z
  .object({
    schema: z.literal("solver-policy-preview/1"),
    budgetMs: z.number().int().min(500).max(8000),
    maxMemoryBytes: z.number().int().positive().max(2147483648),
    maxIterations: z.number().int().min(1).max(100000),
    targetExploitabilityBb: z.number().positive().max(0.01),
    menus: z
      .object({
        bets: z.object({ flop: bets, turn: bets, river: bets }).strict(),
        raiseRootPotFractions: z
          .object({ flop: fractions, turn: fractions, river: fractions })
          .strict(),
        raiseCap: z.number().int().min(1).max(3),
      })
      .strict(),
  })
  .strict();
export type SolverPolicyConfig = z.infer<typeof solverPolicyConfigSchema>;
type StoredRoot = Omit<NativePolicyRoot, "native" | "summary"> & {
  native: { hash: string; bytes: number };
  summary: { hash: string; bytes: number };
};
export type LiveSolverSession = {
  releaseHash: string;
  sourceHash?: string;
  generation: number;
  native?: { plan: FlopPolicyPlan; root: StoredRoot };
};
export type LiveSolverPause = SolverPause;
export type LiveSolverDecision = {
  sequence: number;
  publicStateHash: string;
  sourceHash?: string;
  selectedAction: PolicyAction;
  distribution: NonNullable<DecisionResult["actions"]>;
  model?: DecisionResult["model"];
  frequency: number;
  elapsedMs: number;
};
export type LiveDecisionResult =
  | { status: "action"; action: PolicyAction; evidence: LiveSolverDecision }
  | { status: "paused"; pause: LiveSolverPause };
export type LivePolicyReview = {
  comparison: ComparisonResult;
  actorRange?: RangeResult;
  opponentRange?: RangeResult;
  path?: TurnPath;
  binding: {
    executionReleaseHash: string;
    readerReleaseHash: string;
    sourceHash?: string;
    inputHash?: string;
    solutionHash?: string;
  };
};

/** Product orchestration only. Strategies, sampling, public adaptation and path
 * semantics live in the pinned core; the profile is one replaceable data file.
 */
export class LivePolicyRuntime {
  readonly native = new NativePolicyProvider();
  readonly config: SolverPolicyConfig;
  readonly releaseHash: string;
  constructor(
    private directory: string,
    private policy: () => PolicyEngine,
    config?: unknown,
  ) {
    this.config = solverPolicyConfigSchema.parse(
      config ??
        JSON.parse(readFileSync(resolve("config/solver-policy.json"), "utf8")),
    );
    const components = JSON.parse(
      readFileSync(resolve("components.lock.json"), "utf8"),
    ).components;
    this.releaseHash = botV3Hash({
      config: this.config,
      policyCore: components.policyCore,
      solver: components.solver.commit,
    });
  }
  close() {
    this.native.close();
  }
  cancel() {
    this.native.cancel();
  }
  newSession(): LiveSolverSession {
    return { releaseHash: this.releaseHash, generation: 0 };
  }
  private persist(root: NativePolicyRoot): StoredRoot {
    const jobs = resolve(this.directory, "policy-jobs"),
      blobs = resolve(this.directory, "policy-blobs");
    mkdirSync(blobs, { recursive: true });
    const store = (file: NativePolicyRoot["native"]) => {
      const path = resolve(file.path),
        delta = relative(jobs, path);
      if (
        !delta ||
        isAbsolute(delta) ||
        delta === ".." ||
        delta.startsWith("..\\") ||
        delta.startsWith("../") ||
        !/^[0-9a-f]{64}$/.test(file.hash)
      )
        throw Error("unsafe provider-owned artifact path");
      const target = join(blobs, file.hash);
      if (existsSync(target)) {
        const actual = fingerprintFile(target, 2147483648);
        if (actual.hash !== file.hash || actual.bytes !== file.bytes)
          throw Error("provider artifact differs");
      } else renameSync(path, target);
      return { hash: file.hash, bytes: file.bytes };
    };
    return {
      ...root,
      native: store(root.native),
      summary: store(root.summary),
    };
  }
  private hydrate(root: StoredRoot): NativePolicyRoot {
    const file = (f: { hash: string; bytes: number }) => {
      if (!/^[0-9a-f]{64}$/.test(f.hash))
        throw Error("provider artifact identity invalid");
      return { ...f, path: join(this.directory, "policy-blobs", f.hash) };
    };
    return { ...root, native: file(root.native), summary: file(root.summary) };
  }
  /** Read-only post-hand comparison. Never starts a search or replaces a root. */
  async review(options: {
    handId: string;
    sequence: number;
    observation: PublicObservation;
    ownCards: string[];
    actual: { kind: PolicyAction["kind"]; amount?: number };
    session: LiveSolverSession;
    cancelled?: () => boolean;
  }): Promise<LivePolicyReview> {
    const session = options.session,
      binding: LivePolicyReview["binding"] = {
        executionReleaseHash: session.releaseHash,
        readerReleaseHash: this.releaseHash,
        sourceHash: session.sourceHash,
        ...(session.native
          ? {
              inputHash: session.native.root.inputHash,
              solutionHash: session.native.root.native.hash,
            }
          : {}),
      };
    try {
      if (!session.sourceHash)
        throw Error("本手未固定策略来源，不能改用当前来源补评。");
      const s = publicPolicyFacts(options.observation),
        deadline = Date.now() + this.config.budgetMs,
        check = () => {
          if (options.cancelled?.() || Date.now() >= deadline)
            throw Error("策略读取已取消或超时；未补算替代解。");
        },
        context = livePolicyContext(
          s,
          session.sourceHash,
          s.street
            ? botV3Hash([
                "review",
                options.handId,
                options.sequence,
                binding,
                s,
              ])
            : undefined,
        );
      check();
      let path: TurnPath | undefined;
      if (s.street) {
        if (!session.native)
          throw Error("本手没有保存合格的原生多街解；未调用旧复盘模型替代。");
        const root = this.hydrate(session.native.root),
          followed = await followLivePolicy(
            session.native.plan,
            s,
            async (path) => {
              check();
              const q = await this.native.inspect({
                root,
                path,
                deadlineAtUnixMs: deadline,
              });
              if (q.status !== "ready" || !q.node) throw Error(q.reason);
              return q.node;
            },
          );
        path = followed.path;
        check();
        const q = await this.native.query({
          root,
          context,
          path,
          deadlineAtUnixMs: deadline,
        });
        if (q.status !== "ready") throw Error(q.reason);
      }
      check();
      const engine = this.policy(),
        comparison = engine.compare(context, options.ownCards, {
          position: context.position,
          ...options.actual,
        }),
        actorRange = engine.range(context, { allowApproximateDepth: false }),
        opponentRange = engine.range(context, {
          allowApproximateDepth: false,
          position: context.position === "BB" ? "BTN/SB" : "BB",
        });
      check();
      return { comparison, actorRange, opponentRange, path, binding };
    } catch (e) {
      return {
        comparison: { status: "unavailable", reason: (e as Error).message },
        binding,
      };
    }
  }
  async decide(options: {
    handId: string;
    sequence: number;
    observation: PublicObservation;
    ownCards: string[];
    seed: string;
    session: LiveSolverSession;
    flopRoot: () => Promise<PublicObservation>;
  }): Promise<LiveDecisionResult> {
    const started = performance.now(),
      s = publicPolicyFacts(options.observation),
      session = options.session,
      deadline = Date.now() + this.config.budgetMs;
    session.generation++;
    const pause = (
      reason: string,
      memory?: SolverPause["memory"],
    ): LiveDecisionResult => ({
      status: "paused",
      pause: {
        sequence: options.sequence,
        generation: session.generation,
        reason,
        ...(memory ? { memory } : {}),
        detail: solverPauseDescription({
          reason,
          memory,
          detail:
            reason === "off-tree"
              ? "实际尺寸不在当前固定树中，未近似替换。"
              : reason === "memory-limit"
                ? "完整范围与当前多街树超过内存预算，未删牌凑容量。"
                : reason === "budget-exhausted"
                  ? "计算预算内未得到合格策略，原决定已保留。"
                  : reason === "release-changed"
                    ? "策略版本已变化，本手未混用新旧策略。"
                    : "当前节点没有可执行的合格策略，原决定已保留。",
        }),
      },
    });
    const check = () => {
      if (Date.now() >= deadline) throw Error("BUDGET_EXHAUSTED");
    };
    try {
      if (session.releaseHash !== this.releaseHash)
        return pause("release-changed");
      const context = () =>
        livePolicyContext(
          s,
          session.sourceHash,
          s.street
            ? botV3Hash([
                options.handId,
                options.sequence,
                session.releaseHash,
                session.sourceHash,
                session.native?.root.inputHash,
                publicPolicyFacts(s),
              ])
            : undefined,
        );
      const draw =
        Number(
          BigInt(
            `0x${botV3Hash([options.seed, session.releaseHash, options.handId, options.sequence]).slice(0, 14)}`,
          ) >> 3n,
        ) /
        2 ** 53;
      let result = this.policy().decide(
        context(),
        options.ownCards,
        draw,
        s.legal,
      );
      if (result.status !== "available" && s.street) {
        if (!session.native) {
          const rootFacts = publicPolicyFacts(await options.flopRoot());
          check();
          const plan = createFlopPolicyPlan(
            rootFacts,
            this.policy(),
            this.config.menus,
            session.sourceHash,
          );
          session.sourceHash = plan.sourceHash;
          const rootContext = livePolicyContext(
            rootFacts,
            plan.sourceHash,
            botV3Hash([
              options.handId,
              "root",
              session.releaseHash,
              plan.sourceHash,
              rootFacts,
            ]),
          );
          const input = generalPostflopInputSchema.parse({
            schemaVersion: 8,
            caseId: options.handId,
            board: plan.board,
            pot: plan.pot,
            stack: plan.stack,
            ranges: plan.ranges,
            streetMenus: plan.streetMenus,
            limits: {
              maxIterations: this.config.maxIterations,
              targetExploitability:
                this.config.targetExploitabilityBb * s.bigBlind,
              maxMemoryBytes: this.config.maxMemoryBytes,
              maxSeconds: Math.max(
                1,
                Math.ceil((deadline - Date.now()) / 1000),
              ),
            },
            locks: [],
          });
          const jobs = join(this.directory, "policy-jobs");
          mkdirSync(jobs, { recursive: true });
          const prepared = await this.native.prepare({
            context: rootContext,
            input,
            directory: join(jobs, randomUUID()),
            deadlineAtUnixMs: deadline,
          });
          if (prepared.root)
            session.native = { plan, root: this.persist(prepared.root) };
          if (prepared.status !== "ready") throw Error(prepared.reason);
          check();
        }
        const root = this.hydrate(session.native!.root);
        const followed = await followLivePolicy(
          session.native!.plan,
          s,
          async (path) => {
            check();
            const q = await this.native.inspect({
              root,
              path,
              deadlineAtUnixMs: deadline,
            });
            if (q.status !== "ready" || !q.node) throw Error(q.reason);
            return q.node;
          },
        );
        check();
        const queried = await this.native.query({
          root,
          context: context(),
          path: followed.path,
          deadlineAtUnixMs: deadline,
        });
        if (queried.status !== "ready") throw Error(queried.reason);
        check();
        result = this.policy().decide(
          context(),
          options.ownCards,
          draw,
          s.legal,
        );
      }
      if (
        result.status !== "available" ||
        !result.selectedAction ||
        result.frequency === undefined
      )
        return pause("coverage-missing");
      if (!s.street && result.source) session.sourceHash = result.source.hash;
      check();
      return {
        status: "action",
        action: result.selectedAction,
        evidence: {
          sequence: options.sequence,
          publicStateHash: botV3Hash(s),
          sourceHash: result.source?.hash,
          selectedAction: result.selectedAction,
          distribution: result.actions!,
          model: result.model,
          frequency: result.frequency,
          elapsedMs: performance.now() - started,
        },
      };
    } catch (e) {
      const message = (e as Error).message;
      const allocation =
        /uncompressed=(\d+) bytes, compressed-estimate=(\d+) bytes, compression-enabled=(true|false), budget=(\d+) bytes/.exec(
          message,
        );
      const estimatedBytes = allocation
          ? Number(allocation[allocation[3] === "true" ? 2 : 1])
          : NaN,
        budgetBytes = allocation ? Number(allocation[4]) : NaN;
      const memory =
        Number.isSafeInteger(estimatedBytes) &&
        Number.isSafeInteger(budgetBytes) &&
        estimatedBytes > budgetBytes &&
        budgetBytes > 0
          ? { estimatedBytes, budgetBytes }
          : undefined;
      return pause(
        /off-tree/i.test(message)
          ? "off-tree"
          : /allocation|memory|skeleton bytes/i.test(message)
            ? "memory-limit"
            : /budget|deadline|time-limit/i.test(message)
              ? "budget-exhausted"
              : /quality/i.test(message)
                ? "quality-insufficient"
                : /RESOURCE_LIMIT/.test(message)
                  ? "resource-busy"
                  : /ENOENT|artifact|hash|identity/i.test(message)
                    ? "artifact-invalid"
                    : "coverage-missing",
        memory,
      );
    }
  }
}
