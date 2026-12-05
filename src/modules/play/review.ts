import { handClasses } from "../study/domain";
import type { HandView, GameAction } from "./domain";
import {
  botPostflopConfiguration,
  localHeroPlayer,
} from "./postflop-configuration";
import type { EvaluationCoverage } from "./feedback";

export type RangeProfile = "tight" | "standard" | "wide";
export type ReviewTarget = "bot" | "reference";
export type HeroReferenceRange = {
  status: "available" | "unavailable";
  weights?: Record<string, number>;
  actualDepthBb?: number;
  source?: { hash: string; name: string; depthBb: number };
  approximate: boolean;
  adjustments: string[];
  path: {
    position: "BB" | "BTN/SB";
    kind: "fold" | "check" | "call" | "raise";
    amount?: number;
  }[];
  reason?: string;
  canUseActionTemplate?: boolean;
};
export type BotRangeSnapshot = {
  weights?: Record<string, number>;
  kind: "prior" | "board" | "action";
  sequence?: number;
  street: number;
  board: string[];
  combos: string[];
};
export type BotRangeEvidence = {
  snapshots?: BotRangeSnapshot[];
  weights?: Record<string, number>;
  weightsSource?: "policy-replay" | "fixed-solution";
  provider: string;
  status: "available" | "unavailable";
  sourceHash?: string;
  rangeHash?: string;
  positiveCombos?: number;
  candidateCount?: number;
  steps?: {
    action?: string;
    retainedFrequency?: number;
    reason?: string;
    sequence: number;
    street: number;
    remaining?: number;
    [key: string]: unknown;
  }[];
  method?: string;
  policyOrigins?: string[];
  fallbackReasons?: string[];
  reason?: string;
};
export type ReviewInput = {
  actorRole?: "hero" | "bot";
  snapshot: HandView;
  flopRoot?: HandView;
  flopPrefix?: GameAction[];
  root: HandView;
  prefix: GameAction[];
  sequence: number;
  chosen: GameAction;
};
export type ReviewNode = {
  actorRole?: "hero" | "bot";
  localAnalysis?: {
    basis: "separate-local-reference";
    status: "pending" | "completed" | "unavailable";
    reason?: string;
  };
  practicalPolicy?: {
    method: "fixed-reference" | "theory-approximation";
    samples: number;
    equity?: number;
    standardError?: number;
  };
  policyModel?: import("../../../engines/policy-core/index").PolicyModelEvidence;
  policyBinding?: {
    executionReleaseHash: string;
    readerReleaseHash: string;
    sourceHash?: string;
    inputHash?: string;
    solutionHash?: string;
  };
  limpAvailable?: boolean;
  bigBlind?: number;
  estimate?: {
    samples: number;
    model: string;
    sourceHash: string;
    gapLowBb: number;
    gapHighBb: number;
    responseWarning?: string;
  };
  sourceTableContext?: import("./heads-up-context").HeadsUpTableContext;
  postflopModel?: "current-street-with-checkdown";
  heroRangeModel?:
    | "same-bot-preflop"
    | "uniform-public"
    | "standard-reference-preflop"
    | "original-native-policy"
    | "practical-policy";
  heroReference?: HeroReferenceRange;
  heroRangeHash?: string;
  heroInvestedBb?: number;
  botRange?: BotRangeEvidence;
  actionAmountOffset?: number;
  analysisLabels?: string[];
  coverage?: EvaluationCoverage;
  reference?: { id: string; hash: string; name: string };
  rangeLineage?: {
    packHash: string;
    originalSha256: string;
    rangeHash: string;
    inputHash: string;
    path: unknown[];
  };
  referenceStrategy?: { action: string; frequency: number }[];
  sequence: number;
  street: number;
  chosen: GameAction;
  marked: boolean;
  board: string[];
  potBb: number;
  callBb: number;
  requiredEquity: number | null;
  betPotFraction: number | null;
  status:
    | "facts"
    | "queued"
    | "running"
    | "completed"
    | "unsupported"
    | "failed"
    | "cancelled";
  reason: string;
  caseId?: string;
  caseRef?: import("../analysis/domain").Ref;
  jobId?: string;
  solutionId?: string;
  quality?: string;
  actions?: {
    action: string;
    evBb: number;
    frequency: number;
    standardErrorBb?: number;
    boundary?: "all-in" | "effective-all-in";
    opponentResponses?: {
      fold: number;
      call: number;
      check: number;
      raise: number;
      none: number;
      samples: number;
    };
  }[];
  chosenIndex?: number;
  gapBb?: number;
  equity?: number;
  nodeEvBb?: number;
  elapsedMs?: number;
  rangeClasses?: [string[], string[]];
  rangeCounts?: [number, number];
  player?: 0 | 1;
  path?: number[];
  turnPath?: import("../../../contracts/solver/turn.ts").TurnPath;
};
export type ReviewReport = {
  actionCoverage?: "all";
  prioritySequence?: number;
  preflopFlow?: {
    sequence: number;
    actor: number;
    action: string;
    modelledHero: boolean;
    weights?: Record<string, number>;
    reason?: string;
  }[];
  preflopFlowError?: string;
  deferred?: boolean;
  target?: ReviewTarget;
  version: "auto-review/1" | "auto-review/2" | "auto-review/3";
  handId: string;
  reportId?: string;
  previousReports?: {
    target?: ReviewTarget;
    reportId: string;
    updated: string;
    referenceHash?: string | null;
    status: string;
  }[];
  handHash: string;
  referenceHash?: string | null;
  heroReferenceHash?: string | null;
  profile: RangeProfile;
  status:
    | "queued"
    | "running"
    | "completed"
    | "cancelled"
    | "interrupted"
    | "failed";
  updated: string;
  nodes: ReviewNode[];
  error?: string;
};
const labels = {
  tight: "AA KK QQ JJ TT 99 AKs AQs KQs QJs AKo",
  standard: "AA KK QQ JJ TT 99 AKs AQs KQs QJs AKo 88 77 66 JTs ATs KJs T9s",
  wide: "AA KK QQ JJ TT 99 AKs AQs KQs QJs AKo 88 77 66 JTs ATs KJs T9s 55 44 98s",
};
export const profileNames = {
  tight: "较紧参考",
  standard: "标准参考",
  wide: "较宽参考",
};
export const rangeNotice =
  "自动参考范围 v1：有限牌类假设，未按历史推断对手范围，不是翻前GTO库；结果仅适用于该范围与行动树。";
