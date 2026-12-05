import { readFileSync } from "node:fs";
import {
  NativePolicyEngine,
  type NativePolicySnapshot,
  type PolicyContext,
  type PolicyAction,
} from "../../engines/policy-core/index.ts";
import {
  generalPostflopInputSchema,
  type GeneralPostflopInput,
} from "../../contracts/solver/general-postflop.ts";
import type { TurnPath } from "../../contracts/solver/turn.ts";
import { botV3Hash } from "../../contracts/bot-v3-hash.ts";
import { startEngine } from "../engines/process-runner.ts";
import { TurnPageCache } from "../engines/turn-page-access.ts";

import { createHash } from "node:crypto";
import { fingerprintFile } from "../blob-file.ts";
type FileIdentity = { path: string; hash: string; bytes: number };
export type NativePolicyRoot = {
  schema: "native-policy-root/1";
  input: GeneralPostflopInput;
  inputHash: string;
  native: FileIdentity;
  summary: FileIdentity;
};
type Preparation = {
  context: PolicyContext;
  input: GeneralPostflopInput;
  directory: string;
  path?: TurnPath;
  amountOffset?: number;
  deadlineAtUnixMs: number;
};
type NodePreparation = Omit<Preparation, "input" | "directory"> & {
  root: NativePolicyRoot;
};
type InspectOptions = {
  root: NativePolicyRoot;
  path: TurnPath;
  deadlineAtUnixMs: number;
};
export type NativePreparationResult = {
  status: "ready" | "unavailable";
  reason?: string;
  elapsedMs: number;
  inputHash?: string;
  solutionHash?: string;
  root?: NativePolicyRoot;
  node?: {
    kind: "chance" | "decision" | "terminal";
    board: string[];
    player: 0 | 1 | null;
    actions: string[];
    invested: [number, number];
  };
};
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
/** Fresh public-range search and reads of its SAME immutable tree. No answer DB. */
export class NativePolicyProvider {
  private snapshots = new Map<string, NativePolicySnapshot>();
  private active?: { controller: AbortController; interrupt?: () => void };
  readonly engine = new NativePolicyEngine((c) =>
    this.snapshots.get(c.postflopStateHash ?? ""),
  );
  cancel() {
    this.active?.controller.abort();
    this.active?.interrupt?.();
  }
  close() {
    this.cancel();
    this.snapshots.clear();
  }
  private async operation(
    deadline: number,
    key: string | undefined,
    work: (
      signal: AbortSignal,
      check: () => void,
      bind: (interrupt: () => void) => void,
    ) => Promise<Omit<NativePreparationResult, "status" | "elapsedMs">>,
  ): Promise<NativePreparationResult> {
    const started = performance.now(),
      elapsed = () => performance.now() - started;
    if (key) this.snapshots.delete(key);
    if (this.active)
      return {
        status: "unavailable",
        reason: "RESOURCE_LIMIT: provider already searching",
        elapsedMs: elapsed(),
      };
    const state = {
      controller: new AbortController(),
      interrupt: undefined as (() => void) | undefined,
    };
    this.active = state;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      if (state.controller.signal.aborted || Date.now() >= deadline)
        throw Error(
          "BUDGET_EXHAUSTED: native policy preparation cancelled or expired",
        );
    };
    try {
      const remaining = deadline - Date.now();
      if (remaining <= 0 || remaining > 8000)
        throw Error("invalid native policy deadline");
      timer = setTimeout(() => {
        state.controller.abort();
        state.interrupt?.();
      }, remaining);
      const result = await work(state.controller.signal, check, (interrupt) => {
        state.interrupt = interrupt;
      });
      check();
      return { status: "ready", ...result, elapsedMs: elapsed() };
    } catch (e) {
      return {
        status: "unavailable",
        reason: (e as Error).message,
        elapsedMs: elapsed(),
      };
    } finally {
      if (timer) clearTimeout(timer);
      if (this.active === state) this.active = undefined;
    }
  }
  private readRoot(root: NativePolicyRoot) {
    if (root.schema !== "native-policy-root/1")
      throw Error("native root schema differs");
    const input = generalPostflopInputSchema.parse(root.input);
    if (digest(Buffer.from(JSON.stringify(input))) !== root.inputHash)
      throw Error("native root input hash differs");
    const summaryFile = fingerprintFile(root.summary.path, 67108864);
    if (
      summaryFile.hash !== root.summary.hash ||
      summaryFile.bytes !== root.summary.bytes
    )
      throw Error("native root summary identity differs");
    const summary = JSON.parse(readFileSync(root.summary.path, "utf8"));
    if (
      summary.identity?.specHash !== root.inputHash ||
      botV3Hash(summary.input) !== botV3Hash(input) ||
      summary.targetModel !== "hu-general-postflop/8" ||
      summary.valueModel !== "exact-postflop-runouts-all-street-menus/8"
    )
      throw Error("native result identity differs");
    if (
      summary.stopReason !== "quality-target" ||
      !Number.isFinite(summary.exploitability) ||
      summary.exploitability < 0 ||
      summary.exploitability > input.limits.targetExploitability
    )
      throw Error("quality-insufficient native policy");
    return { input, summary };
  }
  async prepare(options: Preparation): Promise<NativePreparationResult> {
    return this.operation(
      options.deadlineAtUnixMs,
      options.context.postflopStateHash,
      async (signal, check, bind) => {
        const input = generalPostflopInputSchema.parse(options.input);
        if (
          input.ranges.some((r) => Object.values(r).some((w) => w < 0 || w > 1))
        )
          throw Error("native policy ranges require reach factors in [0,1]");
        const run = startEngine(input, { directory: options.directory });
        bind(run.interrupt);
        const result = await run.result;
        check();
        if (result.status !== "completed" || !result.summary || !result.native)
          throw Error(result.error ?? `native worker ${result.status}`);
        const root: NativePolicyRoot = {
          schema: "native-policy-root/1",
          input,
          inputHash: result.identity.specHash,
          native: result.native,
          summary: result.summary,
        };
        return this.materialize({ ...options, root }, signal, check);
      },
    );
  }
  async query(options: NodePreparation): Promise<NativePreparationResult> {
    return this.operation(
      options.deadlineAtUnixMs,
      options.context.postflopStateHash,
      (signal, check) => this.materialize(options, signal, check),
    );
  }
  async inspect(options: InspectOptions): Promise<NativePreparationResult> {
    return this.operation(
      options.deadlineAtUnixMs,
      undefined,
      async (signal, check) => {
        const { input, summary } = this.readRoot(options.root),
          cards = summary.privateCards as [string[], string[]],
          cache = new TurnPageCache();
        const context = {
          version: 8 as const,
          board: input.board,
          nativeFile: options.root.native.path,
          nativeHash: options.root.native.hash,
          inputHash: options.root.inputHash,
          counts: cards.map((h) => h.length) as [number, number],
          cards,
        };
        const selection = { player: 0 as const, indices: [] };
        await cache.prepare(context, options.path, selection, {
          deadlineAtUnixMs: options.deadlineAtUnixMs,
          signal,
        });
        check();
        return {
          node: cache.get(context, options.path, selection)!.node,
          root: options.root,
          inputHash: options.root.inputHash,
          solutionHash: options.root.native.hash,
        };
      },
    );
  }
  private async materialize(
    options: NodePreparation,
    signal: AbortSignal,
    checkDeadline: () => void,
  ): Promise<Omit<NativePreparationResult, "status" | "elapsedMs">> {
    const root = options.root,
      { input, summary } = this.readRoot(root),
      c = structuredClone(options.context),
      path = options.path ?? [];
    const result = {
      identity: { specHash: root.inputHash },
      native: root.native,
    };
    if (c.players !== 2 || !/^[0-9a-f]{64}$/.test(c.postflopStateHash ?? ""))
      throw Error("current native HU public context required");
    if (
      botV3Hash([
        ...input.board,
        ...path.flatMap((s) => (s.kind === "deal" ? [s.card] : [])),
      ]) !== botV3Hash(c.board)
    )
      throw Error("public board/path binding differs");
    const cards = summary.privateCards as [string[], string[]];
    if (
      !Array.isArray(cards) ||
      cards.length !== 2 ||
      cards.some((h) => !Array.isArray(h) || h.length > 1176)
    )
      throw Error("native card mapping differs");
    const cache = new TurnPageCache(),
      nativeContext = {
        version: 8 as const,
        board: input.board,
        nativeFile: result.native.path,
        nativeHash: result.native.hash,
        inputHash: result.identity.specHash,
        counts: cards.map((h) => h.length) as [number, number],
        cards,
      };
    const ranges: NativePolicySnapshot["ranges"] = [{}, {}],
      rows: NativePolicySnapshot["rows"] = {};
    const actor = c.position === "BB" ? 0 : 1;
    let actions: PolicyAction[] | undefined;
    for (const player of [0, 1] as const)
      for (let offset = 0; offset < cards[player].length; offset += 100) {
        checkDeadline();
        const selection = {
          player,
          indices: Array.from(
            { length: Math.min(100, cards[player].length - offset) },
            (_, i) => offset + i,
          ),
        };
        await cache.prepare(nativeContext, path, selection, {
          deadlineAtUnixMs: options.deadlineAtUnixMs,
          signal: signal,
        });
        checkDeadline();
        const page = cache.get(nativeContext, path, selection)!;
        if (
          page.node.kind !== "decision" ||
          page.node.player !== actor ||
          botV3Hash(page.node.board) !== botV3Hash(c.board)
        )
          throw Error("native actor/board differs");
        if (!actions)
          actions = page.node.actions.map((name) => {
            const kind = name.toLowerCase();
            if (["check", "call", "fold"].includes(kind))
              return {
                position: c.position,
                kind: kind as "check" | "call" | "fold",
              };
            const wager = /^(?:Bet|Raise|AllIn)\((\d+)\)$/.exec(name);
            if (!wager) throw Error("unrecognized native action");
            return {
              position: c.position,
              kind: "raise",
              amount: Number(wager[1]) + (options.amountOffset ?? 0),
            };
          });
        for (const row of page.rows) {
          ranges[player][row.combo] = row.weight;
          if (player === actor && row.weight > 0) {
            if (!row.strategy || (row.compatibleMass > 0 && !row.actionEv))
              throw Error("native row unavailable");
            rows[row.combo] = {
              frequencies: row.strategy,
              ...(row.compatibleMass > 0
                ? { actionEvBb: row.actionEv!.map((ev) => ev / c.bigBlind) }
                : {}),
            };
          }
        }
      }
    const snapshot: NativePolicySnapshot = {
      policyCompleteness: "original-fixed-tree",
      context: c,
      source: {
        hash: result.native.hash,
        name: "原生声明多街树 · 非完整扑克GTO",
        depthBb: Math.min(...c.startingStacks) / c.bigBlind,
      },
      inputHash: result.identity.specHash,
      solutionHash: result.native.hash,
      scope: "given-range-discrete-tree",
      model: summary.valueModel,
      quality: {
        stopReason: summary.stopReason,
        exploitabilityBb: summary.exploitability / c.bigBlind,
        targetExploitabilityBb: input.limits.targetExploitability / c.bigBlind,
      },
      actions: actions ?? [],
      ranges,
      rows,
    };
    const own = Object.keys(rows)[0];
    if (!own) throw Error("no defined original policy rows");
    const validated = new NativePolicyEngine(() => snapshot).distribution(c, [
      own.slice(0, 2),
      own.slice(2),
    ]);
    if (validated.status !== "available") throw Error(validated.reason);
    checkDeadline();
    this.snapshots.set(c.postflopStateHash!, snapshot);
    while (this.snapshots.size > 2)
      this.snapshots.delete(this.snapshots.keys().next().value!);
    return {
      inputHash: snapshot.inputHash,
      solutionHash: snapshot.solutionHash,
      root,
    };
  }
}
