import {
  packPracticalSession,
  unpackPracticalBackup,
} from "../policy/practical-backup.ts";
import {
  botSupportsTable,
  huReferenceId,
  huSngReferenceId,
  huLegacySngReferenceId,
  isReferenceBot,
  huSolverPreviewId,
  huPracticalId,
} from "../../src/modules/play/seating.ts";
import { referenceIdentity } from "../bots/hu-reference-package.ts";
import { randomInt, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { z } from "zod";
import { DiskStore, hash } from "../store.ts";
import { contractVersion } from "../../src/modules/analysis/domain.ts";
import type { Reply } from "../../src/modules/analysis/domain.ts";
import { BotRegistry, botCatalog } from "../bots/registry.ts";
import type { BotRequest } from "../../contracts/bot.ts";
import type { StrategyService } from "../analysis/strategy-service.ts";
import {
  LivePolicyRuntime,
  type LiveSolverSession,
  type LiveSolverPause,
  type LiveSolverDecision,
  type LivePolicyReview,
} from "../policy/live-runtime.ts";
import {
  PracticalPolicyRuntime,
  practicalSessionSchema,
  type PracticalSession,
} from "../policy/practical-runtime.ts";
import type { PublicObservation } from "../../engines/policy-core/live.ts";
import {
  canRetrySolverPause,
  solverPauseDescription,
  solverPreviewNotice,
} from "../../src/modules/play/solver-pause.ts";
import {
  liveSessionSchema,
  livePauseSchema,
  liveDecisionSchema,
} from "../policy/session-schema.ts";
import { makeSeating, validateSeating } from "./seating.ts";
import {
  seatContext,
  seatingSchema,
  positions,
} from "../../src/modules/play/seating.ts";
import type { Seating } from "../../src/modules/play/seating.ts";
import type { BotDecisionRecord } from "../../src/modules/play/domain.ts";
import { gameSchemas } from "../../src/modules/play/domain.ts";
import type {
  GameAction,
  GameTool,
  HandSummary,
  HandView,
  ResearchSource,
  RuleView,
  Transition,
} from "../../src/modules/play/domain.ts";
import { Rules } from "./rules.ts";
import {
  stackBbSchema,
  startingChips,
} from "../../src/modules/play/stack-profile.ts";
import type { TrainingDepth } from "../../src/modules/play/stack-profile.ts";
import type { ReviewInput } from "../../src/modules/play/review.ts";
import {
  sngHandSchema,
  sngLevel,
  type SngHand,
} from "../../src/modules/play/sng.ts";

type Hand = {
  practicalSession?: PracticalSession;
  solverSession?: LiveSolverSession;
  solverPause?: LiveSolverPause;
  solverDecisions?: LiveSolverDecision[];
  stopped?: boolean;
  botAudit?: {
    sequence: number;
    origin: string;
    coreFallback: string | null;
    guardStatus?: string;
  }[];
  sng?: SngHand;
  stackBb?: TrainingDepth;
  seating?: Seating;
  botDecisions?: BotDecisionRecord[];
  transition?: Transition;
  id: string;
  number: number;
  revision: number;
  players: 2 | 6;
  hero: number;
  deck: string[];
  actions: GameAction[];
  marks: number[];
  state: RuleView;
  created: string;
};
class GameFault extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
const demand = (
  condition: unknown,
  message: string,
  code = "VALIDATION_ERROR",
) => {
  if (!condition) throw new GameFault(code, message);
};
const shuffle = () => {
  const cards = [..."23456789TJQKA"].flatMap((r) =>
    [..."cdhs"].map((s) => r + s),
  );
  for (let i = 51; i > 0; i--) {
    const j = randomInt(i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
};
export class GameService {
  private db: DatabaseSync;
  private rules = new Rules();
  private providers = new BotRegistry();
  private queue: Promise<unknown> = Promise.resolve();
  private live?: LivePolicyRuntime;
  private practical?: PracticalPolicyRuntime;
  constructor(
    private store: DiskStore,
    private strategies?: StrategyService,
    private entropy: { handId?: () => string; deck?: () => string[] } = {},
  ) {
    this.db = new DatabaseSync(join(store.directory, "hands.sqlite"));
    this.db
      .exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS metadata(name TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS hands(id TEXT PRIMARY KEY, number INTEGER NOT NULL, document TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY, hash TEXT NOT NULL, reply TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS studies(id TEXT PRIMARY KEY, document TEXT NOT NULL);`);
    this.db
      .prepare("INSERT OR IGNORE INTO metadata VALUES('workspace',?)")
      .run(store.state.workspaceId);
    const owner = this.db
      .prepare("SELECT value FROM metadata WHERE name='workspace'")
      .get() as { value: string };
    if (owner.value !== store.state.workspaceId) {
      this.db.close();
      throw Error("练习数据库属于其他工作区");
    }
    if (strategies) {
      this.live = new LivePolicyRuntime(
        store.directory,
        () => strategies.policy,
      );
      strategies.attachNativePolicy(this.live.native.engine);
      this.practical = new PracticalPolicyRuntime(strategies.policy);
    }
  }
  close() {
    this.live?.close();
    this.practical?.close();
    this.rules.close();
    this.providers.close();
    this.db.close();
  }
  restricted() {
    const row = this.db
      .prepare("SELECT document FROM hands ORDER BY number DESC LIMIT 1")
      .get() as { document: string } | undefined;
    return (
      !!row &&
      !JSON.parse(row.document).state.complete &&
      !JSON.parse(row.document).stopped
    );
  }
  reviewProfile(handId: string) {
    const hand = this.get(handId);
    demand(hand.state.complete, "完成本手后生成报告", "INFORMATION_RESTRICTED");
    return {
      players: hand.players,
      hero: hand.seating?.ruleToPhysical[hand.hero] ?? hand.hero,
      stackBb: hand.stackBb ?? 100,
      botId: hand.seating?.botId,
      sng: !!hand.sng,
    };
  }
  async reviewSolverPolicy(
    handId: string,
    sequence: number,
    cancelled: () => boolean = () => false,
  ): Promise<LivePolicyReview | undefined> {
    const hand = this.get(handId);
    demand(
      hand.state.complete && !this.restricted(),
      "完成当前作答后读取策略",
      "INFORMATION_RESTRICTED",
    );
    if (hand.seating?.botId !== huSolverPreviewId) return;
    demand(
      this.live && hand.solverSession,
      "原策略会话缺失",
      "UNSUPPORTED_INPUT",
    );
    const action = hand.actions[sequence];
    demand(
      action && Number.isInteger(sequence) && sequence >= 0,
      "原决定不存在",
    );
    const prefix = hand.actions.slice(0, sequence),
      state = await this.replay(hand, prefix);
    const result = await this.live!.review({
      handId,
      sequence,
      session: hand.solverSession!,
      observation: this.publicObservation(hand, state, prefix),
      ownCards: state.holes[action.actor],
      actual: {
        kind: action.kind,
        ...(action.kind === "raise" ? { amount: action.amount } : {}),
      },
      cancelled,
    });
    demand(
      !this.restricted(),
      "当前作答期间禁止读取策略",
      "INFORMATION_RESTRICTED",
    );
    return result;
  }
  async reviewPracticalPolicy(handId: string, sequence: number) {
    const hand = this.get(handId);
    demand(
      hand.state.complete && !this.restricted(),
      "完成当前作答后读取策略",
      "INFORMATION_RESTRICTED",
    );
    if (hand.seating?.botId !== huPracticalId) return;
    demand(
      this.practical && hand.practicalSession,
      "原近似策略会话缺失",
      "UNSUPPORTED_INPUT",
    );
    const action = hand.actions[sequence];
    demand(
      action && Number.isInteger(sequence) && sequence >= 0,
      "原决定不存在",
    );
    const state = await this.replay(hand, hand.actions.slice(0, sequence));
    return this.practical!.review(
      handId,
      hand.practicalSession!,
      sequence,
      state.holes[action.actor],
    );
  }
  private practicalState(hand: Hand) {
    demand(this.practical, "近似策略运行器尚未准备");
    const observation = this.publicObservation(hand);
    hand.practicalSession ??= this.practical!.newSession(observation);
    return { observation, session: hand.practicalSession };
  }
  async reviewBotContext(
    handId: string,
    input: ReviewInput,
    cancelled: () => boolean = () => false,
    includeDecision = true,
  ) {
    const hand = this.get(handId);
    demand(
      hand.state.complete,
      "完成本手后读取Bot范围",
      "INFORMATION_RESTRICTED",
    );
    const opponents = input.snapshot.active.flatMap((a, i) =>
      a && i !== input.snapshot.hero ? [i] : [],
    );
    demand(
      opponents.length === 1,
      "当前仅支持单一在池对手的Bot条件范围；多人联合范围尚未覆盖",
      "UNSUPPORTED_INPUT",
    );
    const opponent = opponents[0],
      provider = hand.seating?.botId;
    demand(
      provider,
      "旧牌谱没有固定Bot身份，不能重建其范围",
      "UNSUPPORTED_INPUT",
    );
    const observations: {
      request: Omit<BotRequest, "ownCards">;
      action: Omit<GameAction, "actor">;
      executed: string;
      fallback?: string;
    }[] = [];
    for (let sequence = 0; sequence < input.sequence; sequence++) {
      if (cancelled()) throw Error("Bot范围观察重建已取消");
      const action = hand.actions[sequence];
      const physical =
        hand.seating?.ruleToPhysical[action.actor] ?? action.actor;
      if (physical !== opponent) continue;
      const record = hand.botDecisions?.find((d) => d.sequence === sequence);
      demand(
        record && record.requested === provider && record.executed === provider,
        "该路径含未知或其他执行版本，不能绑定为当前Bot范围",
        "UNSUPPORTED_INPUT",
      );
      const audit = hand.botAudit?.find((d) => d.sequence === sequence);
      demand(
        !record?.fallback ||
          record.fallback === "size_capped" ||
          (isReferenceBot(provider!) &&
            (audit
              ? !audit.coreFallback && audit.origin !== "legal-safe"
              : [
                  "postflop-frozen-core",
                  "unsupported-depth",
                  "unsupported-blinds",
                  "off-tree",
                  "source-menu-not-legal",
                  "low-budget",
                ].includes(record.fallback))),
        "该路径含运行回退，无法可靠重建Bot动作似然",
        "UNSUPPORTED_INPUT",
      );
      const actions = hand.actions.slice(0, sequence),
        state = await this.replay(hand, actions);
      const { ownCards: _private, ...request } = this.botObservation({
        ...hand,
        actions,
        state,
      });
      request.requestId = hand.id;
      observations.push({
        request,
        action: {
          kind: action.kind,
          ...(action.amount === undefined ? {} : { amount: action.amount }),
        },
        executed: record!.executed,
        ...(record!.fallback ? { fallback: record!.fallback } : {}),
      });
    }
    const publicObservations = [];
    if (isReferenceBot(provider!))
      for (let sequence = 0; sequence < input.sequence; sequence++) {
        const actions = hand.actions.slice(0, sequence),
          state = await this.replay(hand, actions);
        const { ownCards: _private, ...request } = this.botObservation({
          ...hand,
          actions,
          state,
        });
        const action = hand.actions[sequence];
        const audit = hand.botAudit?.find((d) => d.sequence === sequence);
        const record = hand.botDecisions?.find((d) => d.sequence === sequence);
        publicObservations.push({
          request,
          action: {
            kind: action.kind,
            ...(action.amount === undefined ? {} : { amount: action.amount }),
          },
          ...(audit
            ? {
                execution: {
                  origin: audit.origin,
                  coreFallback: audit.coreFallback,
                  fallback: record?.fallback ?? null,
                },
                ...(audit.guardStatus
                  ? { guardExecution: { status: audit.guardStatus } }
                  : {}),
              }
            : {}),
        });
      }
    return {
      provider: provider!,
      decisionRequest: includeDecision
        ? this.botObservation({
            ...hand,
            actions: hand.actions.slice(0, input.sequence),
            state: await this.replay(
              hand,
              hand.actions.slice(0, input.sequence),
            ),
          })
        : undefined,
      reference: hand.seating?.reference,
      ...(isReferenceBot(provider!) ? { publicObservations } : {}),
      opponent,
      deadCards: [...input.snapshot.board],
      observations,
      maxSeconds: 30,
    };
  }
  async reviewPreflopContext(
    handId: string,
    cancelled: () => boolean = () => false,
  ) {
    const hand = this.get(handId);
    demand(
      hand.state.complete,
      "完成本手后读取翻前范围",
      "INFORMATION_RESTRICTED",
    );
    const nextStreet = hand.state.events.findIndex((e) => e.street > 0);
    const sequence = nextStreet < 0 ? hand.actions.length : nextStreet;
    const snapshot = this.project(hand, await this.replay(hand, []), []);
    return this.reviewBotContext(
      handId,
      {
        sequence,
        snapshot,
        root: snapshot,
        prefix: [],
        chosen: { actor: snapshot.hero, kind: "check" },
      },
      cancelled,
      false,
    );
  }
  async reviewInputs(
    handId: string,
    actorMode: "hero" | "bot" | "all" = "hero",
  ): Promise<ReviewInput[]> {
    const hand = this.get(handId);
    demand(hand.state.complete, "完成本手后生成报告", "INFORMATION_RESTRICTED");
    const result: ReviewInput[] = [];
    for (let sequence = 0; sequence < hand.actions.length; sequence++) {
      if (
        actorMode !== "all" &&
        (hand.actions[sequence].actor === hand.hero) !== (actorMode === "hero")
      )
        continue;
      const before = hand.actions.slice(0, sequence),
        state = await this.replay(hand, before);
      let start = sequence;
      while (start > 0 && hand.state.events[start - 1].street === state.street)
        start--;
      const rootActions = hand.actions.slice(0, start),
        root = await this.replay(hand, rootActions);
      const physical = (a: GameAction) => ({
        ...a,
        actor: hand.seating?.ruleToPhysical[a.actor] ?? a.actor,
      });
      // Post-hand audit may inspect this simulated Bot's own cards, but its
      // theory query still receives only those cards and the public prefix.
      const viewpoint = (s: RuleView, actions: GameAction[]) =>
        this.reviewView(hand, s, actions, hand.actions[sequence].actor);
      const flopStart =
        state.street >= 1
          ? hand.state.events.findIndex((event) => event.street === 1)
          : -1;
      const flopActions =
        flopStart >= 0 ? hand.actions.slice(0, flopStart) : undefined;
      const flopState = flopActions
        ? await this.replay(hand, flopActions)
        : undefined;
      result.push({
        ...(flopState
          ? {
              flopRoot: viewpoint(flopState, flopActions!),
              flopPrefix: hand.actions.slice(flopStart, sequence).map(physical),
            }
          : {}),
        sequence,
        actorRole: hand.actions[sequence].actor === hand.hero ? "hero" : "bot",
        snapshot: viewpoint(state, before),
        root: viewpoint(root, rootActions),
        prefix: hand.actions.slice(start, sequence).map(physical),
        chosen: physical(hand.actions[sequence]),
      });
    }
    return result;
  }
  private get(id: string): Hand {
    const row = this.db
      .prepare("SELECT document FROM hands WHERE id=?")
      .get(id) as { document: string } | undefined;
    demand(row, "找不到这手牌", "NOT_FOUND");
    return JSON.parse(row!.document) as Hand;
  }
  private source(id: string): ResearchSource {
    const row = this.db
      .prepare("SELECT document FROM studies WHERE id=?")
      .get(id) as { document: string } | undefined;
    demand(row, "找不到研究来源", "NOT_FOUND");
    return JSON.parse(row!.document);
  }
  private save(hand: Hand) {
    this.db
      .prepare(
        "INSERT INTO hands VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document",
      )
      .run(hand.id, hand.number, JSON.stringify(hand));
  }
  private reviewView(
    hand: Hand,
    state: RuleView,
    actions: GameAction[],
    actor = hand.hero,
  ): HandView {
    const view = this.project(hand, state, actions);
    if (actor === hand.hero) return view;
    return {
      ...view,
      hero: hand.seating?.ruleToPhysical[actor] ?? actor,
      heroCards: [...state.holes[actor]],
      decisions: state.events.flatMap((a, sequence) =>
        a.actor === actor
          ? [
              {
                sequence,
                street: a.street,
                kind: a.kind,
                ...(a.amount === undefined ? {} : { amount: a.amount }),
                marked: false,
              },
            ]
          : [],
      ),
    };
  }
  private project(
    hand: Hand,
    state = hand.state,
    actions = hand.actions,
  ): HandView {
    const { holes, shown, ...safe } = state;
    const physical = (r: number) => hand.seating?.ruleToPhysical[r] ?? r;
    const reorder = <T>(values: T[]) => {
      if (!values.length) return values;
      const out = Array<T>(values.length);
      values.forEach((v, r) => (out[physical(r)] = v));
      return out;
    };
    return {
      ...safe,
      ...(hand.solverPause
        ? {
            solverPause: {
              ...hand.solverPause,
              detail: solverPauseDescription(hand.solverPause),
            },
          }
        : {}),
      ...(hand.stopped ? { stopped: true } : {}),
      ...(hand.sng
        ? {
            sng: {
              ...hand.sng,
              status:
                state.complete && state.stacks.some((n) => n === 0)
                  ? state.stacks[hand.hero] > 0
                    ? ("won" as const)
                    : ("lost" as const)
                  : ("playing" as const),
              wins: hand.sng.priorWins.map(
                (n, p) =>
                  n +
                  (state.complete &&
                  state.payoffs[hand.seating!.ruleToPhysical.indexOf(p)] > 0
                    ? 1
                    : 0),
              ),
              handsPlayed: hand.seating!.handIndex - (state.complete ? 0 : 1),
            },
          }
        : {}),
      ...(state === hand.state && actions === hand.actions && hand.transition
        ? { transition: hand.transition }
        : {}),
      ...(hand.seating ? { session: seatContext(hand.seating) } : {}),
      ...(hand.botDecisions
        ? {
            botDecisions: hand.botDecisions
              .filter((d) => d.sequence < actions.length)
              .map((d) => ({ ...d, actor: physical(d.actor) })),
          }
        : {}),
      actor: state.actor === null ? null : physical(state.actor),
      stacks: reorder(state.stacks),
      bets: reorder(state.bets),
      active: reorder(state.active),
      payoffs: reorder(state.payoffs),
      events: state.events.map((e) => ({ ...e, actor: physical(e.actor) })),
      id: hand.id,
      stackBb: hand.stackBb ?? 100,
      revision: hand.revision,
      number: hand.number,
      hero: physical(hand.hero),
      heroCards: holes[hand.hero],
      revealed:
        state.complete && state.board.length === 5 ? reorder(shown) : [],
      ...(state.complete
        ? {
            trainingRevealed: reorder(
              holes.map((cards, i) => (i === hand.hero ? [] : cards)),
            ),
          }
        : {}),
      marks: hand.marks.filter((n) => n <= actions.length),
      decisions: state.events.flatMap((action, sequence) =>
        action.actor === hand.hero
          ? [
              {
                sequence,
                street: action.street,
                kind: action.kind,
                ...(action.amount === undefined
                  ? {}
                  : { amount: action.amount }),
                marked: hand.marks.includes(sequence),
              },
            ]
          : [],
      ),
    };
  }
  private ruleSetup(hand: Hand) {
    return hand.sng
      ? {
          stacks: hand.seating!.ruleToPhysical.map(
            (p) => hand.sng!.startingStacks[p],
          ),
          smallBlind: hand.sng.smallBlind,
          bigBlind: hand.sng.bigBlind,
        }
      : { stacks: Array(hand.players).fill(startingChips(hand.stackBb)) };
  }
  private async replay(hand: Hand, actions = hand.actions) {
    return this.rules.replay({
      players: hand.players,
      deck: hand.deck,
      actions,
      ...this.ruleSetup(hand),
    });
  }
  private async bots(hand: Hand) {
    // Legal, card-aware, versioned heuristic. These actions are not GTO claims.
    for (
      let i = 0;
      !hand.state.complete && hand.state.actor !== hand.hero;
      i++
    ) {
      demand(i < 200, "对手行动超过本手限制");
      const actor = hand.state.actor!;
      const botId = hand.seating?.botId ?? "baseline-heuristic/1";
      if (botId === huPracticalId) {
        const { observation, session } = this.practicalState(hand);
        const selected = this.practical!.choose(
          hand.id,
          observation,
          hand.state.holes[actor],
          session,
        );
        const action: GameAction = {
          actor,
          kind: selected.action.kind,
          ...(selected.action.kind === "raise"
            ? { amount: selected.action.amount }
            : {}),
        };
        const legal = hand.state.legal.find((a) => a.kind === action.kind);
        demand(
          legal &&
            (action.kind !== "raise" ||
              (action.amount! >= legal.min! && action.amount! <= legal.max!)),
          "近似策略输出不符合当前规则",
        );
        this.practical!.observe(
          hand.id,
          observation,
          action,
          session,
          false,
          selected.evidence,
        );
        (hand.botDecisions ??= []).push({
          sequence: hand.actions.length,
          actor,
          requested: botId,
          executed: botId,
          elapsedMs: selected.evidence.elapsedMs,
        });
        hand.actions.push(action);
        hand.state = await this.replay(hand);
        continue;
      }
      if (botId === huSolverPreviewId) {
        demand(this.live, "统一Solver策略运行器尚未准备");
        hand.solverSession ??= this.live!.newSession();
        const observation = this.publicObservation(hand);
        const selected = await this.live!.decide({
          handId: hand.id,
          sequence: hand.actions.length,
          observation,
          ownCards: [...hand.state.holes[actor]],
          seed: hash([hand.id, hand.actions.length, "solver-policy/1"]),
          session: hand.solverSession,
          flopRoot: async () => {
            const end = hand.state.events.findIndex((e) => e.street > 0),
              count = end < 0 ? hand.actions.length : end;
            const actions = hand.actions.slice(0, count),
              state = await this.replay(hand, actions);
            return this.publicObservation(hand, state, actions);
          },
        });
        if (selected.status === "paused") {
          hand.solverPause = selected.pause;
          return;
        }
        delete hand.solverPause;
        const action: GameAction = {
          actor,
          kind: selected.action.kind,
          ...(selected.action.kind === "raise"
            ? { amount: selected.action.amount }
            : {}),
        };
        const legal = hand.state.legal.find((a) => a.kind === action.kind);
        demand(
          legal &&
            (action.kind !== "raise" ||
              (action.amount! >= legal.min! && action.amount! <= legal.max!)),
          "Solver输出不符合当前规则",
        );
        (hand.solverDecisions ??= []).push(selected.evidence);
        (hand.botDecisions ??= []).push({
          sequence: hand.actions.length,
          actor,
          requested: botId,
          executed: botId,
          elapsedMs: selected.evidence.elapsedMs,
        });
        hand.actions.push(action);
        hand.state = await this.replay(hand);
        continue;
      }
      const reply = await this.providers.decide(
        botId,
        this.botObservation(hand),
        hand.seating?.reference,
      );
      const action: GameAction = { actor, ...reply.action };
      (hand.botDecisions ??= []).push({
        sequence: hand.actions.length,
        actor,
        requested: botId,
        executed: reply.executed,
        elapsedMs: reply.elapsedMs,
        ...(reply.fallback ? { fallback: reply.fallback } : {}),
      });
      if ("audit" in reply && reply.audit)
        (hand.botAudit ??= []).push({
          sequence: hand.actions.length,
          ...reply.audit,
        });
      hand.actions.push(action);
      hand.state = await this.replay(hand);
    }
  }
  private publicObservation(
    hand: Hand,
    state = hand.state,
    actions = hand.actions,
  ): PublicObservation {
    const view = this.project(hand, state, actions);
    return {
      originPlayers: hand.players,
      actor: view.actor!,
      dealerSeat: hand.seating?.dealerSeat ?? hand.players - 1,
      street: state.street,
      board: [...state.board],
      stacks: view.stacks,
      startingStacks:
        hand.sng?.startingStacks ??
        Array(hand.players).fill(startingChips(hand.stackBb)),
      bets: view.bets,
      active: view.active,
      pot: state.pot,
      smallBlind: hand.sng?.smallBlind ?? 50,
      bigBlind: hand.sng?.bigBlind ?? 100,
      history: view.events,
      legal: state.legal,
    };
  }
  private catalog() {
    return [
      ...botCatalog(),
      {
        id: huPracticalId,
        name: "HU 理论近似 · 连续练习",
        version: "1",
        tableSizes: [2],
        available: !!this.practical,
        status: "experimental",
        description:
          "精确翻前表优先；其他节点按范围权益、底池赔率和有限尺度近似。支持变化筹码与合法新尺寸，不作GTO EV评分。",
      },
      {
        id: huSolverPreviewId,
        name: "HU Solver 研究预览 · 翻后覆盖有限",
        version: "1-preview",
        tableSizes: [2],
        available:
          !!this.live &&
          !!this.strategies?.list().some((s) => s.status === "accepted"),
        status: "experimental",
        description: solverPreviewNotice,
      },
    ];
  }
  private botObservation(hand: Hand): BotRequest {
    const s = hand.state,
      actor = s.actor!,
      view = this.project(hand),
      physical = hand.seating?.ruleToPhysical[actor] ?? actor;
    return {
      contract: "riverline-bot/2",
      requestId: randomUUID(),
      handId: hand.id,
      sessionId: hand.seating?.sessionId ?? hand.id,
      revision: hand.revision,
      sequence: hand.actions.length,
      playerId: hand.seating?.playerIds[physical] ?? `legacy-${actor}`,
      originPlayers: hand.players,
      actor: physical,
      dealerSeat: hand.seating?.dealerSeat ?? hand.players - 1,
      street: s.street,
      ownCards: s.holes[actor],
      board: s.board,
      stacks: view.stacks,
      startingStacks:
        hand.sng?.startingStacks ??
        Array(hand.players).fill(startingChips(hand.stackBb)),
      bets: view.bets,
      active: view.active,
      pot: s.pot,
      smallBlind: hand.sng?.smallBlind ?? 50,
      bigBlind: hand.sng?.bigBlind ?? 100,
      handIndex: hand.seating?.handIndex ?? hand.number,
      history: view.events,
      legal: s.legal,
      seed: hash([hand.id, hand.actions.length, "bot-heuristic/1"]),
      budgetMs: 300,
    };
  }
  private summary(hand: Hand): HandSummary {
    return {
      ...(hand.stopped ? { stopped: true } : {}),
      ...(hand.solverPause && !hand.stopped ? { paused: true } : {}),
      ...(hand.sng
        ? { sng: { bigBlind: hand.sng.bigBlind, level: hand.sng.level } }
        : {}),
      ...(hand.seating
        ? {
            position: seatContext(hand.seating).positions[
              hand.seating.heroSeat
            ],
            sessionId: hand.seating.sessionId,
            botId: hand.seating.botId,
          }
        : { position: positions(hand.players)[hand.hero] }),
      id: hand.id,
      number: hand.number,
      hero: hand.seating?.heroSeat ?? hand.hero,
      players: hand.players,
      complete: hand.state.complete,
      stackBb: hand.stackBb ?? 100,
      decisions: hand.actions.filter((a) => a.actor === hand.hero).length,
      marked: hand.marks.length,
      net: hand.state.complete ? hand.state.payoffs[hand.hero] : null,
      created: hand.created,
    };
  }
  execute(name: GameTool, raw: unknown): Promise<Reply> {
    const task = this.queue.then(() => this.call(name, raw));
    this.queue = task.catch(() => {});
    return task;
  }
  private async call(name: GameTool, raw: unknown): Promise<Reply> {
    try {
      const input = gameSchemas[name].parse(raw);
      demand(
        input.workspaceId === this.store.state.workspaceId,
        "工作区不匹配",
      );
      demand(
        !this.store.state.independent,
        "请先完成当前独立题，再进入整手练习",
        "INFORMATION_RESTRICTED",
      );
      const write = ![
        "game_list",
        "game_bot_list",
        "game_get",
        "game_transition_query",
        "game_review",
        "game_study_get",
        "game_export",
      ].includes(name);
      const key = `${name}:${input.requestId ?? ""}`,
        payloadHash = hash(input);
      if (write) {
        const receipt = this.db
          .prepare("SELECT hash,reply FROM receipts WHERE id=?")
          .get(key) as { hash: string; reply: string } | undefined;
        if (receipt) {
          demand(
            receipt.hash === payloadHash,
            "同一请求不能提交不同内容",
            "IDEMPOTENCY_CONFLICT",
          );
          const cached = JSON.parse(receipt.reply) as Reply;
          // A receipt must obey the current observation boundary as well as its original one.
          // Keep retries of the active hand safe; do not reopen past research or showdown data.
          if (this.restricted()) {
            demand(
              [
                "game_create",
                "game_next",
                "game_act",
                "game_mark",
                "game_solver_resume",
                "game_solver_stop",
              ].includes(name),
              "完成当前整手后再查看历史或研究",
              "INFORMATION_RESTRICTED",
            );
            const handId = cached.ok
              ? (cached.data as { id?: string }).id
              : undefined;
            demand(
              handId &&
                !this.get(handId).state.complete &&
                !this.get(handId).stopped,
              "完成当前整手后再读取旧行动回执",
              "INFORMATION_RESTRICTED",
            );
          }
          return cached;
        }
        demand(
          input.expectedRevision === this.store.state.revision,
          "工作区已更新，请刷新后重试",
          "REVISION_CONFLICT",
        );
      }
      const arg = input as z.infer<typeof gameSchemas.game_act> & {
        decision?: number;
        players?: 2 | 6;
        stackBb?: TrainingDepth;
        studyId?: string;
        caseId?: string;
        note?: string;
        backup?: unknown;
        positionMode?: "rotate" | "fixed" | "random";
        fixedPosition?: number;
        botId?: Seating["botId"];
        referenceScenario?: "old-limp" | "new-no-rake";
        position?: string;
        street?: number;
        markedOnly?: boolean;
      };
      if (this.restricted()) {
        demand(
          [
            "game_list",
            "game_bot_list",
            "game_get",
            "game_transition_query",
            "game_act",
            "game_mark",
            "game_solver_resume",
            "game_solver_stop",
          ].includes(name),
          "完成当前整手后再查看历史、研究或开始下一手",
          "INFORMATION_RESTRICTED",
        );
        if (name === "game_get" || name === "game_transition_query")
          demand(
            !this.get(arg.handId).state.complete &&
              !this.get(arg.handId).stopped,
            "完成当前整手后再查看历史手牌",
            "INFORMATION_RESTRICTED",
          );
      }
      let result: unknown,
        saveHand: Hand | undefined,
        saveSource: ResearchSource | undefined;
      const importHands: Hand[] = [],
        importSources: ResearchSource[] = [];
      if (name === "game_bot_list") result = this.catalog();
      else if (name === "game_list") {
        result = (
          this.db
            .prepare(
              "SELECT document FROM hands ORDER BY number DESC LIMIT 1000",
            )
            .all() as { document: string }[]
        )
          .map((r) => JSON.parse(r.document) as Hand)
          .filter(
            (h) =>
              (!arg.position ||
                (h.seating
                  ? seatContext(h.seating).positions[h.seating.heroSeat]
                  : positions(h.players)[h.hero]) === arg.position) &&
              (!arg.markedOnly || h.marks.length > 0) &&
              (arg.street === undefined ||
                h.state.events.some(
                  (e) => e.actor === h.hero && e.street === arg.street,
                )),
          )
          .slice(0, 100)
          .map((h) => this.summary(h));
      } else if (name === "game_create" || name === "game_next") {
        let players = arg.players ?? 6;
        let stackBb = arg.stackBb ?? 100;
        let previousLayout: Seating | undefined;
        let previousHand: Hand | undefined;
        if (name === "game_next") {
          const previous = this.get(arg.handId);
          demand(previous.state.complete, "请先完成当前这手牌");
          players = previous.players;
          stackBb = previous.stackBb ?? 100;
          const latest = this.db
            .prepare("SELECT id FROM hands ORDER BY number DESC LIMIT 1")
            .get() as { id: string };
          demand(latest.id === previous.id, "请从最近一手继续会话，或新建练习");
          previousLayout = previous.seating;
          previousHand = previous;
        }
        const unfinished = this.db
          .prepare("SELECT document FROM hands ORDER BY number DESC LIMIT 1")
          .get() as { document: string } | undefined;
        demand(
          !unfinished ||
            JSON.parse(unfinished.document).state.complete ||
            JSON.parse(unfinished.document).stopped,
          "已有未完成手牌，请先继续",
        );
        const number = Number(
          (
            this.db
              .prepare("SELECT COALESCE(MAX(number),0)+1 AS n FROM hands")
              .get() as { n: number }
          ).n,
        );
        const sngMode =
          name === "game_next"
            ? !!previousHand?.sng
            : gameSchemas.game_create.parse(input).mode === "sng";
        demand(
          !sngMode || (players === 2 && stackBb === 100),
          "SNG仅支持单挑，每人100BB起步",
        );
        const selectedBot =
          previousLayout?.botId ??
          (raw as { botId?: Seating["botId"] }).botId ??
          (players === 2 &&
          botCatalog().some((b) => b.id === huSngReferenceId && b.available)
            ? huSngReferenceId
            : "baseline-heuristic/1");
        demand(
          !sngMode ||
            [
              "baseline-heuristic/1",
              huSngReferenceId,
              huSolverPreviewId,
              huPracticalId,
            ].includes(selectedBot) ||
            (name === "game_next" &&
              ["hu-v2.2.2-experimental", huLegacySngReferenceId].includes(
                selectedBot,
              )),
          "新SNG使用已修复有效筹码的HU数据增强Bot或基础对手；旧版本仅保留历史会话",
        );
        if (sngMode && previousHand)
          demand(
            previousHand.state.stacks.every((n) => n > 0),
            "本场SNG已结束，请新开一场",
            "TOO_LATE",
          );
        const seating = makeSeating(
          players,
          {
            positionMode: sngMode
              ? "rotate"
              : (previousLayout?.mode ?? arg.positionMode ?? "rotate"),
            fixedPosition:
              previousLayout?.fixedPosition ?? arg.fixedPosition ?? 0,
            botId: selectedBot,
            ...(isReferenceBot(selectedBot)
              ? {
                  reference:
                    previousLayout?.reference ??
                    referenceIdentity(
                      arg.referenceScenario ?? "old-limp",
                      selectedBot,
                    ),
                }
              : {}),
          },
          previousLayout,
        );
        demand(players === 2 || stackBb === 100, "六人桌当前只支持100BB");
        demand(botSupportsTable(seating.botId, players), "对手不支持当前桌型");
        demand(
          seating.botId !== huReferenceId || stackBb === 100,
          "参考候选仅支持HU100BB",
        );
        demand(
          !arg.referenceScenario || isReferenceBot(seating.botId),
          "参考场景仅适用于参考候选",
        );
        demand(
          this.catalog().some((b) => b.id === seating.botId && b.available),
          "对手发行包或运行环境不可用，请检查固定Bot包和Python环境",
        );
        if (
          ![huSolverPreviewId, huPracticalId].includes(
            seating.botId as typeof huSolverPreviewId,
          )
        )
          await this.providers.warm(seating.botId, seating.reference);
        const hand: Hand = {
          ...(sngMode
            ? {
                sng: {
                  version: "sng/1" as const,
                  ...sngLevel(seating.handIndex),
                  startingStacks: previousHand
                    ? (this.project(previousHand).stacks as [number, number])
                    : ([10000, 10000] as [number, number]),
                  priorWins: previousHand
                    ? (this.project(previousHand).sng!.wins as [number, number])
                    : ([0, 0] as [number, number]),
                  ...(previousHand ? { previousHandId: previousHand.id } : {}),
                },
              }
            : {}),
          stackBb,
          seating,
          ...(seating.botId === huSolverPreviewId
            ? { solverSession: this.live!.newSession() }
            : {}),
          botDecisions: [],
          id: this.entropy.handId?.() ?? randomUUID(),
          number,
          revision: 0,
          players,
          hero: seating.ruleToPhysical.indexOf(seating.heroSeat),
          deck: this.entropy.deck?.() ?? shuffle(),
          actions: [],
          marks: [],
          state: undefined!,
          created: new Date().toISOString(),
        };
        hand.state = await this.replay(hand);
        await this.bots(hand);
        hand.transition = {
          batchId: hash([hand.id, hand.revision, hand.actions]),
          fromRevision: -1,
          toRevision: hand.revision,
          fromAction: 0,
          toAction: hand.actions.length,
        };
        saveHand = hand;
        result = this.project(hand);
      } else if (name === "game_transition_query") {
        const query = gameSchemas.game_transition_query.parse(input),
          hand = this.get(query.handId),
          t = hand.transition;
        demand(
          t &&
            t.batchId === query.batchId &&
            t.toRevision === query.handRevision &&
            hand.revision === query.handRevision,
          "动作批次已变化，请同步当前回合",
          "REVISION_CONFLICT",
        );
        const replayed = await this.rules.replay({
          players: hand.players,
          ...this.ruleSetup(hand),
          deck: hand.deck,
          actions: hand.actions.slice(0, t!.toAction),
          trace: {
            afterActions: t!.fromAction,
            includeInitial: t!.fromRevision === -1,
            offset: query.offset,
            limit: query.limit,
          },
        });
        const page = replayed.trace!;
        demand(query.offset <= page.total, "动作帧游标超出范围");
        const { transition: _, ...base } = this.project(hand);
        result = {
          batchId: t!.batchId,
          revision: hand.revision,
          total: page.total,
          nextOffset: page.nextOffset,
          items: page.frames.map((f) => {
            const { shown, ...safe } = f.snapshot;
            return {
              id: `${t!.batchId}:${f.sequence}`,
              sequence: f.sequence,
              kind: f.kind,
              actor:
                f.actor === null
                  ? null
                  : (hand.seating?.ruleToPhysical[f.actor] ?? f.actor),
              amount: f.amount,
              returned:
                f.returned && hand.seating
                  ? physicalArray(f.returned, hand.seating)
                  : f.returned,
              view: {
                ...base,
                ...safe,
                actor:
                  f.actor === null
                    ? null
                    : (hand.seating?.ruleToPhysical[f.actor] ?? f.actor),
                stacks: hand.seating
                  ? physicalArray(f.snapshot.stacks, hand.seating)
                  : f.snapshot.stacks,
                bets: hand.seating
                  ? physicalArray(f.snapshot.bets, hand.seating)
                  : f.snapshot.bets,
                active: hand.seating
                  ? physicalArray(f.snapshot.active, hand.seating)
                  : f.snapshot.active,
                payoffs: hand.seating
                  ? physicalArray(f.snapshot.payoffs, hand.seating)
                  : f.snapshot.payoffs,
                botDecisions: base.botDecisions?.filter(
                  (d) => d.sequence < f.actionCount,
                ),
                legal: [],
                trainingRevealed: f.snapshot.complete
                  ? base.trainingRevealed
                  : undefined,
                revealed: hand.seating
                  ? physicalArray(shown, hand.seating)
                  : shown,
                events: base.events.slice(0, f.actionCount),
                decisions: base.decisions.filter(
                  (d) => d.sequence < f.actionCount,
                ),
                marks: base.marks.filter((n) => n < f.actionCount),
              },
            };
          }),
        };
        demand(
          Buffer.byteLength(JSON.stringify(result)) <= 65536,
          "动作帧分页超过64KiB，请缩小页数",
        );
      } else if (name === "game_get")
        result = this.project(this.get(arg.handId));
      else if (name === "game_solver_resume" || name === "game_solver_stop") {
        const hand = this.get(arg.handId),
          revision = arg.handRevision;
        demand(
          hand.seating?.botId === huSolverPreviewId &&
            hand.solverPause &&
            !hand.stopped &&
            !hand.state.complete,
          "当前没有可操作的Solver暂停节点",
        );
        demand(
          hand.revision === revision,
          "该手牌已变化，请刷新后重试",
          "REVISION_CONFLICT",
        );
        const fromAction = hand.actions.length,
          fromRevision = hand.revision;
        if (name === "game_solver_stop") {
          this.live?.cancel();
          hand.stopped = true;
        } else {
          demand(
            canRetrySolverPause(hand.solverPause!),
            solverPauseDescription(hand.solverPause!),
            "UNSUPPORTED_INPUT",
          );
          await this.bots(hand);
        }
        hand.revision++;
        hand.transition = {
          batchId: hash([hand.id, hand.revision, hand.actions]),
          fromRevision,
          toRevision: hand.revision,
          fromAction,
          toAction: hand.actions.length,
        };
        saveHand = hand;
        result = this.project(hand);
      } else if (name === "game_act" || name === "game_mark") {
        const hand = this.get(arg.handId);
        const fromRevision = hand.revision,
          fromAction = hand.actions.length;
        demand(
          !hand.state.complete &&
            !hand.stopped &&
            !hand.solverPause &&
            hand.state.actor === hand.hero,
          "当前不是你的行动节点",
        );
        if (name === "game_mark") {
          demand(
            arg.decision === hand.actions.length,
            "该决策已变化，请刷新",
            "REVISION_CONFLICT",
          );
          hand.marks = [...new Set([...hand.marks, arg.decision!])];
        } else {
          demand(
            hand.revision === arg.handRevision,
            "该手牌已变化，请刷新后重试",
            "REVISION_CONFLICT",
          );
          const legal = hand.state.legal.find((a) => a.kind === arg.kind);
          demand(legal, "当前行动不合法");
          if (arg.kind === "raise")
            demand(
              Number.isInteger(arg.amount) &&
                arg.amount! >= legal!.min! &&
                arg.amount! <= legal!.max!,
              "金额不在合法范围内",
            );
          else demand(arg.amount === undefined, "此行动不需要下注额");
          if (hand.seating?.botId === huPracticalId) {
            const { observation, session } = this.practicalState(hand);
            this.practical!.observe(
              hand.id,
              observation,
              {
                kind: arg.kind!,
                ...(arg.kind === "raise" ? { amount: arg.amount } : {}),
              },
              session,
              true,
            );
          }
          hand.actions.push({
            actor: hand.hero,
            kind: arg.kind,
            ...(arg.kind === "raise" ? { amount: arg.amount } : {}),
          });
          hand.state = await this.replay(hand);
          await this.bots(hand);
        }
        hand.revision++;
        if (name === "game_act")
          hand.transition = {
            batchId: hash([hand.id, hand.revision, hand.actions]),
            fromRevision,
            toRevision: hand.revision,
            fromAction,
            toAction: hand.actions.length,
          };
        saveHand = hand;
        result = this.project(hand);
      } else if (name === "game_review" || name === "game_research") {
        const hand = this.get(arg.handId);
        demand(
          hand.state.complete,
          "完成本手后查看复盘与研究",
          "INFORMATION_RESTRICTED",
        );
        if (name === "game_review" && arg.decision === undefined)
          result = this.project(hand);
        else {
          const seq = arg.decision!;
          demand(hand.actions[seq], "请选择一次真实行动");
          const state = await this.replay(hand, hand.actions.slice(0, seq));
          const snapshot =
            name === "game_research"
              ? this.reviewView(
                  hand,
                  state,
                  hand.actions.slice(0, seq),
                  hand.actions[seq].actor,
                )
              : this.project(hand, state, hand.actions.slice(0, seq));
          if (name === "game_review") result = snapshot;
          else {
            const id = `study-${hand.id}-${seq}`,
              source: ResearchSource = {
                id,
                handId: hand.id,
                sequence: seq,
                handHash: hash([hand.deck, hand.actions]),
                snapshot,
                eligible:
                  [3, 4, 5].includes(state.board.length) &&
                  state.active.filter(Boolean).length === 2,
                reason:
                  "当前可计算两人翻牌、转牌或河牌的受限局部模型；范围来源和行动覆盖以固定解为准，其余节点可保存研究笔记。",
              };
            if (source.eligible) {
              let start = seq;
              while (
                start > 0 &&
                hand.state.events[start - 1].street === state.street
              )
                start--;
              const root = await this.replay(
                hand,
                hand.actions.slice(0, start),
              );
              source.root = {
                heroPlayer: root.actor === hand.actions[seq].actor ? 0 : 1,
                board: root.board,
                pot: root.pot,
                stack: Math.min(
                  ...root.stacks.filter((_, i) => root.active[i]),
                ),
                path: hand.actions.slice(start, seq).map((a) => ({
                  ...a,
                  actor: hand.seating?.ruleToPhysical[a.actor] ?? a.actor,
                })),
              };
            }
            const existing = this.db
              .prepare("SELECT document FROM studies WHERE id=?")
              .get(id) as { document: string } | undefined;
            // Capabilities and optional observation fields can grow while the
            // original hand stays fixed. Rebuild its facts, preserving notes
            // and an explicitly linked case from the saved study.
            result = existing
              ? { ...JSON.parse(existing.document), ...source }
              : source;
            saveSource = result as ResearchSource;
          }
        }
      } else if (name === "game_study_get") result = this.source(arg.studyId!);
      else if (name === "game_study_note") {
        const source = this.source(arg.studyId!);
        source.note = arg.note;
        saveSource = source;
        result = source;
      } else if (name === "game_study_link") {
        const source = this.source(arg.studyId!),
          cases = this.store.state.real?.cases ?? {},
          versioned = /^(.*)@(\d+)$/.exec(arg.caseId!),
          latest = versioned ? cases[versioned[1]] : undefined,
          c =
            cases[arg.caseId!] ??
            (latest?.ref.version === Number(versioned?.[2])
              ? latest
              : undefined);
        demand(c, "研究案例不存在");
        demand(
          source.eligible &&
            (source.root?.board.join() === c!.board.join() ||
              (["hu-wide-postflop/7", "hu-general-postflop/8"].includes(
                c!.turn?.kind ?? "",
              ) &&
                source.snapshot.board.join() === c!.board.join()) ||
              (c!.turn?.kind === "hu-flop/6" &&
                source.snapshot.players === 2 &&
                source.snapshot.board.slice(0, 3).join() === c!.board.join())),
          "研究来源与案例牌面不匹配",
        );
        source.caseRef = c!.ref;
        saveSource = source;
        result = source;
      } else if (name === "game_export") {
        const payload = {
          version: "riverline-hands/1",
          hands: (
            this.db
              .prepare("SELECT document FROM hands ORDER BY number LIMIT 1000")
              .all() as { document: string }[]
          ).map((r) => {
            const hand = JSON.parse(r.document);
            return hand.practicalSession
              ? {
                  ...hand,
                  practicalSession: packPracticalSession(hand.practicalSession),
                }
              : hand;
          }),
          studies: (
            this.db
              .prepare("SELECT document FROM studies LIMIT 1000")
              .all() as { document: string }[]
          ).map((r) => JSON.parse(r.document)),
        };
        demand(
          Number(
            (
              this.db.prepare("SELECT COUNT(*) AS n FROM hands").get() as {
                n: number;
              }
            ).n,
          ) <= 1000,
          "练习备份超过当前1000手上限，请保留数据库并联系维护者",
        );
        result = { payload, checksum: hash(payload), privateReplayData: true };
      } else if (name === "game_import") {
        const backup = arg.backup;
        const card = z.string().regex(/^[2-9TJQKA][cdhs]$/),
          action = z
            .object({
              actor: z.number().int().min(0).max(5),
              kind: z.enum(["fold", "check", "call", "raise"]),
              amount: z.number().int().positive().max(20000).optional(),
            })
            .strict();
        const bundle = z
          .object({
            payload: z
              .object({
                version: z.literal("riverline-hands/1"),
                hands: z
                  .array(
                    z
                      .object({
                        id: z.string().uuid(),
                        number: z.number().int().positive(),
                        revision: z.number().int().nonnegative(),
                        players: z.union([z.literal(2), z.literal(6)]),
                        stackBb: stackBbSchema.optional(),
                        sng: sngHandSchema.optional(),
                        practicalSession: practicalSessionSchema.optional(),
                        solverSession: liveSessionSchema.optional(),
                        solverPause: livePauseSchema.optional(),
                        solverDecisions: z
                          .array(liveDecisionSchema)
                          .max(300)
                          .optional(),
                        stopped: z.literal(true).optional(),
                        botAudit: z
                          .array(
                            z
                              .object({
                                sequence: z.number().int().nonnegative(),
                                origin: z.string(),
                                coreFallback: z.string().nullable(),
                                guardStatus: z.string().optional(),
                              })
                              .strict(),
                          )
                          .max(300)
                          .optional(),
                        hero: z.number().int().min(0).max(5),
                        deck: z.array(card).length(52),
                        actions: z.array(action).max(300),
                        marks: z.array(z.number().int().nonnegative()).max(100),
                        state: z.unknown(),
                        created: z.string().datetime(),
                        seating: seatingSchema.optional(),
                        botDecisions: z
                          .array(
                            z
                              .object({
                                sequence: z.number().int().nonnegative(),
                                actor: z.number().int().min(0).max(5),
                                requested: z.string(),
                                executed: z.string(),
                                elapsedMs: z.number().finite().nonnegative(),
                                fallback: z.string().max(120).optional(),
                              })
                              .strict(),
                          )
                          .max(300)
                          .optional(),
                        transition: z
                          .object({
                            batchId: z.string(),
                            fromRevision: z.number().int().min(-1),
                            toRevision: z.number().int().nonnegative(),
                            fromAction: z.number().int().nonnegative(),
                            toAction: z.number().int().nonnegative(),
                          })
                          .strict()
                          .optional(),
                      })
                      .strict(),
                  )
                  .max(1000),
                studies: z.array(z.unknown()).max(1000),
              })
              .strict(),
            checksum: z.string(),
            privateReplayData: z.literal(true),
          })
          .strict()
          .parse(unpackPracticalBackup(backup));
        const unique = new Set<string>(),
          numbers = new Set<number>();
        for (const value of bundle.payload.hands) {
          demand(
            !unique.has(value.id) && value.hero < value.players,
            "备份手牌身份无效",
          );
          unique.add(value.id);
          demand(!numbers.has(value.number), "备份含重复手牌序号");
          numbers.add(value.number);
          const hand = value as Hand;
          if (hand.seating?.botId === huPracticalId) {
            const session = hand.practicalSession;
            demand(
              session && session.steps.length === hand.actions.length,
              "近似策略备份缺少完整公开序列",
            );
            for (const [i, step] of session!.steps.entries()) {
              const prefix = hand.actions.slice(0, i),
                state = await this.replay(hand, prefix),
                actual = hand.actions[i];
              demand(
                hash(step.observation) ===
                  hash(this.publicObservation(hand, state, prefix)) &&
                  step.action.position ===
                    (actual.actor === 0 ? "BB" : "BTN/SB") &&
                  step.action.kind === actual.kind &&
                  (actual.kind !== "raise" ||
                    actual.amount === step.action.amount),
                "近似策略证据与真实公开前缀不一致",
              );
            }
            const ranges = structuredClone(session!.initialRanges);
            for (const step of session!.steps) {
              ranges[step.action.position === "BB" ? 0 : 1] = step.weights;
            }
            demand(
              hash(ranges) === hash(session!.ranges),
              "近似策略末步范围不一致",
            );
          } else
            demand(!hand.practicalSession, "旧Bot备份不能注入近似策略状态");
          if (hand.seating?.botId === huSolverPreviewId) {
            demand(hand.solverSession, "Solver备份缺少固定策略身份");
            demand(
              !hand.stopped || !!hand.solverPause,
              "停止记录缺少原暂停节点",
            );
            demand(
              !hand.solverSession!.native ||
                hand.solverSession!.native.root.input.caseId === hand.id,
              "Solver根与手牌身份不一致",
            );
            demand(
              (hand.solverDecisions?.length ?? 0) ===
                (hand.botDecisions?.length ?? 0),
              "Solver行动证据缺失",
            );
            for (const evidence of hand.solverDecisions ?? []) {
              const actual = hand.actions[evidence.sequence],
                record = hand.botDecisions?.find(
                  (r) => r.sequence === evidence.sequence,
                );
              demand(
                actual &&
                  actual.actor !== hand.hero &&
                  record?.executed === huSolverPreviewId &&
                  actual.kind === evidence.selectedAction.kind &&
                  (actual.kind !== "raise" ||
                    actual.amount === evidence.selectedAction.amount),
                "Solver记录与实际行动不一致",
              );
              if (evidence.model)
                demand(
                  evidence.model.inputHash ===
                    hand.solverSession!.native?.root.inputHash &&
                    evidence.model.solutionHash ===
                      hand.solverSession!.native?.root.native.hash,
                  "Solver行动与固定原生解不一致",
                );
            }
          } else
            demand(
              !hand.solverSession &&
                !hand.solverPause &&
                !hand.solverDecisions &&
                !hand.stopped,
              "旧Bot备份不能注入Solver策略状态",
            );
          demand(
            hand.players === 2 || (hand.stackBb ?? 100) === 100,
            "六人桌备份深度不支持",
          );
          if (hand.seating)
            validateSeating(hand.seating, hand.players, hand.hero);
          if (hand.sng) {
            demand(
              hand.players === 2 &&
                (hand.stackBb ?? 100) === 100 &&
                hand.seating?.mode === "rotate" &&
                [
                  "baseline-heuristic/1",
                  "hu-v2.2.2-experimental",
                  huSngReferenceId,
                  huLegacySngReferenceId,
                  huSolverPreviewId,
                  huPracticalId,
                ].includes(hand.seating.botId),
              "SNG备份模式或对手无效",
            );
            const level = sngLevel(hand.seating!.handIndex);
            demand(
              hash(level) ===
                hash({
                  level: hand.sng.level,
                  smallBlind: hand.sng.smallBlind,
                  bigBlind: hand.sng.bigBlind,
                }) &&
                hand.sng.startingStacks.reduce((a, b) => a + b, 0) === 20000,
              "SNG盲注或总筹码不一致",
            );
            if (hand.seating!.handIndex === 1) {
              demand(
                !hand.sng.previousHandId &&
                  hash(hand.sng.startingStacks) === hash([10000, 10000]) &&
                  hash(hand.sng.priorWins) === hash([0, 0]),
                "SNG初始筹码或战绩无效",
              );
            } else {
              const previous = bundle.payload.hands.find(
                (h) => h.id === hand.sng!.previousHandId,
              ) as Hand | undefined;
              demand(
                previous?.sng &&
                  previous.state.complete &&
                  previous.state.stacks.every((n) => n > 0) &&
                  previous.number < hand.number &&
                  previous.seating?.sessionId === hand.seating!.sessionId &&
                  previous.seating.handIndex + 1 === hand.seating!.handIndex &&
                  previous.seating.botId === hand.seating!.botId &&
                  previous.seating.heroSeat === hand.seating!.heroSeat &&
                  hash(previous.seating.playerIds) ===
                    hash(hand.seating!.playerIds) &&
                  (previous.seating.dealerSeat + 1) % 2 ===
                    hand.seating!.dealerSeat,
                "SNG前后手连接无效",
              );
              demand(
                hash(this.project(previous!).stacks) ===
                  hash(hand.sng.startingStacks) &&
                  hash(this.project(previous!).sng!.wins) ===
                    hash(hand.sng.priorWins),
                "SNG结转筹码或战绩不一致",
              );
            }
          }
          if (hand.botDecisions)
            demand(
              hand.botDecisions.every(
                (d, i, all) =>
                  d.requested ===
                    (hand.seating?.botId ?? "baseline-heuristic/1") &&
                  (d.executed === d.requested ||
                    d.executed === "legal-safe/1") &&
                  d.actor !== hand.hero &&
                  hand.actions[d.sequence]?.actor === d.actor &&
                  (i === 0 || d.sequence > all[i - 1].sequence),
              ),
              "Bot记录与行动前缀不一致",
            );
          const replayed = await this.replay(hand);
          if (hand.transition) {
            const t = hand.transition;
            demand(
              t.toAction === hand.actions.length &&
                t.fromAction <= t.toAction &&
                t.fromRevision < t.toRevision &&
                t.toRevision <= hand.revision &&
                t.batchId === hash([hand.id, t.toRevision, hand.actions]),
              "备份动作批次身份无效",
            );
          }
          demand(
            (replayed.complete ||
              (hand.stopped &&
                hand.seating?.botId === huSolverPreviewId &&
                !!hand.solverPause)) &&
              hash(replayed) === hash(hand.state),
            "备份规则重放不一致或含未完成手牌",
          );
          demand(
            hand.marks.every((n) => hand.actions[n]?.actor === hand.hero),
            "疑问记录不是Hero决策",
          );
          const exists = this.db
            .prepare("SELECT document FROM hands WHERE id=?")
            .get(hand.id) as { document: string } | undefined;
          demand(
            !exists || hash(JSON.parse(exists.document)) === hash(hand),
            "本地同一手牌内容冲突",
          );
          const collision = this.db
            .prepare("SELECT id FROM hands WHERE number=? AND id<>?")
            .get(hand.number, hand.id);
          demand(!collision, "本地已有同序号的其他手牌，请导入空工作区");
          if (!exists) importHands.push(hand);
        }
        for (const value of bundle.payload.studies) {
          const source = z
            .object({
              id: z.string(),
              handId: z.string().uuid(),
              sequence: z.number().int().nonnegative(),
              handHash: z.string(),
              snapshot: z.unknown(),
              eligible: z.boolean(),
              reason: z.string(),
              root: z.unknown().optional(),
              caseRef: z.unknown().optional(),
              note: z.string().max(5000).optional(),
            })
            .strict()
            .parse(value) as ResearchSource;
          const hand = bundle.payload.hands.find(
            (h) => h.id === source.handId,
          ) as Hand | undefined;
          demand(
            hand &&
              !!hand.actions[source.sequence] &&
              source.id === `study-${hand.id}-${source.sequence}` &&
              source.handHash === hash([hand.deck, hand.actions]),
            "研究来源与备份手牌不匹配",
          );
          const prior = await this.replay(
            hand!,
            hand!.actions.slice(0, source.sequence),
          );
          demand(
            hash(
              this.reviewView(
                hand!,
                prior,
                hand!.actions.slice(0, source.sequence),
                hand!.actions[source.sequence].actor,
              ),
            ) ===
              hash({
                ...source.snapshot,
                stackBb: source.snapshot.stackBb ?? 100,
              }),
            "研究快照不是原始行动前信息",
          );
          // Recreate the research origin using the rule replay rather than trusting imported model metadata.
          source.eligible =
            [3, 4, 5].includes(prior.board.length) &&
            prior.active.filter(Boolean).length === 2;
          if (source.eligible) {
            let start = source.sequence;
            while (
              start > 0 &&
              hand!.state.events[start - 1].street === prior.street
            )
              start--;
            const root = await this.replay(
              hand!,
              hand!.actions.slice(0, start),
            );
            source.root = {
              heroPlayer:
                root.actor === hand!.actions[source.sequence].actor ? 0 : 1,
              board: root.board,
              pot: root.pot,
              stack: Math.min(...root.stacks.filter((_, i) => root.active[i])),
              path: hand!.actions.slice(start, source.sequence).map((a) => ({
                ...a,
                actor: hand!.seating?.ruleToPhysical[a.actor] ?? a.actor,
              })),
            };
          } else delete source.root;
          delete source.caseRef; // Analysis is a separate backup, never silently bind a local similarly named case.
          const exists = this.db
            .prepare("SELECT id FROM studies WHERE id=?")
            .get(source.id);
          if (!exists) importSources.push(source);
        }
        result = {
          importedHands: importHands.length,
          importedStudies: importSources.length,
        };
      }
      demand(
        !this.store.state.independent,
        "独立题期间禁止切换上下文",
        "INFORMATION_RESTRICTED",
      );
      const reply: Reply = {
        ok: true,
        contractVersion,
        workspaceId: this.store.state.workspaceId,
        revision: this.store.state.revision,
        requestId: input.requestId,
        artifactRefs: [],
        data: result,
      };
      demand(
        Buffer.byteLength(JSON.stringify(reply)) <= 1048576,
        "结果超过1MiB，请保留数据库并缩小备份",
      );
      if (write) {
        this.db.exec("BEGIN IMMEDIATE");
        try {
          if (saveHand) this.save(saveHand);
          for (const hand of importHands) this.save(hand);
          for (const source of importSources)
            this.db
              .prepare("INSERT INTO studies VALUES(?,?)")
              .run(source.id, JSON.stringify(source));
          if (saveSource)
            this.db
              .prepare(
                "INSERT INTO studies VALUES(?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document",
              )
              .run(saveSource.id, JSON.stringify(saveSource));
          this.db
            .prepare("INSERT INTO receipts VALUES(?,?,?)")
            .run(key, payloadHash, JSON.stringify(reply));
          this.db.exec("COMMIT");
        } catch (error) {
          this.db.exec("ROLLBACK");
          throw error;
        }
      }
      return reply;
    } catch (error) {
      return {
        ok: false,
        code: error instanceof GameFault ? error.code : "VALIDATION_ERROR",
        message: error instanceof Error ? error.message : "无法完成操作",
        retryable:
          error instanceof GameFault && error.code === "REVISION_CONFLICT",
      };
    }
  }
}

function physicalArray<T>(values: T[], layout: Seating): T[] {
  if (!values.length) return values;
  const result = Array<T>(values.length);
  values.forEach((v, r) => (result[layout.ruleToPhysical[r]] = v));
  return result;
}