export function referenceRanges(
  board: string[],
  heroCards: string[],
  hero: 0 | 1,
  profile: RangeProfile,
) {
  const heroClass = handClasses.find((h) =>
    h.combos.some(
      (c) =>
        c === heroCards.join("") || c === [...heroCards].reverse().join(""),
    ),
  )?.label;
  return ([0, 1] as const).map((p) => {
    const selected = new Set(labels[profile].split(" "));
    if (p === hero && heroClass) selected.add(heroClass);
    return Object.fromEntries(
      handClasses
        .filter((h) => selected.has(h.label))
        .flatMap((h) => h.combos)
        .filter(
          (c) => !board.includes(c.slice(0, 2)) && !board.includes(c.slice(2)),
        )
        .map((c) => [c, 10000]),
    );
  }) as [Record<string, number>, Record<string, number>];
}
export function nodeFacts(input: ReviewInput): ReviewNode {
  const s = input.snapshot,
    call = s.legal.find((a) => a.kind === "call")?.amount ?? 0,
    unit = s.sng?.bigBlind ?? 100,
    opponent = s.active.findIndex((live, p) => live && p !== s.hero),
    excess =
      opponent >= 0 && s.active.filter(Boolean).length === 2
        ? Math.max(0, s.bets[opponent] - s.bets[s.hero] - call)
        : 0,
    contestablePot = s.pot - excess;
  return {
    sequence: input.sequence,
    actorRole: input.actorRole ?? "hero",
    limpAvailable:
      s.street === 0 && call > 0 && !s.events.some((e) => e.kind === "raise"),
    bigBlind: unit,
    street: s.street,
    chosen: input.chosen,
    marked: s.marks.includes(input.sequence),
    board: s.board,
    potBb: contestablePot / unit,
    heroInvestedBb: s.bets[s.hero] / unit,
    callBb: call / unit,
    requiredEquity: call > 0 ? call / (contestablePot + call) : null,
    betPotFraction:
      input.chosen.kind === "raise" && s.pot > 0
        ? (input.chosen.amount! - s.bets[s.hero]) / s.pot
        : null,
    status: "facts",
    reason:
      s.street < 2
        ? "该街尚未接入真实求解；仅展示当时事实与价格，不评价行动对错。"
        : "等待检查局部模型。",
  };
}
export function autoConfiguration(input: ReviewInput, profile: RangeProfile) {
  const s = input.snapshot;
  if (s.board.length < 3) throw Error("翻前使用独立策略模型，不能作为翻后求解");
  const hero = localHeroPlayer(input);
  const ranges = referenceRanges(s.board, s.heroCards, hero, profile);
  const opponent = Object.fromEntries(
    Object.entries(ranges[1 - hero]).map(([c, w]) => [c, w / 10000]),
  );
  const local = botPostflopConfiguration(input, opponent);
  local.config.ranges = ranges;
  return {
    ...local,
    path: local.prefix.map((a) => ({
      actor: 0,
      kind: a.amount !== undefined ? ("raise" as const) : ("check" as const),
      ...(a.amount !== undefined ? { amount: a.amount } : {}),
    })),
    ranges,
  };
}
export function actionIndex(actions: string[], action: GameAction) {
  return actions.findIndex((label) => {
    const v = label.toLowerCase();
    if (action.kind !== "raise") return v === action.kind;
    return (
      /^(bet|raise|allin|all-in)/.test(v) &&
      Number(v.match(/\d+/)?.[0]) === action.amount
    );
  });
}
