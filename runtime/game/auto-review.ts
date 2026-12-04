import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { DiskStore, hash } from "../store.ts";
import type { GameService } from "./service.ts";
import {
  getFixed,
  type RealAnalysisService,
} from "../analysis/real-service.ts";
import type { StrategyService } from "../analysis/strategy-service.ts";
import type {
  RealJob,
  RealCase,
  RealSpec,
  RealSolution,
  RealTool,
  RealInputs,
} from "../../src/modules/analysis/real-domain.ts";
import {
  autoConfiguration,
  nodeFacts,
  actionIndex,
} from "../../src/modules/play/review.ts";
import { usesTurnPath } from "../../src/modules/analysis/real-domain.ts";
import { evaluatePreflopActions } from "./preflop-rollout.ts";
import { preflopRangeFlow } from "./preflop-flow.ts";
import {
  heroPreflopWeights,
  heroRangeDescription,
} from "../../src/modules/play/hero-range-model.ts";
import { policyModelWarning } from "../../src/modules/play/feedback.ts";
import { queryReference } from "../bots/reference-query.ts";
import { isReferenceBot } from "../../src/modules/play/seating.ts";
import type {
  RangeProfile,
  ReviewInput,
  ReviewNode,
  ReviewReport,
} from "../../src/modules/play/review.ts";
import {
  prepareFlopReview,
  flopCaseFromCandidate,
} from "./flop-review-input.ts";
import {
  followPagedSolution,
  type PagedSolutionNode,
} from "./paged-solution-path.ts";
import type { TurnPath } from "../../contracts/solver/turn.ts";
import { canonicalCombo } from "../../src/modules/play/strategy.ts";
import { handByCombo, presets } from "../../src/modules/analysis/content.ts";
import { replayBotRange } from "../bots/review-ranges.ts";
import {
  botPostflopConfiguration,
  uniformPublicRange,
  localHeroPlayer,
} from "./bot-review-input.ts";
import type { ReviewTarget } from "../../src/modules/play/review.ts";

import { positions } from "../../src/modules/play/seating.ts";
import type { ResearchSource } from "../../src/modules/play/domain.ts";
import type { ResearchView } from "../../src/modules/analysis/real-domain.ts";

type Query = {
  node: { actor: number | null; actions: string[] };
  items: {
    availability: string;
    equity: number | null;
    evBb: number | null;
    actionEvBb: number[] | null;
    allocation: number[] | null;
  }[];
};
export class AutoReviewService {
  private db: DatabaseSync;
  private stopped = false;
  private active?: { handId: string; token: string; jobId?: string };
  private conditionedSolves = new Map<
    string,
    Promise<{ caseId: string; solution: RealSolution } | undefined>
  >();
  private timer: ReturnType<typeof setInterval>;
  constructor(
    private store: DiskStore,
    private game: GameService,
    private real: RealAnalysisService,
    private strategies?: StrategyService,
  ) {
    this.db = new DatabaseSync(join(store.directory, "hands.sqlite"));
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS auto_reports(handId TEXT PRIMARY KEY, document TEXT NOT NULL); CREATE TABLE IF NOT EXISTS auto_receipts(id TEXT PRIMARY KEY, hash TEXT NOT NULL, document TEXT NOT NULL); CREATE TABLE IF NOT EXISTS auto_solve_cache(key TEXT PRIMARY KEY, document TEXT NOT NULL)",
    );
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS auto_report_history(reportId TEXT PRIMARY KEY, handId TEXT NOT NULL, document TEXT NOT NULL)",
    );
    for (const row of this.db
      .prepare("SELECT document FROM auto_reports")
      .all() as { document: string }[]) {
      const report = JSON.parse(row.document) as ReviewReport;
      if (report.status === "running") {
        report.status = "interrupted";
        for (const n of report.nodes)
          if (n.status === "running" || n.status === "queued") {
            n.status = "failed";
            n.reason = "运行时已重启，可按相同参考重试。";
          }
        this.save(report);
      }
    }
    this.timer = setInterval(() => void this.pump(), 250);
    this.timer.unref();
  }
  private read(handId: string, reportId?: string): ReviewReport | undefined {
    if (reportId) {
      const archived = this.db
        .prepare(
          "SELECT document FROM auto_report_history WHERE handId=? AND reportId=?",
        )
        .get(handId, reportId) as { document: string } | undefined;
      if (archived) return JSON.parse(archived.document);
      const current = this.read(handId);
      if (current?.reportId === reportId) return current;
      throw Error("固定报告版本不存在");
    }
    const row = this.db
      .prepare("SELECT document FROM auto_reports WHERE handId=?")
      .get(handId) as { document: string } | undefined;
    return row ? JSON.parse(row.document) : undefined;
  }
  private save(report: ReviewReport) {
    report.updated = new Date().toISOString();
    this.db
      .prepare(
        "INSERT INTO auto_reports VALUES(?,?) ON CONFLICT(handId) DO UPDATE SET document=excluded.document",
      )
      .run(report.handId, JSON.stringify(report));
  }
  enqueue(
    handId: string,
    profile: RangeProfile = "standard",
    force = false,
    useLatestReference = false,
    requestedTarget?: ReviewTarget,
    deferred = false,
  ) {
    let existing = this.read(handId);
    if (existing && !force) {
      if (existing.deferred && !deferred) {
        existing.deferred = false;
        this.save(existing);
      }
      return existing;
    }
    const pending = this.db
      .prepare(
        "SELECT count(*) AS n FROM auto_reports WHERE json_extract(document,'$.status')='queued' AND COALESCE(json_extract(document,'$.deferred'),0)=0",
      )
      .get() as { n: number };
    if (
      !deferred &&
      pending.n - (force && existing?.status === "queued" ? 1 : 0) >= 4
    )
      throw Error("自动报告队列已满，请先等待或取消其他报告");
    const target =
      requestedTarget ??
      existing?.target ??
      (this.game.reviewProfile(handId).botId ? "bot" : "reference");
    const referenceHash =
      target === "bot"
        ? null
        : force &&
            !useLatestReference &&
            (existing?.target ?? "reference") === "reference" &&
            existing?.referenceHash !== undefined
          ? existing.referenceHash
          : (this.strategies?.referenceForDepth(this.game.reviewProfile(handId))
              ?.summary.hash ?? null);
    if (force && this.active?.handId === handId) {
      this.cancel(handId);
      existing = this.read(handId);
    }
    if (force && existing) {
      const archived = {
        ...existing,
        reportId: existing.reportId ?? hash(existing),
      };
      delete archived.previousReports;
      this.db
        .prepare("INSERT OR IGNORE INTO auto_report_history VALUES(?,?,?)")
        .run(archived.reportId, handId, JSON.stringify(archived));
    }
    const report: ReviewReport = {
      deferred,
      version: "auto-review/3",
      target,
      handId,
      reportId: randomUUID(),
      handHash: "",
      referenceHash,
      profile,
      status: "queued",
      updated: "",
      nodes: [],
    };
    this.save(report);
    return report;
  }
  private async invoke<T>(
    tool: RealTool,
    input: Record<string, unknown>,
  ): Promise<T> {
    if (this.stopped) throw Error("报告运行器已停止");
    const reply = await this.real.executeAsync(
      tool,
      {
        workspaceId: this.store.state.workspaceId,
        expectedRevision: this.store.state.revision,
        requestId: randomUUID(),
        ...input,
      },
      false,
    );
    if (!reply.ok) throw Error(`${reply.code}: ${reply.message}`);
    return reply.data as T;
  }
  private cancelled(token: string) {
    return (
      this.stopped ||
      this.active?.token !== token ||
      this.read(this.active.handId)?.status === "cancelled"
    );
  }
  cancel(handId: string) {
    const report = this.read(handId);
    if (!report) throw Error("报告不存在");
    if (this.active?.handId === handId && this.active.jobId) {
      this.real.execute(
        "real_analysis_cancel",
        {
          workspaceId: this.store.state.workspaceId,
          expectedRevision: this.store.state.revision,
          requestId: randomUUID(),
          jobId: this.active.jobId,
        },
        false,
      );
    }
    report.status = "cancelled";
    if (this.active?.handId === handId) this.active.token = randomUUID();
    report.nodes.forEach((n) => {
      if (["queued", "running"].includes(n.status)) {
        n.status = "cancelled";
        n.reason = "已取消自动分析";
      }
    });
    this.save(report);
    return report;
  }
  deferForPlay() {
    if (this.active) {
      const report = this.cancel(this.active.handId);
      report.status = "interrupted";
      report.deferred = true;
      this.save(report);
    }
    const rows = this.db
      .prepare(
        "SELECT document FROM auto_reports WHERE json_extract(document,'$.status')='queued'",
      )
      .all() as { document: string }[];
    for (const row of rows) {
      const report = JSON.parse(row.document) as ReviewReport;
      report.deferred = true;
      this.save(report);
    }
  }
  async execute(
    name: string,
    input: {
      handId: string;
      requestId?: string;
      expectedRevision?: number;
      profile?: RangeProfile;
      decision?: number;
      reportId?: string;
      useLatestReference?: boolean;
      target?: ReviewTarget;
    },
  ) {
    if (this.game.restricted() || this.store.state.independent)
      throw Error("INFORMATION_RESTRICTED: 完成当前整手或独立题后再查看报告");
    if (name === "game_review_report") {
      // Validate completion even before an old hand's derived cache exists.
      const hand = await this.game.execute("game_get", {
        workspaceId: this.store.state.workspaceId,
        handId: input.handId,
      });
      if (!hand.ok || !(hand.data as { complete: boolean }).complete)
        throw Error("INFORMATION_RESTRICTED: 本手尚未完成");
      const existing = this.read(input.handId, input.reportId);
      if (input.reportId && !existing)
        throw Error("指定报告版本不存在，未切换到当前报告");
      const report = existing ?? this.enqueue(input.handId);
      if (report.deferred && !input.reportId) {
        report.deferred = false;
        this.save(report);
      }
      if (report.status === "interrupted" && !input.reportId) {
        report.status = "queued";
        report.deferred = false;
        this.save(report);
      }
      report.previousReports = (
        this.db
          .prepare(
            "SELECT document FROM auto_report_history WHERE handId=? ORDER BY rowid DESC",
          )
          .all(input.handId) as { document: string }[]
      ).map((r) => {
        const v = JSON.parse(r.document) as ReviewReport;
        return {
          reportId: v.reportId!,
          target: v.target ?? "reference",
          updated: v.updated,
          referenceHash: v.referenceHash,
          status: v.status,
        };
      });
      let invalidated = false;
      for (const node of report.nodes)
        if (
          node.solutionId &&
          !this.store.state.real?.solutions[node.solutionId]
        ) {
          node.status = "failed";
          node.reason = "当前研究工作区未包含原固定解，请重新分析。";
          delete node.actions;
          delete node.gapBb;
          delete node.equity;
          delete node.nodeEvBb;
          delete node.solutionId;
          delete node.caseId;
          delete node.caseRef;
          invalidated = true;
        }
      if (invalidated && !input.reportId) this.save(report);
      if (
        report.nodes.some((n) => n.actions) &&
        !this.store.state.exposures.includes("real-analysis:possible")
      ) {
        const next = structuredClone(this.store.state);
        next.exposures = [
          ...new Set([
            ...next.exposures,
            "real-analysis:possible",
            "backup:possible",
            ...presets.map((p) => `analysis:${p.id}`),
          ]),
        ];
        this.store.commit(next);
      }
      // Legacy reports kept counts only. Read the opponent's exact immutable
      // input range from their own fixed solution, never from a newer model.
      for (const node of report.nodes) {
        if (
          node.botRange?.status !== "available" ||
          node.botRange.weights ||
          !node.solutionId ||
          node.player === undefined
        )
          continue;
        try {
          const real = this.store.state.real!;
          const solution = real.solutions[node.solutionId];
          const spec = getFixed(real.specs, solution.spec);
          const range = getFixed(
            this.store.state.ranges,
            spec.ranges[1 - node.player],
          );
          const weights = Object.fromEntries(
            Object.entries(range.weights)
              .filter(([, w]) => w > 0)
              .map(([c, w]) => [c, w / 10000]),
          );
          if (Object.keys(weights).length === node.botRange.positiveCombos) {
            node.botRange.weights = weights;
            node.botRange.weightsSource = "fixed-solution";
          }
        } catch {
          /* Missing legacy artifacts remain explicitly unavailable. */
        }
      }
      return report;
    }
    const key = `${name}:${input.requestId}`,
      fingerprint = hash(input);
    const receipt = this.db
      .prepare("SELECT hash,document FROM auto_receipts WHERE id=?")
      .get(key) as { hash: string; document: string } | undefined;
    if (receipt) {
      if (receipt.hash !== fingerprint) throw Error("同一请求标识内容不同");
      return JSON.parse(receipt.document);
    }
    if (input.expectedRevision !== this.store.state.revision)
      throw Error("REVISION_CONFLICT: 工作区已变化，请重试");
    let result: unknown;
    if (name === "game_review_retry") {
      const r = await this.game.execute("game_get", {
        workspaceId: this.store.state.workspaceId,
        handId: input.handId,
      });
      if (!r.ok || !(r.data as { complete: boolean }).complete)
        throw Error("本手尚未完成");
      result = this.enqueue(
        input.handId,
        input.profile,
        true,
        input.useLatestReference,
        input.target,
      );
    } else if (name === "game_review_cancel")
      result = this.cancel(input.handId);
    else {
      const report = this.read(input.handId, input.reportId);
      if (!report) throw Error("指定报告版本不存在，请先读取复盘报告");
      const node = report.nodes.find((n) => n.sequence === input.decision);
      const sourceReply = await this.game.execute("game_research", {
        workspaceId: this.store.state.workspaceId,
        expectedRevision: this.store.state.revision,
        requestId: randomUUID(),
        handId: input.handId,
        decision: input.decision,
      });
      if (!sourceReply.ok) throw Error(sourceReply.message);
      const source = sourceReply.data as ResearchSource;
      const chosen = (await this.game.reviewInputs(input.handId)).find(
        (i) => i.sequence === input.decision,
      )!;
      const solution = node?.solutionId
        ? this.store.state.real?.solutions[node.solutionId]
        : undefined;
      if (node?.solutionId && !solution)
        throw Error("原固定解已不在当前工作区");
      const spec = solution
        ? getFixed(this.store.state.real!.specs, solution.spec)
        : undefined;
      const fixedCase = spec
        ? getFixed(this.store.state.real!.cases, spec.situation)
        : undefined;
      const original: ResearchView | undefined =
        solution && node
          ? {
              solution: solution.ref,
              path: node.path ?? [],
              turnPath: node.turnPath ?? [],
              labels:
                node.analysisLabels ??
                (node.rangeLineage
                  ? this.flopHistory(chosen).labels.slice(
                      0,
                      node.turnPath?.length ?? 0,
                    )
                  : chosen.prefix.map((a) =>
                      a.kind === "raise"
                        ? `下注/加注至 ${a.amount! / 100} bb`
                        : ({ check: "过牌", call: "跟注", fold: "弃牌" }[
                            a.kind
                          ] ?? a.kind),
                    )),
              player: node.player ?? 0,
              hand: "",
              hero: chosen.snapshot.heroCards.join(""),
              metric: "ev",
              showAll: false,
              offset: 0,
            }
          : undefined;
      // Preserve the old browse API for existing clients; new sessions never restore from it.
      if (original) await this.invoke("real_browse_save", { view: original });
      if (this.game.restricted() || this.store.state.independent)
        throw Error("INFORMATION_RESTRICTED: 当前作答期间禁止读取报告");
      const snapshot = source.snapshot;
      const session = this.real.createResearch({
        workspaceId: this.store.state.workspaceId,
        handId: source.handId,
        decision: source.sequence,
        reportId: report.reportId,
        reportUpdated: report.updated,
        referenceHash: report.referenceHash,
        analysisTarget: report.target ?? "reference",
        sourceId: source.id,
        handHash: source.handHash,
        caseRef: fixedCase?.ref,
        specRef: spec?.ref,
        original,
        facts: {
          number: snapshot.number,
          hero: snapshot.hero,
          street: snapshot.street as 0 | 1 | 2 | 3,
          board: snapshot.board,
          heroCards: snapshot.heroCards,
          pot: snapshot.pot,
          heroPosition: (snapshot.session?.positions ??
            positions(snapshot.players))[snapshot.hero],
          heroDecisionOrdinal:
            snapshot.decisions.filter((d) => d.sequence < source.sequence)
              .length + 1,
          rootBoard: fixedCase?.board ?? source.root?.board ?? [],
        },
      });
      result = {
        sourceId: source.id,
        caseId: fixedCase?.ref.id,
        caseRef: fixedCase?.ref,
        solutionId: solution?.ref.id,
        sessionId: session.id,
        reportId: report.reportId,
      };
    }
    if (this.game.restricted() || this.store.state.independent)
      throw Error("INFORMATION_RESTRICTED: 当前作答期间禁止读取报告");
    this.db
      .prepare("INSERT INTO auto_receipts VALUES(?,?,?)")
      .run(key, fingerprint, JSON.stringify(result));
    return result;
  }
  private async obtainSolution(
    config: {
      config: Omit<
        RealInputs["real_case_create"],
        "workspaceId" | "expectedRevision" | "requestId"
      >;
    },
    token: string,
    budget = { maxIterations: 5000, maxSeconds: 8 },
    sourceHash?: string,
    publicBetLock?: { path: number[]; combos: string[] },
  ) {
    const { name: _name, ...rawInputs } = config.config;
    const normalizeRanges = (
      ranges: readonly (Record<string, number> | undefined)[],
    ) =>
      ranges.map(
        (r) =>
          r &&
          Object.fromEntries(
            Object.entries(r).map(([c, w]) => [canonicalCombo(c), w]),
          ),
      );
    const inputs = { ...rawInputs, ranges: normalizeRanges(rawInputs.ranges) };
    const key = hash({
      adapter: "auto-review/2",
      inputs,
      ...budget,
      sourceHash,
      publicBetLock,
    });
    const cached = this.db
      .prepare("SELECT document FROM auto_solve_cache WHERE key=?")
      .get(key) as { document: string } | undefined;
    if (cached) {
      const ref = JSON.parse(cached.document) as {
        caseId: string;
        solutionId: string;
        solutionHash: string;
      };
      const solution = this.store.state.real?.solutions[ref.solutionId];
      if (
        solution?.ref.contentHash === ref.solutionHash &&
        this.store.state.real?.cases[ref.caseId]
      )
        return { caseId: ref.caseId, solution };
    }
    // Reuse a previously published fixed calculation only when the complete
    // public configuration and numerical budgets match. Source lineage stays
    // attached to each report, even when equal numerical inputs share a tree.
    if (sourceHash && this.store.state.real) {
      const state = this.store.state;
      const fixed = <
        T extends { ref: { id: string; version: number; contentHash: string } },
      >(
        record: Record<string, T>,
        reference: T["ref"],
      ) => {
        const v =
          record[`${reference.id}@${reference.version}`] ??
          record[reference.id];
        return v?.ref.contentHash === reference.contentHash ? v : undefined;
      };
      for (const solution of Object.values(state.real!.solutions)) {
        if (
          solution.quality !== "target-met" ||
          solution.queryModel !== "native-flop-paged/6"
        )
          continue;
        const spec = fixed(state.real!.specs, solution.spec);
        const c = spec && fixed(state.real!.cases, spec.situation);
        if (!spec || !c) continue;
        const frozen = {
          board: c.board,
          pot: c.pot,
          stack: c.stack,
          betPercent: c.betPercent,
          ...(c.turn ? { turn: c.turn } : {}),
          ...(c.tree ? { tree: c.tree } : {}),
          ranges: normalizeRanges(
            c.ranges.map((r) => fixed(state.ranges, r)?.weights),
          ),
        };
        if (hash(frozen) !== hash(inputs)) continue;
        const artifact = fixed(state.artifacts, spec.input);
        if (!artifact) continue;
        const input = JSON.parse(this.store.getBytes(artifact.hash).toString());
        if (
          input.limits.maxSeconds === budget.maxSeconds &&
          input.limits.maxIterations === budget.maxIterations &&
          spec.targetNashConvPotFraction === 0.001
        )
          return { caseId: c.ref.id, solution };
      }
    }
    while (
      !this.cancelled(token) &&
      (this.real.busy() ||
        Object.values(this.store.state.real?.jobs ?? {}).some(
          (j) => j.status === "queued",
        ))
    )
      await wait(100);
    if (this.cancelled(token)) return;
    const c = await this.invoke<RealCase>("real_case_create", {
      ...config.config,
      name: sourceHash ? config.config.name : "自动复盘 · 固定局部参考",
    });
    if (this.cancelled(token)) return;
    const spec = await this.invoke<RealSpec>("real_spec_create", {
      caseId: c.ref.id,
      ...budget,
      ...(publicBetLock ? { publicBetLock } : {}),
    });
    if (this.cancelled(token)) return;
    const preflight = await this.invoke<{
      supported: boolean;
      reason?: string;
    }>("real_preflight", { specId: spec.ref.id });
    if (!preflight.supported)
      throw Error(`UNSUPPORTED_INPUT: ${preflight.reason}`);
    if (this.cancelled(token)) return;
    const job = await this.invoke<RealJob>("real_analysis_start", {
      specId: spec.ref.id,
    });
    if (this.cancelled(token)) {
      if (!this.stopped)
        await this.invoke("real_analysis_cancel", { jobId: job.ref.id });
      return;
    }
    this.active!.jobId = job.ref.id;
    let current = job;
    while (
      !this.cancelled(token) &&
      !["completed", "cancelled", "failed", "interrupted"].includes(
        current.status,
      )
    ) {
      await wait(100);
      current = await this.invoke<RealJob>("real_analysis_get", {
        jobId: job.ref.id,
      });
    }
    this.active!.jobId = undefined;
    if (this.cancelled(token)) return;
    if (!current.result) throw Error(current.error ?? `作业${current.status}`);
    const solution = this.store.state.real!.solutions[
      current.result.id
    ] as RealSolution;
    if (solution.quality === "target-met")
      this.db
        .prepare(
          "INSERT INTO auto_solve_cache VALUES(?,?) ON CONFLICT(key) DO UPDATE SET document=excluded.document",
        )
        .run(
          key,
          JSON.stringify({
            caseId: c.ref.id,
            solutionId: solution.ref.id,
            solutionHash: solution.ref.contentHash,
          }),
        );
    return { caseId: c.ref.id, solution };
  }
  private flopHistory(input: ReviewInput) {
    const root = input.flopRoot ?? input.root;
    const bb = (root.session?.positions ?? ["BB", "BTN/SB"]).indexOf("BB");
    const steps: (
      | { kind: "action"; action: ReviewInput["chosen"] }
      | { kind: "deal"; card: string }
    )[] = [];
    const labels: string[] = [];
    let street = 1;
    const deal = () => {
      const card = input.snapshot.board[street + 2];
      steps.push({ kind: "deal", card });
      labels.push(`${street === 1 ? "转牌" : "河牌"} ${card}`);
      street++;
    };
    for (const event of input.snapshot.events.slice(root.events.length)) {
      while (street < event.street) deal();
      steps.push({
        kind: "action",
        action: {
          actor: event.actor === bb ? 0 : 1,
          kind: event.kind,
          ...(event.kind === "raise" ? { amount: event.amount } : {}),
        },
      });
      labels.push(
        event.kind === "raise"
          ? `下注/加注至 ${event.amount! / 100} bb`
          : ({ check: "过牌", call: "跟注", fold: "弃牌" }[event.kind] ??
              event.kind),
      );
    }
    while (street < input.snapshot.street) deal();
    return { steps, labels };
  }
  private conditionedCandidate(input: ReviewInput, report: ReviewReport) {
    const reference = this.strategies?.reference(input, report.referenceHash);
    if (!reference)
      throw Error(
        "没有与该手筹码深度匹配的已接纳翻前来源，不能推断完整翻牌范围。",
      );
    const root = input.flopRoot ?? input.root;
    const stack = Math.min(...root.stacks);
    // Declared once at the flop root, independently of future actions or cards.
    const base = Math.min(
      Math.max(1, Math.round(root.pot / 2)),
      Math.floor(stack / 7),
    );
    const bets = base > 0 ? [base, 2 * base, 4 * base] : [stack, 0, 0];
    const candidate = prepareFlopReview(
      input,
      reference.pack,
      reference.summary.hash,
      {
        flopBets: [bets[0], bets[0]],
        turnBets: [bets[1], bets[1]],
        riverBets: [bets[2], bets[2]],
      },
      6,
    );
    if (candidate.status !== "needs-native-preflight")
      throw Error(
        `完整来源范围不可用：${candidate.status}${"reason" in candidate ? ` · ${candidate.reason}` : ""}`,
      );
    return { candidate, reference };
  }
  private async analyzeConditioned(
    input: ReviewInput,
    node: ReviewNode,
    report: ReviewReport,
    token: string,
  ) {
    const { candidate, reference } = this.conditionedCandidate(input, report);
    const config = flopCaseFromCandidate(
      "自动复盘 · 来源范围三街参考",
      candidate,
    )!;
    node.status = "running";
    node.reason = "完整来源范围三街求解，最多 600 秒；后续节点复用同一固定解。";
    node.reference = {
      id: reference.summary.id,
      hash: reference.summary.hash,
      name: reference.summary.name,
    };
    node.rangeLineage = { ...candidate.source, inputHash: candidate.inputHash };
    node.rangeCounts = candidate.capacity.positiveCombos as [number, number];
    node.rangeClasses = candidate.solverInput.ranges.map((r) => [
      ...new Set(
        Object.entries(r)
          .filter(([, w]) => w > 0)
          .map(
            ([c]) => handByCombo[c] ?? handByCombo[c.slice(2) + c.slice(0, 2)],
          ),
      ),
    ]) as [string[], string[]];
    node.player = candidate.decision.hero as 0 | 1;
    this.save(report);
    const key = hash([candidate.inputHash, reference.summary.hash]);
    if (!this.conditionedSolves.has(key))
      this.conditionedSolves.set(
        key,
        this.obtainSolution(
          { config },
          token,
          { maxIterations: 100000, maxSeconds: 600 },
          reference.summary.hash,
        ),
      );
    const result = await this.conditionedSolves.get(key);
    if (!result || this.cancelled(token)) return;
    const { caseId, solution } = result;
    node.caseId = caseId;
    node.caseRef = getFixed(
      this.store.state.real!.specs,
      solution.spec,
    ).situation;
    node.solutionId = solution.ref.id;
    node.quality = solution.quality;
    const root = input.flopRoot ?? input.root;
    const { steps } = this.flopHistory(input);
    const query = (path: TurnPath) =>
      this.invoke<Query & PagedSolutionNode>("real_turn_solution_query", {
        solutionId: solution.ref.id,
        path,
        player: node.player,
        combos: [input.snapshot.heroCards.join("")],
        inRangeOnly: false,
      });
    const followed = await followPagedSolution(
      solution.ref,
      root.board,
      steps,
      ({ path }) => query(path),
    );
    node.turnPath = followed.path;
    node.path = [];
    if (followed.status !== "resolved")
      throw Error(
        `原手路径不可评价：${followed.status}；保留同一解，不做行动或尺寸近似。`,
      );
    const q = followed.page,
      row = q.items[0];
    if (
      q.node.actor !== node.player ||
      row?.availability !== "available" ||
      !row.actionEvBb ||
      !row.allocation
    )
      throw Error("原手 Hero 组合在该来源路径不可达，不能补填 EV。");
    const chosenIndex = actionIndex(q.node.actions, candidate.decision.chosen);
    if (chosenIndex < 0)
      throw Error("原行动尺寸不在声明的三街树内，不做近似评价。");
    node.actions = q.node.actions.map((action, i) => ({
      action,
      evBb: row.actionEvBb![i],
      frequency: row.allocation![i],
    }));
    node.chosenIndex = chosenIndex;
    node.equity = row.equity ?? undefined;
    node.nodeEvBb = row.evBb ?? undefined;
    node.coverage = {
      source: "declared-reference",
      actions: "partial",
      continuation: "bounded-tree",
      missingActions: [
        "每街每方只含一个预先声明的下注尺寸；不含再加注及其他尺寸",
      ],
      evidence: [
        reference.summary.hash,
        candidate.source.rangeHash,
        solution.ref.contentHash,
      ],
    };
    if (solution.quality === "target-met")
      node.gapBb = Math.max(
        0,
        Math.max(...row.actionEvBb) - row.actionEvBb[chosenIndex],
      );
    node.status = "completed";
    node.reason =
      `翻前来源范围按公开历史条件化；翻牌、转牌、河牌来自同一固定解。每街下注尺寸为 ${candidate.solverInput.turn.flopBets[0] / 100} / ${candidate.solverInput.turn.turnBets[0] / 100} / ${candidate.solverInput.turn.riverBets[0] / 100} bb，无再加注。` +
      (solution.quality === "target-met"
        ? " 来源采用初版近似模型，局部 EV 差不累加为整手损失。"
        : " 本次预算结束未达质量目标，不给确定 EV 差判断。");
  }
  private async analyzeBot(
    input: ReviewInput,
    node: ReviewNode,
    report: ReviewReport,
    token: string,
  ) {
    const started = performance.now();
    node.status = "running";
    node.reason = "按当手固定Bot版本与公开行动重建对手范围";
    this.save(report);
    let context;
    try {
      context = await this.game.reviewBotContext(report.handId, input, () =>
        this.cancelled(token),
      );
    } catch (error) {
      node.botRange = {
        provider: input.snapshot.session?.botId ?? "unknown",
        status: "unavailable",
        reason: (error as Error).message,
      };
      throw error;
    }
    const result = await replayBotRange(context, () => this.cancelled(token));
    if (this.cancelled(token)) return;
    const { weights, ...evidence } = result;
    node.botRange =
      weights && result.status === "available"
        ? { ...evidence, weights, weightsSource: "policy-replay" }
        : evidence;
    if (!weights || result.status !== "available")
      throw Error(result.reason ?? "固定Bot条件范围不可用");
    const hero = localHeroPlayer(input);
    const hypothesis =
      node.street > 0
        ? heroPreflopWeights(
            report.preflopFlow,
            input.snapshot.hero,
            input.sequence,
            input.snapshot.board,
          )
        : undefined;
    node.heroRangeModel = hypothesis ? "same-bot-preflop" : "uniform-public";
    const ownRange = hypothesis
      ? Object.fromEntries(
          Object.entries(hypothesis).map(([c, w]) => [c, w * 10000]),
        )
      : uniformPublicRange(input.snapshot.board);
    node.heroRangeHash = hash(ownRange);
    const ownClasses = [
      ...new Set(
        Object.keys(ownRange).map(
          (c) => handByCombo[c] ?? handByCombo[c.slice(2) + c.slice(0, 2)],
        ),
      ),
    ];
    const opponentClasses = [
      ...new Set(
        Object.keys(weights).map(
          (c) => handByCombo[c] ?? handByCombo[c.slice(2) + c.slice(0, 2)],
        ),
      ),
    ];
    node.player = hero;
    node.rangeCounts =
      hero === 0
        ? [Object.keys(ownRange).length, result.positiveCombos!]
        : [result.positiveCombos!, Object.keys(ownRange).length];
    node.rangeClasses =
      hero === 0
        ? [ownClasses, opponentClasses]
        : [opponentClasses, ownClasses];
    if (node.street === 0) {
      const estimate = await evaluatePreflopActions({
        input,
        opponentWeights: weights,
        provider: context.provider,
        reference: context.reference,
        samples: 128,
        maxSeconds: 45,
        cancelled: () => this.cancelled(token),
      });
      node.actions = estimate.actions.map((a) => ({
        ...a,
        action: a.action.startsWith("Raise ")
          ? `Raise(${a.action.slice(6)})`
          : a.action[0].toUpperCase() + a.action.slice(1),
      }));
      if (
        context.reference &&
        isReferenceBot(context.provider) &&
        context.provider !== "hu-cfr-reference/0.1" &&
        context.decisionRequest
      ) {
        const policy = await queryReference(
          context.reference,
          { op: "probabilities", request: context.decisionRequest },
          () => this.cancelled(token),
        );
        if (
          policy.provider !== context.provider ||
          !Array.isArray(policy.distribution)
        )
          throw Error("翻前精确频率来源不符");
        for (const action of node.actions) {
          const match = /^Raise\((\d+)\)$/.exec(action.action);
          action.frequency = policy.distribution.reduce(
            (sum: number, entry: any) =>
              sum +
              (entry[0]?.kind ===
                (match ? "raise" : action.action.toLowerCase()) &&
              (!match || entry[0].amount === Number(match[1]))
                ? entry[1]
                : 0),
            0,
          );
        }
      }
      node.chosenIndex = estimate.chosenIndex;
      node.estimate = {
        samples: estimate.samples,
        model: estimate.model,
        sourceHash: estimate.sourceHash,
        gapLowBb: estimate.pairedGap.lowBb,
        gapHighBb: estimate.pairedGap.highBb,
      };
      const bestEstimate = node.actions.reduce((a, b) =>
        a.evBb > b.evBb ? a : b,
      );
      if (
        bestEstimate.boundary &&
        bestEstimate.opponentResponses?.fold === estimate.samples
      )
        node.estimate.responseWarning =
          "本批全下样本中对手全部弃牌，尚未采到跟注或再加注；零样本标准误不证明全下无风险，不据此判定确定损失。";
      node.quality = "model-estimate";
      if (
        estimate.pairedGap.lowBb > 0 &&
        !policyModelWarning(node) &&
        !node.estimate.responseWarning
      )
        node.gapBb = estimate.pairedGap.estimateBb;
      node.status = "completed";
      node.reason = `按固定Bot策略和动作条件范围，重新抽取未知手牌/未来牌，使用${estimate.samples}组共同样本完整结算。当前BB下的模型EV估计；后续Hero也按同Bot策略，不是完整GTO。候选最佳与原行动差值区间[${estimate.pairedGap.lowBb.toFixed(3)}, ${estimate.pairedGap.highBb.toFixed(3)}] bb，区间含0不判确定错误。${["hu-cfr-reference/0.4", "hu-cfr-reference/0.5"].includes(context.provider) ? "频率来自固定策略的精确查询。" : "频率是该策略样本中的选择比例。"}`;
      return;
    }
    const config = botPostflopConfiguration(input, weights);
    config.config.ranges[hero] = ownRange;
    node.sourceTableContext = config.tableContext;
    const solved = await this.obtainSolution(
      config,
      token,
      { maxIterations: 100000, maxSeconds: node.street === 3 ? 30 : 180 },
      hash([
        context.provider,
        result.sourceHash,
        result.rangeHash,
        config.tableContext,
      ]),
      config.publicBetLock,
    );
    if (!solved || this.cancelled(token)) return;
    const { solution, caseId } = solved;
    node.caseId = caseId;
    node.caseRef = getFixed(
      this.store.state.real!.specs,
      solution.spec,
    ).situation;
    node.solutionId = solution.ref.id;
    node.quality = solution.quality;
    node.path = [];
    node.turnPath = [];
    const multiStreet = solution.queryModel === "native-postflop-paged/7";
    if (multiStreet) node.postflopModel = "current-street-with-checkdown";
    const query = () =>
      this.invoke<Query>(
        multiStreet ? "real_turn_solution_query" : "real_solution_query",
        {
          solutionId: solution.ref.id,
          path: multiStreet ? node.turnPath : node.path,
          player: config.hero,
          combos: [input.snapshot.heroCards.join("")],
          inRangeOnly: false,
        },
      );
    let q = await query();
    for (const step of config.prefix) {
      const index = actionIndex(q.node.actions, {
        actor: 0,
        kind: step.amount !== undefined ? "raise" : "check",
        ...(step.amount ? { amount: step.amount } : {}),
      });
      if (index < 0) throw Error("固定公共前缀与求解树不一致");
      if (multiStreet) node.turnPath.push({ kind: "action", index });
      else node.path.push(index);
      q = await query();
    }
    const row = q.items[0],
      chosenIndex = actionIndex(q.node.actions, config.chosen);
    if (
      q.node.actor !== config.hero ||
      row?.availability !== "available" ||
      !row.actionEvBb ||
      !row.allocation ||
      chosenIndex < 0
    )
      throw Error("Bot条件范围下的原决策不可评价，不补填EV");
    node.actionAmountOffset = config.offset;
    node.analysisLabels = config.prefix.map((a) =>
      a.kind === "check"
        ? "固定公开过牌"
        : `固定公开下注 ${a.amount! / 100} bb`,
    );
    const scale = 100 / (input.snapshot.sng?.bigBlind ?? 100);
    node.actions = q.node.actions.map((action, i) => ({
      action: action.replace(
        /\((\d+)\)/,
        (_, n) => `(${Number(n) + config.offset})`,
      ),
      evBb: row.actionEvBb![i] * scale,
      frequency: row.allocation![i],
    }));
    node.chosenIndex = chosenIndex;
    node.equity = row.equity ?? undefined;
    node.nodeEvBb =
      row.evBb === null || row.evBb === undefined
        ? undefined
        : row.evBb * scale;
    node.coverage = {
      source: "bot-policy",
      actions: "partial",
      continuation: multiStreet ? "checkdown" : "bounded-tree",
      missingActions: [
        "其他合法下注/加注尺寸；Bot后续策略未锁定为原Bot策略",
        ...(multiStreet ? ["当前候选后的再加注；后续街下注"] : []),
      ],
      evidence: [
        result.sourceHash!,
        result.rangeHash!,
        solution.ref.contentHash,
      ],
    };
    if (solution.quality === "target-met")
      node.gapBb =
        scale *
        Math.max(0, Math.max(...row.actionEvBb) - row.actionEvBb[chosenIndex]);
    node.status = "completed";
    node.elapsedMs = performance.now() - started;
    node.reason =
      "对手采用当手固定Bot版本及其此前公开行动的条件范围；" +
      heroRangeDescription(node.heroRangeModel) +
      "查询实际手牌时按联合兼容组合处理阻断。历史投入沉入局部底池，已发生下注固定为公共前缀，短码跟注不能赢取的超额部分按未跟注退款处理，避免再次筛选范围。后续按本树参考策略延续，属于Bot条件范围下的参考EV，不是锁定Bot全策略的剥削收益。" +
      (multiStreet
        ? " 当前街多尺度，后续街只过牌摊牌；这是该声明模型内的局部参考EV，不是完整翻后GTO。"
        : "") +
      (input.snapshot.players === 6
        ? ` 原六人桌位置：${config.tableContext.solverSeats[0].position}(OOP) 对 ${config.tableContext.solverSeats[1].position}(IP)，底池保留其他席位已投入的死钱。仅重建在池Bot的自有动作似然，未纳入其他弃牌者联合持牌相关性。`
        : "");
  }
  private async analyze(
    input: ReviewInput,
    node: ReviewNode,
    report: ReviewReport,
    token: string,
  ) {
    const config = autoConfiguration(input, report.profile);
    const start = performance.now();
    node.status = "running";
    node.reason = "查询固定参考缓存或等待后台求解";
    this.save(report);
    const result = await this.obtainSolution(
      config,
      token,
      { maxIterations: 100000, maxSeconds: node.street === 3 ? 30 : 180 },
      undefined,
      config.publicBetLock,
    );
    if (!result || this.cancelled(token)) return;
    const { solution, caseId } = result;
    node.caseId = caseId;
    node.caseRef = getFixed(
      this.store.state.real!.specs,
      solution.spec,
    ).situation;
    node.player = config.hero;
    node.rangeClasses = config.ranges.map((r) => [
      ...new Set(Object.keys(r).map((c) => handByCombo[c])),
    ]) as [string[], string[]];
    node.rangeCounts = config.ranges.map((r) => Object.keys(r).length) as [
      number,
      number,
    ];
    node.solutionId = solution.ref.id;
    node.quality = solution.quality;
    const isTurn = usesTurnPath(solution.queryModel),
      path: number[] = [],
      turnPath: { kind: "action"; index: number }[] = [];
    const query = () =>
      this.invoke<Query>(
        isTurn ? "real_turn_solution_query" : "real_solution_query",
        {
          solutionId: solution.ref.id,
          path: isTurn ? turnPath : path,
          player: config.hero,
          combos: [input.snapshot.heroCards.join("")],
          inRangeOnly: false,
        },
      );
    let q = await query();
    for (const action of config.path) {
      const index = actionIndex(q.node.actions, action);
      if (index < 0) throw Error("真实历史行动不在受限树内，不做近似评价");
      if (isTurn) turnPath.push({ kind: "action", index });
      else path.push(index);
      q = await query();
    }
    node.path = path;
    node.turnPath = turnPath;
    const row = q.items[0];
    if (
      q.node.actor !== config.hero ||
      row?.availability !== "available" ||
      !row.actionEvBb ||
      !row.allocation
    )
      throw Error("该Hero组合在参考策略路径不可达，不能补填EV");
    const scale = 100 / (input.snapshot.sng?.bigBlind ?? 100);
    node.actionAmountOffset = config.offset;
    if (solution.queryModel === "native-postflop-paged/7")
      node.postflopModel = "current-street-with-checkdown";
    node.actions = q.node.actions.map((action, i) => ({
      action: action.replace(
        /\((\d+)\)/,
        (_, n) => `(${Number(n) + config.offset})`,
      ),
      evBb: row.actionEvBb![i] * scale,
      frequency: row.allocation![i],
    }));
    const chosenIndex = actionIndex(q.node.actions, config.chosen);
    if (chosenIndex < 0)
      throw Error("原始下注尺寸未精确进入行动树，不做近似评价");
    node.chosenIndex = chosenIndex;
    const missingActions = input.snapshot.legal
      .filter((a) =>
        a.kind === "raise"
          ? a.min !== a.max ||
            actionIndex(q.node.actions, {
              ...input.chosen,
              kind: "raise",
              amount: a.min,
            }) < 0
          : !q.node.actions.some((s) => s.toLowerCase() === a.kind),
      )
      .map((a) => (a.kind === "raise" ? "其他合法下注/加注尺寸" : a.kind));
    node.coverage = {
      source: "assumed-range",
      actions: "partial",
      continuation: "bounded-tree",
      missingActions,
      evidence: [solution.ref.contentHash],
    };
    node.equity = row.equity ?? undefined;
    node.nodeEvBb = row.evBb == null ? undefined : row.evBb * scale;
    if (solution.quality === "target-met")
      node.gapBb =
        scale *
        Math.max(0, Math.max(...row.actionEvBb) - row.actionEvBb[chosenIndex]);
    node.status = "completed";
    node.elapsedMs = performance.now() - start;
    node.reason =
      (isTurn
        ? "当前街显式多尺度参考，后续街按声明模型过牌摊牌；不等于完整翻后GTO。"
        : "河牌显式多尺度行动树。") +
      (input.root.players === 6
        ? " 六人剩两人的局部参考，忽略弃牌相关性。"
        : "") +
      (solution.quality !== "target-met"
        ? " 预算结束未达质量目标，不给确定EV差判断。"
        : " 假设内EV差不等于整手损失。");
  }
  private async pump() {
    if (this.stopped || this.active) return;
    const row = this.db
      .prepare(
        "SELECT document FROM auto_reports WHERE json_extract(document,'$.status')='queued' AND COALESCE(json_extract(document,'$.deferred'),0)=0 LIMIT 1",
      )
      .get() as { document: string } | undefined;
    if (!row) return;
    const report = JSON.parse(row.document) as ReviewReport,
      token = randomUUID();
    this.conditionedSolves.clear();
    this.active = { handId: report.handId, token };
    try {
      report.status = "running";
      this.save(report);
      const inputs = await this.game.reviewInputs(report.handId);
      if (this.cancelled(token)) return;
      const oldNodes = report.handHash === hash(inputs) ? report.nodes : [];
      report.handHash = hash(inputs);
      if (report.referenceHash === undefined)
        report.referenceHash = inputs.length
          ? (this.strategies?.reference(inputs[0])?.summary.hash ?? null)
          : null;
      report.nodes = inputs.map(
        (i) =>
          oldNodes.find(
            (n) => n.sequence === i.sequence && n.status === "completed",
          ) ?? nodeFacts(i),
      );
      if (this.game.reviewProfile(report.handId).sng)
        report.referenceHash = null;
      if (report.target === "bot") {
        if (
          !report.preflopFlow &&
          inputs.length &&
          ["hu-cfr-reference/0.4", "hu-cfr-reference/0.5"].includes(
            inputs[0].snapshot.session?.botId ?? "",
          )
        ) {
          try {
            const context = await this.game.reviewPreflopContext(
              report.handId,
              () => this.cancelled(token),
            );
            report.preflopFlow = await preflopRangeFlow(
              context,
              inputs[0].snapshot.hero,
              () => this.cancelled(token),
            );
          } catch (error) {
            report.preflopFlowError = (error as Error).message;
          }
          if (this.cancelled(token)) return;
        }
        for (const node of report.nodes) {
          if (node.status === "completed") continue;
          node.status = "queued";
          node.reason = "等待固定Bot动作范围重建";
        }
        this.save(report);
        const ordered = report.nodes
          .filter((n) => n.status !== "completed")
          .sort(
            (a, b) =>
              Number(b.marked) - Number(a.marked) || a.street - b.street,
          );
        for (const [index, node] of ordered.entries()) {
          if (this.cancelled(token)) return;
          if (index >= 8) {
            node.status = "unsupported";
            node.reason = "本手最多自动分析8个节点";
            continue;
          }
          try {
            await this.analyzeBot(
              inputs.find((i) => i.sequence === node.sequence)!,
              node,
              report,
              token,
            );
          } catch (error) {
            if (this.cancelled(token)) return;
            node.status = "unsupported";
            node.reason = (error as Error).message;
          }
          if (this.cancelled(token)) return;
          this.save(report);
        }
        if (this.cancelled(token)) return;
        report.status = "completed";
        this.save(report);
        return;
      }
      for (const node of report.nodes.filter((n) => n.street === 0)) {
        try {
          const evaluation = this.strategies?.evaluate(
            inputs.find((i) => i.sequence === node.sequence)!,
            report.referenceHash,
          );
          if (evaluation) Object.assign(node, evaluation);
          else
            node.reason =
              "暂无精确匹配且已核验接纳的翻前策略/行动EV来源；保留事实，不填零损失。";
        } catch (e) {
          node.reason = (e as Error).message;
          node.status = "unsupported";
        }
      }
      const candidates = report.nodes
        .filter((n) => n.street >= 1)
        .sort(
          (a, b) => Number(b.marked) - Number(a.marked) || b.street - a.street,
        );
      for (const node of candidates) {
        try {
          const input = inputs.find((i) => i.sequence === node.sequence)!;
          if (input.snapshot.players === 2 && report.referenceHash)
            this.conditionedCandidate(input, report);
          else autoConfiguration(input, report.profile);
          node.status = "queued";
          node.reason = "等待后台真实分析";
        } catch (e) {
          node.status = "unsupported";
          node.reason = String((e as Error).message);
        }
      }
      this.save(report);
      let count = 0;
      for (const node of candidates.filter((n) => n.status === "queued")) {
        if (this.cancelled(token)) return;
        if (count++ >= 8) {
          node.status = "unsupported";
          node.reason = "本手自动分析最多8个节点；可在研究中按需继续。";
          continue;
        }
        try {
          const input = inputs.find((i) => i.sequence === node.sequence)!;
          if (input.snapshot.players === 2 && report.referenceHash)
            await this.analyzeConditioned(input, node, report, token);
          else await this.analyze(input, node, report, token);
        } catch (e) {
          if (this.cancelled(token)) return;
          node.status = "failed";
          node.reason = (e as Error).message;
        }
        if (this.cancelled(token)) return;
        this.save(report);
      }
      report.status = "completed";
      this.save(report);
    } catch (e) {
      if (!this.stopped && !this.cancelled(token)) {
        report.status = "failed";
        report.error = (e as Error).message;
        this.save(report);
      }
    } finally {
      this.active = undefined;
    }
  }
  close() {
    clearInterval(this.timer);
    if (this.active) this.cancel(this.active.handId);
    this.stopped = true;
    // Async continuations check stopped before touching the closed database.
    this.db.close();
  }
}
