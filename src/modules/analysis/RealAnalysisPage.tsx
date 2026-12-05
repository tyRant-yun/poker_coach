import {
  usesNativeFile,
  hasStreetMenus,
} from "../../../contracts/solver/model-capabilities.ts";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { returnKey, draftKey } from "../play/research-navigation";
import type { ResearchSession, ResearchHypothesis } from "./research-context";
import { streetNames } from "../play/domain";
import { connectAnalysis } from "./client";
import { Board, ComboCards } from "../../shared/ui";
import { CardSlots } from "../../shared/CardSlots";
import { RangeInput } from "./RangeInput";
import { ResearchWorkbench } from "./ResearchWorkbench";

import {
  centibb,
  parseRiverTree,
  percentageRiverDraft,
} from "./river-tree-draft";
import { scaleEvRow } from "../../shared/poker-display";
import { NodePath, actionColor, actionLabel as label } from "./ResultViews";
import type { TurnPath } from "../../../contracts/solver/turn";
import { researchExamples } from "./research-examples";

import type { Reply, Ref } from "./domain";
import { usesTurnPath } from "./real-domain";
import type {
  CaseTree,
  RealCase,
  RealSpec,
  RealJob,
  RealSolution,
  RealTool,
  ResearchView,
} from "./real-domain";
import s from "./RealAnalysisPage.module.css";
import { ProductNav } from "../play/ProductNav";
import { gameCall } from "../play/client";
import type { ResearchSource } from "../play/domain";
import { referenceRanges, rangeNotice } from "../play/review";
import {
  generalPostflopProfileSchema,
  compressedPostflopProfileSchema,
} from "../../../contracts/solver/general-postflop.ts";

type Workspace = {
  browse?: ResearchView;
  revision: number;
  restricted: boolean;
  cases: RealCase[];
  selectedCase?: RealCase;
  selectedSolution?: Ref;
  specs: RealSpec[];
  jobs: RealJob[];
  solutions: Pick<RealSolution, "ref" | "spec" | "quality" | "iterations">[];
};
type Row = {
  combo: string;
  hand: string;
  inputWeight: number;
  ownReachWeight: number;
  conditionalProbability: number | null;
  availability: string;
  allocation: number[] | null;
  equity: number | null;
  evBb: number | null;
  actionEvBb: number[] | null;
};
type NodeView = {
  path: number[] | TurnPath;
  kind?: "decision" | "chance" | "terminal";
  chanceCards?: { card: string; probability: number | null }[];
  terminal: boolean;
  actor: 0 | 1 | null;
  actions: string[];
  board: string[];
  potBb: number;
  investedBb: number[];
  returnedBb: number[];
};
type Query = {
  solution: Ref;
  player: 0 | 1;
  node: NodeView;
  aggregate?: Aggregate;
  items: Row[];
  total: number;
  nextOffset: number | null;
};
type Aggregate = {
  frequencies: { action: string; frequency: number | null }[];
  classes: { hand: string; probability: number | null }[];
  denominator: number;
};
const initial = {
  name: "HU 河牌研究",
  board: "2c 3d 7h 9s Jc",
  pot: "10",
  stack: "10",
  betPercent: "100",
  model: "explicit",
  streetMenus: {
    flop: [
      { bet: "50%", raise: "" },
      { bet: "50%", raise: "" },
    ],
    turn: [
      { bet: "50%", raise: "" },
      { bet: "50%", raise: "" },
    ],
    river: [
      { bet: "50%", raise: "" },
      { bet: "50%", raise: "" },
    ],
  },
  flopOop: "1",
  flopIp: "1",
  turnOop: "5",
  turnIp: "5",
  riverOop: "5",
  riverIp: "5",
  treeText: "下注 50%\n下注 100%\n过牌 > 下注 50%",
  oop: "AcAd:100\n5c4c:100",
  ip: "KhKd:100\n8c8d:100",
};
const statuses: Record<RealJob["status"], string> = {
  queued: "排队中",
  running: "真实计算中",
  postprocessing: "校验并保存",
  cancel_requested: "等待取消确认",
  cancelled: "已取消",
  completed: "执行完成",
  failed: "失败",
  interrupted: "已中断",
};
const pct = (n: number | null) =>
  n === null ? "—" : `${(n * 100).toFixed(2)}%`;
const bb = (n: number | null) => (n === null ? "—" : `${n.toFixed(4)} bb`);
function formatTree(tree: CaseTree) {
  return tree.lines
    .map((line) =>
      line
        .map((a) =>
          a.kind === "check"
            ? "过牌"
            : a.kind === "fold"
              ? "弃牌"
              : a.kind === "call"
                ? "跟注"
                : `${a.kind === "bet" ? "下注至" : a.kind === "raise" ? "加注至" : "全下至"} ${"amount" in a ? a.amount / 100 : ""}`,
        )
        .join(" > "),
    )
    .join("\n");
}
function parseRange(text: string) {
  const entries = text
      .trim()
      .split(/[\s,;]+/)
      .filter(Boolean),
    result: Record<string, number> = {};
  for (const entry of entries) {
    if (entry.split(":").length > 2) throw Error(`范围格式不正确：${entry}`);
    const [combo, value = "100"] = entry.split(":");
    const number = Number(value);
    if (
      !/^(?:[2-9TJQKA][cdhs]){2}$/.test(combo) ||
      !Number.isFinite(number) ||
      number < 0 ||
      number > 100 ||
      Object.hasOwn(result, combo)
    )
      throw Error(`范围格式不正确：${entry}；请使用 AcAd:100`);
    result[combo] = number * 100;
  }
  return result;
}
async function invoke<T>(
  tool:
    | RealTool
    | "range_get"
    | "workspace_export"
    | "artifact_page"
    | "artifact_inspect",
  input: Record<string, unknown> = {},
  attempt = 0,
): Promise<T> {
  const connection = await connectAnalysis();
  const response = await fetch("/api/analysis/call", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Riverline-Session": connection.token,
    },
    body: JSON.stringify({
      tool,
      input: {
        workspaceId: connection.workspaceId,
        requestId: crypto.randomUUID(),
        expectedRevision: connection.revision,
        ...input,
      },
    }),
  });
  const reply = (await response.json()) as Reply;
  if (
    !reply.ok &&
    reply.code === "RESOURCE_LIMIT" &&
    [
      "real_solution_query",
      "real_turn_solution_query",
      "real_range_aggregate",
    ].includes(tool) &&
    attempt < 20
  ) {
    // A wide native read can outlive the previous path's UI. Give its bounded
    // slots time to drain without increasing process concurrency or resetting
    // the user's newly selected path.
    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(250, 50 * (attempt + 1))),
    );
    return invoke<T>(tool, input, attempt + 1);
  }
  if (
    !reply.ok &&
    reply.code === "REVISION_CONFLICT" &&
    reply.message === "工作区已变化，请保留输入并读取新版本" &&
    attempt < 3
  )
    return invoke<T>(tool, input, attempt + 1);
  if (!reply.ok) throw Error(`${reply.code} · ${reply.message}`);
  return reply.data as T;
}
async function readRange(reference: Ref) {
  let cursor: string | undefined;
  const parts: string[] = [];
  do {
    const page = await invoke<{
      items: { combo: string; weight: number }[];
      nextCursor?: string;
    }>("range_get", {
      rangeId: `${reference.id}@${reference.version}`,
      limit: 200,
      cursor,
    });
    for (const r of page.items)
      if (r.weight > 0) parts.push(`${r.combo}:${r.weight / 100}`);
    cursor = page.nextCursor;
  } while (cursor);
  return parts.join("\n");
}

export function RealAnalysisPage() {
  const route = useLocation();
  return <ResearchPage key={route.pathname + route.search} />;
}
function ResearchPage() {
  const routeSession = useRef(
    new URLSearchParams(location.search).get("session"),
  );
  const [research, setResearch] = useState<ResearchSession>();
  const [researchMode, setResearchMode] = useState<"original" | "hypothesis">(
    "original",
  );
  const [alternatives, setAlternatives] = useState<
    { id: string; name: string }[]
  >([]);
  const [researchConflict, setResearchConflict] = useState(false);
  const researchRef = useRef<ResearchSession | undefined>(undefined);
  const researchReady = useRef(!routeSession.current);
  const researchQueue = useRef(Promise.resolve());
  const blockedSave = useRef(false);
  const desiredSave = useRef("");
  const pendingSave = useRef<(() => Promise<void>) | undefined>(undefined);
  const pinnedCase = useRef<Ref | undefined>(undefined);
  const loadedDraft = useRef(initial);

  const [pendingBoard, setPendingBoard] = useState<string[]>(),
    [browseStatus, setBrowseStatus] = useState(""),
    [queryLoading, setQueryLoading] = useState(false),
    [matrixLoading, setMatrixLoading] = useState(false),
    [nodeError, setNodeError] = useState(""),
    [pathLabels, setPathLabels] = useState<string[]>([]),
    [inputsCollapsed, setInputsCollapsed] = useState(
      !!(
        new URLSearchParams(location.search).get("case") ||
        new URLSearchParams(location.search).get("session")
      ),
    );
  const openTicket = useRef(0),
    heroChosen = useRef(false),
    lastSaved = useRef("");
  const follow = useRef<
    { jobId: string; caseHash: string; opened?: boolean } | undefined
  >(
    new URLSearchParams(location.search).get("job")
      ? {
          jobId: new URLSearchParams(location.search).get("job")!,
          caseHash: "",
        }
      : undefined,
  );
  const [practiceSource, setPracticeSource] = useState<ResearchSource>();
  const [researchNote, setResearchNote] = useState("");
  const [sourceExpanded, setSourceExpanded] = useState(
    !(
      new URLSearchParams(location.search).get("case") ||
      new URLSearchParams(location.search).get("session")
    ),
  );
  const [accessError, setAccessError] = useState("");
  const sourceId = useRef(
    new URLSearchParams(location.search).get("source") ?? "",
  );
  const [workspace, setWorkspace] = useState<Workspace>(),
    [draft, setDraft] = useState(initial),
    [selected, setSelected] = useState<RealCase>(),
    [spec, setSpec] = useState<RealSpec>(),
    [solution, setSolution] = useState<RealSolution>(),
    [solutionSpec, setSolutionSpec] = useState<RealSpec>(),
    [resultQuery, setQuery] = useState<Query>(),
    [matrixRows, setMatrixRows] = useState<Row[]>([]),
    [matrixMetric, setMatrixMetric] = useState<
      "strategy" | "weight" | "equity" | "ev"
    >("strategy"),
    [aggregate, setAggregate] = useState<Aggregate>(),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [player, setPlayer] = useState<0 | 1>(0),
    [path, setPath] = useState<number[]>([]),
    [turnPath, setTurnPath] = useState<TurnPath>([]),
    [hand, setHand] = useState(""),
    [offset, setOffset] = useState(0),
    [showAll, setShowAll] = useState(false),
    [queryTick, setQueryTick] = useState(0),
    [hero, setHero] = useState("AdAc");
  const activePath = usesTurnPath(solution?.queryModel) ? turnPath : path;
  const query =
    resultQuery &&
    solution &&
    resultQuery.solution.contentHash === solution.ref.contentHash &&
    resultQuery.player === player &&
    JSON.stringify(resultQuery.node.path) === JSON.stringify(activePath)
      ? resultQuery
      : undefined;
  const selectedId = useRef(
      new URLSearchParams(location.search).get("case") ?? "",
    ),
    loaded = useRef(""),
    solutionId = useRef(""),
    loadedRanges = useRef<[string, string]>([initial.oop, initial.ip]),
    dirty = useRef(!!sourceId.current && !selectedId.current),
    restricted = useRef(false),
    loadingCase = useRef(""),
    loadTicket = useRef(0),
    alive = useRef(true);
  async function adopt(c: RealCase) {
    if (loadingCase.current === c.ref.contentHash) return;
    loadingCase.current = c.ref.contentHash;
    const ticket = ++loadTicket.current;
    try {
      const [oop, ip] = await Promise.all(c.ranges.map(readRange));
      if (
        !alive.current ||
        restricted.current ||
        dirty.current ||
        ticket !== loadTicket.current
      )
        return;
      setSelected(c);
      if (selectedId.current !== c.ref.id) {
        ++openTicket.current;
        solutionId.current = "";
        setSolution(undefined);
        setSolutionSpec(undefined);
        setQuery(undefined);
        setAggregate(undefined);
      }
      selectedId.current = c.ref.id;
      loaded.current = c.ref.contentHash;
      loadedRanges.current = [oop, ip];
      const inputs = {
        name: c.name,
        board: c.board.join(" "),
        pot: String(c.pot / 100),
        stack: String(c.stack / 100),
        betPercent: c.betPercent,
        model: c.turn
          ? c.turn.kind === "hu-compressed-postflop/9"
            ? "compressed"
            : c.turn.kind === "hu-general-postflop/8"
              ? "general"
              : c.turn.kind === "hu-wide-postflop/7"
                ? "postflop"
                : c.turn.kind === "hu-flop/6"
                  ? "flop-wide"
                  : c.turn.kind === "hu-flop/5"
                    ? "flop"
                    : "turn"
          : c.tree
            ? "explicit"
            : "simple",
        streetMenus: hasStreetMenus(c.turn)
          ? c.turn.streetMenus
          : initial.streetMenus,
        flopOop: String(
          (c.turn && "flopBets" in c.turn
            ? (c.turn.flopBets?.[0] ?? 100)
            : 100) / 100,
        ),
        flopIp: String(
          (c.turn && "flopBets" in c.turn
            ? (c.turn.flopBets?.[1] ?? 100)
            : 100) / 100,
        ),
        turnOop: String(
          (c.turn && "turnBets" in c.turn ? c.turn.turnBets[0] : 500) / 100,
        ),
        turnIp: String(
          (c.turn && "turnBets" in c.turn ? c.turn.turnBets[1] : 500) / 100,
        ),
        riverOop: String(
          (c.turn && "riverBets" in c.turn ? c.turn.riverBets[0] : 500) / 100,
        ),
        riverIp: String(
          (c.turn && "riverBets" in c.turn ? c.turn.riverBets[1] : 500) / 100,
        ),
        treeText:
          c.turn?.kind === "hu-wide-postflop/7"
            ? formatTree({ kind: "explicit-river/v2", lines: c.turn.treeLines })
            : c.tree
              ? formatTree(c.tree)
              : initial.treeText,
        oop,
        ip,
      };
      loadedDraft.current = inputs;
      setDraft(inputs);
      if (researchRef.current) pinnedCase.current = c.ref;
      if (!routeSession.current)
        history.replaceState(
          null,
          "",
          `/solver/real?case=${encodeURIComponent(c.ref.id)}${sourceId.current ? `&source=${encodeURIComponent(sourceId.current)}` : ""}${follow.current ? `&job=${encodeURIComponent(follow.current.jobId)}` : ""}`,
        );
    } catch (e) {
      if (alive.current) setMessage(String(e));
    } finally {
      if (ticket === loadTicket.current) loadingCase.current = "";
    }
  }
  async function sync() {
    if (!researchReady.current) return;
    const state = await invoke<Workspace>("real_workspace_get", {
      ...(selectedId.current
        ? {
            caseId: pinnedCase.current
              ? `${pinnedCase.current.id}@${pinnedCase.current.version}`
              : selectedId.current,
          }
        : {}),
      ...(solutionId.current ? { solutionId: solutionId.current } : {}),
    });
    if (!alive.current || !researchReady.current) return;
    restricted.current = state.restricted;
    setWorkspace(state);
    if (state.restricted) {
      solutionId.current = "";
      setSolution(undefined);
      setQuery(undefined);
      setAggregate(undefined);
      return;
    }
    if (selectedId.current && !state.selectedCase && routeSession.current) {
      setMessage(
        "原固定输入不在当前工作区，已保留原决策和目标；请恢复原备份。",
      );
      return;
    }
    if (selectedId.current && !state.selectedCase) {
      selectedId.current = "";
      loaded.current = "";
      ++loadTicket.current;
      loadingCase.current = "";
      setSelected(undefined);
      setSpec(undefined);
      solutionId.current = "";
      setSolution(undefined);
      setSolutionSpec(undefined);
      setQuery(undefined);
      setAggregate(undefined);
      history.replaceState(null, "", "/solver/real");
      setMessage("原局面已不在当前工作区索引中，草稿保留，可另存为新作品。");
    }
    if (solutionId.current && !state.selectedSolution) {
      solutionId.current = "";
      setSolution(undefined);
      setSolutionSpec(undefined);
      setQuery(undefined);
      setAggregate(undefined);
      setMessage("该固定解不在当前恢复的工作区中，已清除旧结果显示。");
    }
    const current = state.selectedCase;
    if (current && current.ref.contentHash !== loaded.current && !dirty.current)
      await adopt(current);
    if (
      !solutionId.current &&
      !follow.current &&
      !dirty.current &&
      current &&
      state.browse &&
      !routeSession.current &&
      loaded.current === current.ref.contentHash
    )
      await openSolution(state.browse.solution.id);
    const tracking = follow.current;
    if (tracking && !tracking.opened && !dirty.current) {
      const job = state.jobs.find((j) => j.ref.id === tracking.jobId),
        jobSpec = state.specs.find((sp) => sp.ref.id === job?.spec.id);
      if (
        job?.result &&
        jobSpec?.situation.id === selectedId.current &&
        (!tracking.caseHash ||
          tracking.caseHash === jobSpec.situation.contentHash) &&
        loaded.current === jobSpec.situation.contentHash
      ) {
        tracking.opened = true;
        await openSolution(job.result.id, jobSpec.situation.contentHash);
      }
    }
  }
  useEffect(() => {
    if (!sourceId.current || routeSession.current) return;
    let active = true;
    void gameCall<ResearchSource>("game_study_get", {
      studyId: sourceId.current,
    })
      .then((source) => {
        if (!active) return;
        setPracticeSource(source);
        setResearchNote(source.note ?? "");
        if (selectedId.current) return;
        if (source.caseRef) {
          selectedId.current = source.caseRef.id;
          dirty.current = false;
          void sync();
          return;
        }
        const root = source.root;
        const path: string[] = [],
          lines: string[] = [];
        let wagered = false;
        for (const action of root?.path ?? []) {
          path.push(
            action.kind === "raise"
              ? `${wagered ? "加注" : "下注"}至 ${action.amount! / 100}`
              : action.kind === "check"
                ? "过牌"
                : action.kind === "call"
                  ? "跟注"
                  : "弃牌",
          );
          if (action.kind === "raise") {
            lines.push(path.join(" > "));
            wagered = true;
          }
        }
        const bet = root
          ? Math.max(1, Math.min(root.stack, Math.round(root.pot / 2))) / 100
          : 1;
        const autoRanges =
          root && root.heroPlayer !== undefined
            ? referenceRanges(
                root.board,
                source.snapshot.heroCards,
                root.heroPlayer,
                "standard",
              )
            : undefined;
        setSelected(undefined);
        setSpec(undefined);
        setSolution(undefined);
        setQuery(undefined);
        setAggregate(undefined);
        setDraft({
          ...initial,
          name: `第 ${source.snapshot.number} 手 · 决策研究`,
          board: (root?.board ?? source.snapshot.board).join(" "),
          pot: String((root?.pot ?? source.snapshot.pot) / 100),
          stack: String(
            (root?.stack ??
              Math.min(
                ...source.snapshot.stacks.filter(
                  (_, i) => source.snapshot.active[i],
                ),
              )) / 100,
          ),
          model:
            root?.board.length === 3
              ? "flop-wide"
              : root?.board.length === 4
                ? "turn"
                : "explicit",
          flopOop: String(bet),
          flopIp: String(bet),
          turnOop: String(bet),
          turnIp: String(bet),
          riverOop: String(bet),
          riverIp: String(bet),
          treeText: lines.length
            ? lines.join("\n")
            : `下注至 ${bet}\n过牌 > 下注至 ${bet}`,
          oop: autoRanges ? rangeText(autoRanges[0]) : "",
          ip: autoRanges ? rangeText(autoRanges[1]) : "",
        });
      })
      .catch((e) => {
        if (active) setMessage(String(e));
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    alive.current = true;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        await sync();
      } catch (e) {
        if (alive.current) {
          setMessage(String(e));
          if (String(e).includes("INFORMATION_RESTRICTED")) {
            restricted.current = true;
            setAccessError(
              String(e).replace(/^Error: INFORMATION_RESTRICTED · /, ""),
            );
            setSolution(undefined);
            setQuery(undefined);
            setMatrixRows([]);
          }
        }
      } finally {
        inFlight = false;
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 1000);
    return () => {
      alive.current = false;
      clearInterval(timer);
    };
  }, []);
  async function readCase(reference: Ref) {
    return invoke<RealCase>("artifact_inspect", {
      artifactId: `${reference.id}@${reference.version}`,
    });
  }
  async function restoreOriginal() {
    await pendingSave.current?.();
    setBrowseStatus("正在保存研究位置与草稿…");
    desiredSave.current = "";
    const context = researchRef.current;
    if (!context) return;
    researchReady.current = false;
    dirty.current = false;
    follow.current = undefined;
    if (context.origin.caseRef)
      await adopt(await readCase(context.origin.caseRef));
    const original = context.origin.original;
    if (original) await openSolution(original.solution.id, undefined, original);
    else {
      setSolution(undefined);
      solutionId.current = "";
      setQuery(undefined);
    }
    setResearchMode("original");

    researchReady.current = true;
    setMessage(
      original
        ? "已回到原报告的原决策节点。保存的假设仍可继续。"
        : "原决定尚无可定位的固定解，保留原事实。",
    );
  }
  async function resumeHypothesis(target = researchRef.current) {
    await pendingSave.current?.();
    setBrowseStatus("正在保存研究位置与草稿…");
    desiredSave.current = "";
    if (!target?.hypothesis) return;
    researchReady.current = false;
    dirty.current = false;
    follow.current = undefined;
    const h = target.hypothesis;
    if (h.caseRef) await adopt(await readCase(h.caseRef));
    if (h.view) await openSolution(h.view.solution.id, undefined, h.view);
    else {
      setSolution(undefined);
      solutionId.current = "";
      setQuery(undefined);
    }
    const restored = {
      ...initial,
      ...h.draft,
      streetMenus: h.draft.streetMenus
        ? generalPostflopProfileSchema.shape.streetMenus.parse(
            JSON.parse(h.draft.streetMenus),
          )
        : initial.streetMenus,
    };
    setDraft(restored);
    dirty.current =
      !h.caseRef ||
      JSON.stringify(restored) !== JSON.stringify(loadedDraft.current);
    follow.current = h.jobId
      ? { jobId: h.jobId, caseHash: h.caseRef?.contentHash ?? "" }
      : undefined;
    if (researchRef.current) researchRef.current.hypothesis = h;
    setResearchMode("hypothesis");

    researchReady.current = true;
    setMessage("已继续保存的假设；原报告与原节点保持固定。");
  }
  useEffect(() => {
    if (!routeSession.current) return;
    let active = true;
    void (async () => {
      const fromId = routeSession.current!;
      const context = await invoke<ResearchSession>("real_research_fork", {
        sessionId: fromId,
      });
      if (!active) return;
      try {
        const saved = sessionStorage.getItem(returnKey(routeSession.current!));
        if (saved) sessionStorage.setItem(returnKey(context.id), saved);
      } catch {
        /* Fixed-origin fallback remains available. */
      }
      const url = new URL(location.href);
      url.searchParams.set("session", context.id);
      history.replaceState(history.state, "", url.pathname + url.search);
      routeSession.current = context.id;
      const pending = (() => {
        try {
          return sessionStorage.getItem(draftKey(fromId));
        } catch {
          return null;
        }
      })();
      researchRef.current = context;
      setResearch(context);
      if (pending) {
        const cached = JSON.parse(pending);
        const update = {
          mode: cached.mode,
          view: cached.view,
          hypothesis: cached.hypothesis,
        };
        const saved = await invoke<{ version: number }>("real_research_save", {
          sessionId: context.id,
          sessionVersion: context.version,
          ...update,
        });
        Object.assign(context, update, { version: saved.version });
        try {
          sessionStorage.removeItem(draftKey(fromId));
        } catch {
          /* The server copy is authoritative. */
        }
      }
      const source = await gameCall<ResearchSource>("game_study_get", {
        studyId: context.origin.sourceId,
      });
      if (!active) return;
      if (source.handHash !== context.origin.handHash)
        throw Error("原手事实与固定研究原点不一致，请恢复原备份");
      setPracticeSource({ ...source, caseRef: context.origin.caseRef });
      setResearchNote(source.note ?? "");
      sourceId.current = context.origin.sourceId;
      if (context.origin.caseRef) {
        dirty.current = false;
        await adopt(await readCase(context.origin.caseRef));
      }
      if (!active) return;
      if (context.mode === "hypothesis" && context.hypothesis)
        await resumeHypothesis(context);
      else if (context.view ?? context.origin.original) {
        const view = context.view ?? context.origin.original!;
        await openSolution(view.solution.id, undefined, view);
      } else {
        dirty.current = false;
        setDraft({
          ...initial,
          board: (source.root?.board ?? source.snapshot.board).join(" "),
          pot: String((source.root?.pot ?? source.snapshot.pot) / 100),
          stack: String(
            (source.root?.stack ??
              Math.min(
                ...source.snapshot.stacks.filter(
                  (_, i) => source.snapshot.active[i],
                ),
              )) / 100,
          ),
          model:
            (source.root?.board.length ?? source.snapshot.board.length) === 3
              ? "flop-wide"
              : (source.root?.board.length ?? source.snapshot.board.length) ===
                  4
                ? "turn"
                : "explicit",
          oop: "",
          ip: "",
        });
      }
      if (!active) return;
      setResearchMode(context.mode);
      setResearch(context);
      researchReady.current = true;
      setAlternatives(
        await invoke<{ id: string; name: string }[]>("real_research_list", {
          sessionId: context.id,
        }),
      );
    })().catch((e) => {
      if (active) {
        setMessage(String(e));
        setAccessError(
          String(e).includes("INFORMATION_RESTRICTED") ? String(e) : "",
        );
      }
    });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (
      !research ||
      !researchReady.current ||
      blockedSave.current ||
      restricted.current
    )
      return;
    const current = researchRef.current!;
    const view: ResearchView | undefined = solution
      ? {
          solution: solution.ref,
          path,
          turnPath,
          labels: pathLabels,
          player,
          hand,
          hero,
          metric: matrixMetric,
          showAll,
          offset,
        }
      : undefined;
    const fixedView =
      !dirty.current &&
      selected &&
      solutionSpec?.situation.contentHash === selected.ref.contentHash
        ? view
        : undefined;
    const hypothesis: ResearchHypothesis | undefined =
      researchMode === "hypothesis"
        ? {
            draft: { ...draft, streetMenus: JSON.stringify(draft.streetMenus) },
            caseRef: !dirty.current ? selected?.ref : undefined,
            view: fixedView,
            jobId: !dirty.current ? follow.current?.jobId : undefined,
          }
        : current.hypothesis;
    // Retain a computed hypothesis while a new edit is still a draft. Its old result is not rebound to the edited inputs.
    const snapshot = {
      mode: researchMode,
      view: researchMode === "original" ? view : fixedView,
      hypothesis,
    };
    if (researchMode === "hypothesis") current.hypothesis = hypothesis;
    const key = JSON.stringify(snapshot);
    desiredSave.current = key;
    try {
      if (key !== lastSaved.current)
        sessionStorage.setItem(draftKey(current.id), key);
    } catch {
      /* Server save status remains explicit. */
    }
    if (key === lastSaved.current) {
      pendingSave.current = () => researchQueue.current;
      return;
    }
    setBrowseStatus("正在保存研究位置与草稿…");
    const enqueue = () => {
      const id = current.id;
      researchQueue.current = researchQueue.current.then(async () => {
        if (blockedSave.current || researchRef.current?.id !== id) return;
        try {
          const result = await invoke<{ id: string; version: number }>(
            "real_research_save",
            {
              sessionId: id,
              sessionVersion: researchRef.current.version,
              ...snapshot,
            },
          );
          if (researchRef.current?.id === id) {
            researchRef.current = {
              ...researchRef.current,
              ...snapshot,
              version: result.version,
            };
            lastSaved.current = key;
            try {
              if (sessionStorage.getItem(draftKey(id)) === key)
                sessionStorage.removeItem(draftKey(id));
            } catch {
              /* Server save has completed. */
            }
            if (alive.current)
              setBrowseStatus(
                desiredSave.current === key
                  ? "研究位置与草稿已保存"
                  : "正在保存研究位置与草稿…",
              );
          }
        } catch (e) {
          if (String(e).includes("RESEARCH_CONFLICT")) {
            blockedSave.current = true;
            if (alive.current) setResearchConflict(true);
          }
          if (alive.current) {
            setBrowseStatus("研究尚未保存");
            setMessage(String(e));
          }
        }
      });
      return researchQueue.current;
    };
    pendingSave.current = enqueue;
    const timer = setTimeout(() => void enqueue(), 350);
    return () => clearTimeout(timer);
  }, [
    research?.id,
    researchMode,
    JSON.stringify(draft),
    selected?.ref.contentHash,
    solution?.ref.contentHash,
    JSON.stringify(path),
    JSON.stringify(turnPath),
    JSON.stringify(pathLabels),
    player,
    hand,
    hero,
    matrixMetric,
    showAll,
    offset,
    solutionSpec?.ref.contentHash,
    workspace?.revision,
  ]);
  useEffect(() => {
    const flush = () => {
      void pendingSave.current?.();
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);
  const run = async (task: () => Promise<unknown>) => {
    setBusy(true);
    setMessage("正在处理，请稍候…");
    try {
      await task();
      await sync();
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  };
  async function saveCase() {
    if (researchRef.current) {
      setResearchMode("hypothesis");
    }
    const pot = centibb(draft.pot),
      stack = centibb(draft.stack);
    const payload = {
      name: draft.name,
      board: draft.board.trim().split(/\s+/),
      pot,
      stack,
      betPercent: draft.betPercent,
      ...(["general", "compressed"].includes(draft.model)
        ? {
            turn: (draft.model === "compressed"
              ? compressedPostflopProfileSchema
              : generalPostflopProfileSchema
            ).parse({
              kind:
                draft.model === "compressed"
                  ? "hu-compressed-postflop/9"
                  : "hu-general-postflop/8",
              streetMenus: draft.streetMenus,
            }),
          }
        : draft.model === "postflop"
          ? {
              turn: {
                kind: "hu-wide-postflop/7",
                treeLines: parseRiverTree(draft.treeText, pot, stack).lines,
                turnBets:
                  draft.board.trim().split(/\s+/).length === 3
                    ? [centibb(draft.turnOop), centibb(draft.turnIp)]
                    : [0, 0],
                riverBets: [centibb(draft.riverOop), centibb(draft.riverIp)],
              },
            }
          : [
                "turn",
                "flop",
                "flop-wide",
                "postflop",
                "general",
                "compressed",
              ].includes(draft.model)
            ? {
                turn: {
                  kind:
                    draft.model === "flop-wide"
                      ? "hu-flop/6"
                      : draft.model === "flop"
                        ? "hu-flop/5"
                        : "hu-turn/4",
                  ...(["flop", "flop-wide"].includes(draft.model)
                    ? {
                        flopBets: [
                          centibb(draft.flopOop),
                          centibb(draft.flopIp),
                        ],
                      }
                    : {}),
                  turnBets: [centibb(draft.turnOop), centibb(draft.turnIp)],
                  riverBets: [centibb(draft.riverOop), centibb(draft.riverIp)],
                },
              }
            : selected && !routeSession.current
              ? { turn: null }
              : {}),
      ...(draft.model === "explicit"
        ? {
            tree: parseRiverTree(
              draft.treeText,
              centibb(draft.pot),
              centibb(draft.stack),
            ),
          }
        : selected && !routeSession.current
          ? { tree: null }
          : {}),
      ...(!selected ||
      routeSession.current ||
      draft.oop !== loadedRanges.current[0] ||
      draft.ip !== loadedRanges.current[1]
        ? { ranges: [parseRange(draft.oop), parseRange(draft.ip)] }
        : {}),
    };
    const c =
      selected && !routeSession.current
        ? await invoke<RealCase>("real_case_revise", {
            ...payload,
            caseId: `${selected.ref.id}@${selected.ref.version}`,
          })
        : await invoke<RealCase>("real_case_create", payload);
    dirty.current = false;
    await adopt(c);
    if (
      !routeSession.current &&
      practiceSource?.eligible &&
      practiceSource.root?.board.join() === c.board.join()
    ) {
      setPracticeSource(
        await gameCall<ResearchSource>("game_study_link", {
          studyId: practiceSource.id,
          caseId: c.ref.id,
        }),
      );
    }
    setSpec(undefined);
    setMessage("局面与范围版本已保存。旧规格和旧解保持固定。");
    return c;
  }
  async function freeze(current = selected) {
    if (!current) throw Error("请先保存局面和范围");
    if (dirty.current)
      throw Error("请先保存草稿，避免把未保存输入当成求解规格");
    const fixed = await invoke<RealSpec>("real_spec_create", {
      caseId: `${current.ref.id}@${current.ref.version}`,
      ...(hasStreetMenus(current.turn) ||
      current.turn?.kind === "hu-flop/6" ||
      current.turn?.kind === "hu-wide-postflop/7"
        ? { maxSeconds: 600 }
        : {}),
    });
    setSpec(fixed);
    const check = await invoke<{ supported: boolean; reason?: string }>(
      "real_preflight",
      { specId: fixed.ref.id },
    );
    setMessage(
      check.supported
        ? "原生引擎预检通过，可以发起真实分析。"
        : `未支持：${check.reason}`,
    );
    if (!check.supported) throw Error(`未支持：${check.reason}`);
    return fixed;
  }
  async function start(current = spec) {
    if (!current) throw Error("请先固定规格并预检");
    const j = await invoke<RealJob>("real_analysis_start", {
      specId: current.ref.id,
    });
    setMessage(`真实作业已保存：${statuses[j.status]}。刷新页面不会取消计算。`);
    return j;
  }
  async function analyze() {
    const current =
      !selected ||
      dirty.current ||
      (routeSession.current && researchMode === "original")
        ? await saveCase()
        : selected;
    const fixed = await freeze(current),
      job = await start(fixed);
    follow.current = { jobId: job.ref.id, caseHash: current.ref.contentHash };
    const url = new URL(location.href);
    url.searchParams.set("job", job.ref.id);
    history.replaceState(null, "", url.pathname + url.search);
  }
  async function openSolution(
    id: string,
    autoCaseHash?: string,
    explicitView?: ResearchView,
  ) {
    if (routeSession.current) {
      setBrowseStatus("正在保存研究位置与草稿…");
      desiredSave.current = "";
    }
    const ticket = ++openTicket.current;
    const result = await invoke<RealSolution>("real_solution_load", {
      solutionId: id,
    });
    const source = await invoke<RealSpec>("artifact_inspect", {
      artifactId: `${result.spec.id}@${result.spec.version}`,
    });
    const saved =
      explicitView ??
      (routeSession.current
        ? null
        : await invoke<ResearchView | null>("real_browse_get", {
            solutionId: id,
          }));
    if (!alive.current || restricted.current || ticket !== openTicket.current)
      return;
    if (autoCaseHash && (dirty.current || loaded.current !== autoCaseHash))
      return;
    setSolution(result);
    solutionId.current = result.ref.id;
    setSolutionSpec(source);
    heroChosen.current = !!saved;
    lastSaved.current = saved ? JSON.stringify(saved) : "";
    setQuery(undefined);
    setPath(saved?.path ?? []);
    setTurnPath(saved?.turnPath ?? []);
    setPathLabels(saved?.labels ?? []);
    setHand(saved?.hand ?? "");
    setOffset(saved?.offset ?? 0);
    setPlayer(saved?.player ?? 0);
    setMatrixMetric(saved?.metric ?? "strategy");
    setShowAll(saved?.showAll ?? false);
    if (saved) setHero(saved.hero);
    setMessage(
      result.quality === "target-met"
        ? saved
          ? "已恢复上次研究位置，固定真实解质量达标。"
          : "已读取固定真实解，质量目标达标。"
        : "执行已结束，但预算内未达到所请求的质量目标。请结合指标使用。",
    );
  }
  useEffect(() => {
    let active = true;
    setNodeError("");
    if (!solution || restricted.current) return;
    setQuery(undefined);
    setAggregate(undefined);
    setMatrixRows([]);
    setMatrixLoading(true);
    setHeroRow(undefined);
    setQueryLoading(true);
    const turn = usesTurnPath(solution.queryModel),
      tool = turn ? "real_turn_solution_query" : "real_solution_query",
      nodePath = turn ? turnPath : path;
    const read = async () => {
      const [q, m] = await Promise.all([
        invoke<Query>(tool, {
          solutionId: solution.ref.id,
          path: nodePath,
          player,
          offset,
          limit: 30,
          inRangeOnly: !showAll,
          hand: hand || undefined,
        }),
        invoke<Query>(tool, {
          solutionId: solution.ref.id,
          path: nodePath,
          player,
          limit: turn ? 100 : 200,
          inRangeOnly: true,
        }),
      ]);
      // A wide solution's first page already contains the global aggregate.
      // Show its decision and Hero query before fetching the remaining matrix.
      if (
        usesNativeFile(solution.queryModel) &&
        active &&
        !restricted.current
      ) {
        setQuery(q);
        setQueryLoading(false);
        setAggregate(q.aggregate!);
        if (!heroChosen.current) {
          heroChosen.current = true;
          setHero(
            (old) =>
              m.items.find((r) => r.availability === "available")?.combo ?? old,
          );
        }
      }
      while (
        active &&
        !restricted.current &&
        m.nextOffset !== null &&
        m.nextOffset !== undefined
      ) {
        const next = await invoke<Query>(tool, {
          solutionId: solution.ref.id,
          path: nodePath,
          player,
          offset: m.nextOffset,
          limit: turn ? 100 : 200,
          inRangeOnly: true,
        });
        m.items.push(...next.items);
        m.nextOffset = next.nextOffset;
      }
      const a = turn
        ? q.aggregate!
        : await invoke<Aggregate>("real_range_aggregate", {
            solutionId: solution.ref.id,
            path,
            player,
          });
      return { q, m, a };
    };
    void read()
      .then(({ q, m, a }) => {
        if (active && !restricted.current) {
          setQuery(q);
          setQueryLoading(false);
          setAggregate(a);
          setMatrixRows(m.items);
          setMatrixLoading(false);
          if (!heroChosen.current) {
            heroChosen.current = true;
            setHero(
              (old) =>
                m.items.find((r) => r.availability === "available")?.combo ??
                old,
            );
          }
        }
      })
      .catch((e) => {
        if (active) {
          setQueryLoading(false);
          setMatrixLoading(false);
          setNodeError(
            String(e).includes("RESOURCE_LIMIT")
              ? "查询暂时繁忙，已保留当前路径，可重新读取。"
              : nodePath.length
                ? `目标路径暂不可读取，已保留原目标；可重新读取或明确回到求解起点。${String(e)}`
                : String(e),
          );
        }
      });
    return () => {
      active = false;
    };
  }, [
    solution?.ref.contentHash,
    JSON.stringify(path),
    JSON.stringify(turnPath),
    player,
    offset,
    hand,
    showAll,
    queryTick,
  ]);
  useEffect(() => {
    if (
      !!routeSession.current ||
      !solution ||
      !query ||
      restricted.current ||
      query.solution.contentHash !== solution.ref.contentHash
    )
      return;
    const turn = usesTurnPath(solution.queryModel);
    if (
      JSON.stringify(query.node.path) !== JSON.stringify(turn ? turnPath : path)
    )
      return;
    const view: ResearchView = {
      solution: solution.ref,
      path: turn ? [] : path,
      turnPath: turn ? turnPath : [],
      labels: pathLabels,
      player,
      hand,
      hero,
      metric: matrixMetric,
      showAll,
      offset,
    };
    const key = JSON.stringify(view);
    if (key === lastSaved.current) {
      setBrowseStatus("研究位置已保存");
      return;
    }
    setBrowseStatus("正在保存研究位置…");
    let active = true;
    const timer = setTimeout(() => {
      void invoke("real_browse_save", { view })
        .then(() => {
          if (active) {
            lastSaved.current = key;
            setBrowseStatus("研究位置已保存");
          }
        })
        .catch((e) => {
          if (active) {
            setBrowseStatus("研究位置尚未保存");
            setMessage(`浏览位置尚未保存：${String(e)}`);
          }
        });
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    solution?.ref.contentHash,
    query,
    JSON.stringify(path),
    JSON.stringify(turnPath),
    player,
    hand,
    hero,
    matrixMetric,
    showAll,
    offset,
    JSON.stringify(pathLabels),
  ]);
  const [heroRow, setHeroRow] = useState<Row>();
  useEffect(() => {
    let active = true;
    if (!solution || restricted.current) {
      setHeroRow(undefined);
      return;
    }
    const currentPath = usesTurnPath(solution.queryModel) ? turnPath : path;
    if (
      !query ||
      query.solution.contentHash !== solution.ref.contentHash ||
      query.player !== player ||
      JSON.stringify(query.node.path) !== JSON.stringify(currentPath)
    )
      return;
    setHeroRow(undefined);
    void invoke<Query>(
      usesTurnPath(solution.queryModel)
        ? "real_turn_solution_query"
        : "real_solution_query",
      {
        solutionId: solution.ref.id,
        path: usesTurnPath(solution.queryModel) ? turnPath : path,
        inRangeOnly: false,
        player,
        combos: [hero],
      },
    )
      .then((q) => {
        if (active && !restricted.current) setHeroRow(q.items[0]);
      })
      .catch(() => {
        if (active) setHeroRow(undefined);
      });
    return () => {
      active = false;
    };
  }, [
    solution?.ref.contentHash,
    JSON.stringify(path),
    JSON.stringify(turnPath),
    player,
    hero,
    queryTick,
    query,
  ]);
  async function backup() {
    const item = await invoke<{ ref: Ref; pages: number }>("workspace_export");
    const chunks: Uint8Array[] = [];
    for (let page = 0; page < item.pages; page++) {
      const part = await invoke<{ data: string }>("artifact_page", {
        artifactId: item.ref.id,
        page,
      });
      chunks.push(Uint8Array.from(atob(part.data), (c) => c.charCodeAt(0)));
    }
    const url = URL.createObjectURL(
      new Blob(chunks as BlobPart[], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "riverline-analysis-backup.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage("已导出同一工作区备份，包含固定真实输入、原生解和节点制品。");
  }
  const update = <K extends keyof typeof initial>(
    key: K,
    value: (typeof initial)[K],
  ) => {
    if (researchRef.current) {
      setResearchMode("hypothesis");
    }
    dirty.current = true;
    follow.current = undefined;
    const url = new URL(location.href);
    url.searchParams.delete("job");
    history.replaceState(null, "", url.pathname + url.search);
    setDraft((old) => ({ ...old, [key]: value }));
  };
  function rangeText(weights: Record<string, number>) {
    return Object.entries(weights)
      .filter(([, w]) => w > 0)
      .map(([c, w]) => `${c}:${w / 100}`)
      .join("\n");
  }
  function changeBoard(board: string[]) {
    const conflict = (["oop", "ip"] as const).some((key) => {
      try {
        return Object.keys(parseRange(draft[key])).some(
          (c) => board.includes(c.slice(0, 2)) || board.includes(c.slice(2)),
        );
      } catch {
        return false;
      }
    });
    if (conflict) setPendingBoard(board);
    else update("board", board.join(" "));
  }
  function loadExample(index: number) {
    if (routeSession.current) {
      window.location.assign("/solver/real");
      return;
    }
    const { id: _, ...example } = researchExamples[index];
    follow.current = undefined;
    sourceId.current = "";
    selectedId.current = "";
    loaded.current = "";
    dirty.current = true;
    ++loadTicket.current;
    setDraft({ ...initial, ...example });
    setPracticeSource(undefined);
    setResearchNote("");
    setSelected(undefined);
    setSpec(undefined);
    setSolution(undefined);
    setQuery(undefined);
    setPendingBoard(undefined);
    setPath([]);
    setTurnPath([]);
    setPathLabels([]);
    history.replaceState(null, "", "/solver/real");
    setMessage("研究输入已加载。点击开始分析，由本机引擎计算结果。");
  }
  const origin = research?.origin;
  const targetBoard =
    researchMode === "hypothesis" && dirty.current
      ? draft.board
      : [
          ...(selected?.board ?? origin?.facts.rootBoard ?? []),
          ...turnPath
            .filter((step) => step.kind === "deal")
            .map((step) => (step.kind === "deal" ? step.card : "")),
        ].join(" ");
  const currentPath = usesTurnPath(solution?.queryModel) ? turnPath : path;
  // Multi-street profiles have no reraises. Matched earlier-street investments
  // are sunk in potBb; their action amounts start again at zero each street.
  const multiStreet = usesTurnPath(solution?.queryModel);
  const sunkBb =
    multiStreet &&
    ![
      "native-postflop-paged/7",
      "native-general-postflop-paged/8",
      "native-compressed-postflop-paged/9",
    ].includes(solution?.queryModel ?? "") &&
    query
      ? Math.min(...query.node.investedBb)
      : 0;
  const displayBlind = practiceSource?.snapshot.sng?.bigBlind ?? 100;
  const evScale = 100 / displayBlind;
  const originActor =
    !practiceSource?.snapshot.session ||
    origin?.facts.hero === practiceSource.snapshot.session.heroSeat
      ? "Hero"
      : "Bot";
  const sizeContext = query
    ? {
        ...query.node,
        bigBlind: displayBlind,
        potBb: query.node.potBb * evScale,
        investedBb: query.node.investedBb.map((v) => (v - sunkBb) * evScale),
      }
    : undefined;
  const nodeLabel = (action: string) => label(action, sizeContext);

  const originalPath = origin?.original
    ? origin.original.turnPath.length
      ? origin.original.turnPath
      : origin.original.path
    : [];
  const commonDepth = (() => {
    let i = 0;
    while (
      i < currentPath.length &&
      i < originalPath.length &&
      JSON.stringify(currentPath[i]) === JSON.stringify(originalPath[i])
    )
      i++;
    return i;
  })();
  const atOriginal =
    !!origin?.original &&
    researchMode === "original" &&
    solution?.ref.contentHash === origin.original.solution.contentHash &&
    commonDepth === currentPath.length &&
    currentPath.length === originalPath.length;
  function readablePath(
    labels: string[],
    steps: TurnPath | number[],
    rootBoard: string[],
  ) {
    let street = rootBoard.length - 2,
      actor = 0;
    return labels.map((text, i) => {
      const step = steps[i];
      if (typeof step === "object" && step.kind === "deal") {
        street++;
        actor = 0;
        return `${streetNames[street]} ${step.card}`;
      }
      const prefix = `${streetNames[street] ?? "当前街"} · ${actor === 0 ? "OOP" : "IP"}`;
      actor = 1 - actor;
      return `${prefix} ${text}`;
    });
  }
  function returnToReview() {
    if (!origin) return "";
    let query = new URLSearchParams();
    try {
      const saved = JSON.parse(
        sessionStorage.getItem(returnKey(researchRef.current!.id)) ?? "{}",
      );
      if (typeof saved.url === "string" && saved.url.startsWith("/hands?"))
        query = new URLSearchParams(saved.url.split("?")[1]);
    } catch {
      /* Fall back to the immutable origin. */
    }
    query.set("hand", origin.handId);
    query.set("decision", String(origin.decision));
    if (origin.reportId) query.set("report", origin.reportId);
    else query.delete("report");
    query.set("resume", researchRef.current!.id);
    return `/hands?${query}`;
  }
  async function copyLocalBranch() {
    if (!researchRef.current) return;
    const oldId = researchRef.current.id;
    const copy = await invoke<ResearchSession>("real_research_fork", {
      sessionId: oldId,
    });
    copy.hypothesis = researchRef.current.hypothesis;
    researchRef.current = copy;
    routeSession.current = copy.id;
    try {
      const saved = sessionStorage.getItem(returnKey(oldId));
      if (saved) sessionStorage.setItem(returnKey(copy.id), saved);
      const pending = sessionStorage.getItem(draftKey(oldId));
      if (pending) {
        sessionStorage.setItem(draftKey(copy.id), pending);
        sessionStorage.removeItem(draftKey(oldId));
      }
    } catch {
      /* Fixed origin remains available. */
    }
    const url = new URL(location.href);
    url.searchParams.set("session", copy.id);
    history.replaceState(history.state, "", url.pathname + url.search);
    lastSaved.current = "";
    blockedSave.current = false;
    setResearchConflict(false);
    setResearch(copy);
  }
  const conflict =
    workspace?.selectedCase &&
    selected &&
    workspace.selectedCase.ref.contentHash !== selected.ref.contentHash;
  const showingDraft =
    !!research &&
    researchMode === "hypothesis" &&
    (dirty.current ||
      !selected ||
      !solution ||
      selected.ref.contentHash !== solutionSpec?.situation.contentHash);
  const currentJobs =
    workspace?.jobs.filter(
      (j) =>
        (!selected && !practiceSource) ||
        workspace.specs.find((sp) => sp.ref.id === j.spec.id)?.situation.id ===
          selected?.ref.id,
    ) ?? [];
  if (workspace?.restricted || accessError)
    return (
      <main className={s.protected}>
        <ProductNav />
        <h1>独立作答进行中</h1>
        <p>{accessError || "请先完成作答，或登记使用参考后再进入研究。"}</p>
        <a href={accessError ? "/play" : "/solver"}>返回作答</a>
      </main>
    );
  return (
    <main className={s.page}>
      <ProductNav />
      <header className={s.header}>
        <div>
          <h1>
            {practiceSource && !practiceSource.eligible
              ? `${["翻前", "翻牌", "转牌", "河牌"][practiceSource.snapshot.street]}决策研究`
              : ["general", "compressed"].includes(draft.model)
                ? "多街范围研究"
                : ["flop", "flop-wide"].includes(draft.model)
                  ? "翻牌研究"
                  : draft.model === "turn"
                    ? "转牌研究"
                    : "河牌研究"}
          </h1>
          <p>
            {practiceSource && !practiceSource.eligible
              ? "保留原问题与行动前事实 · 当前尚无合格求解模型"
              : `两人 · 给定范围 · ${["flop", "flop-wide"].includes(draft.model) ? "翻牌到河牌 · 有限行动树" : draft.model === "turn" ? "转牌到河牌" : "自定义行动树"}`}
          </p>
        </div>
        <nav>
          {practiceSource && !research && (
            <a
              href={`/hands?hand=${practiceSource.handId}&decision=${practiceSource.sequence}`}
            >
              返回原手牌
            </a>
          )}
          <button onClick={() => void run(backup)} disabled={busy}>
            导出研究
          </button>
        </nav>
      </header>
      {origin && (
        <section className={s.researchContext} aria-label="原决策与当前研究">
          <div className={s.actions}>
            <strong>
              第 {origin.facts.number} 手 · {streetNames[origin.facts.street]} ·
              {originActor} {origin.facts.heroPosition} · 第{" "}
              {origin.facts.heroDecisionOrdinal} 次决定
            </strong>
            <a
              href={returnToReview()}
              onClick={(event) => {
                if (
                  event.ctrlKey ||
                  event.metaKey ||
                  event.shiftKey ||
                  event.altKey
                )
                  return;
                event.preventDefault();
                void run(async () => {
                  await pendingSave.current?.();
                  await researchQueue.current;
                  if (blockedSave.current)
                    throw Error("请先处理研究分支冲突，避免丢失本地内容");
                  window.location.assign(returnToReview());
                });
              }}
            >
              返回复盘
            </a>
          </div>
          <div className={s.spotSummary} aria-label="研究局面摘要">
            <Board cards={query?.node.board ?? origin.facts.board} small />
            <strong>
              底池{" "}
              {(
                (query?.node.potBb ?? origin.facts.pot / 100) * evScale
              ).toFixed(2)}{" "}
              bb
            </strong>
            <span>
              {researchMode === "hypothesis"
                ? "假设研究"
                : atOriginal
                  ? "原决策节点"
                  : "探索其他线路"}
            </span>
            <span>
              关注手牌{" "}
              <ComboCards combo={hero || origin.facts.heroCards.join("")} />
            </span>
          </div>
          <details>
            <summary>当前位置与保存状态</summary>
            <p aria-label="当前研究位置">
              {origin.reportId
                ? "报告版本已固定"
                : "旧报告未记录版本；本次原决策与解已固定"}
              {origin.reportUpdated
                ? `（${new Date(origin.reportUpdated).toLocaleString("zh-CN", { hour12: false })}）`
                : ""}{" "}
              · 原报告求解起点：
              {streetNames[origin.facts.rootBoard.length - 2] ?? "未覆盖"} ·
              当前：
              {researchMode === "hypothesis"
                ? "假设研究"
                : atOriginal
                  ? "原决策节点"
                  : commonDepth === currentPath.length &&
                      currentPath.length < originalPath.length
                    ? "回看原线路"
                    : `正在探索另一条线路（共同前缀 ${commonDepth} 步）`}
              {query
                ? ` · ${streetNames[query.node.board.length - 2]} · ${query.node.actor === null ? "发牌/终局" : query.node.actor === 0 ? "OOP 行动" : "IP 行动"}`
                : nodeError
                  ? " · 读取失败，目标已保留"
                  : solution
                    ? " · 正在读取目标"
                    : researchMode === "hypothesis"
                      ? " · 假设尚无固定解"
                      : origin.original
                        ? " · 正在打开原固定解"
                        : " · 原决定未覆盖"}
            </p>
            <p>
              当前目标：{targetBoard || "尚未计算"} ·{" "}
              {pathLabels.at(-1) ?? "求解起点"}
            </p>
          </details>
          <div className={s.actions}>
            <button
              disabled={busy || !researchReady.current}
              onClick={() => void run(restoreOriginal)}
            >
              回到原决策节点
            </button>
            <button
              disabled={busy || !solution}
              onClick={() => {
                setPath([]);
                setTurnPath([]);
                setPathLabels([]);
                setOffset(0);
              }}
            >
              回到求解起点
            </button>
            {(researchRef.current?.hypothesis || alternatives.length > 0) && (
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const target = researchRef.current?.hypothesis
                      ? researchRef.current
                      : await invoke<ResearchSession>("real_research_get", {
                          sessionId: alternatives[0].id,
                        });
                    await resumeHypothesis(target);
                  })
                }
              >
                继续已保存假设
              </button>
            )}
          </div>
          {alternatives.length > 0 && (
            <details>
              <summary>选择其他已保存假设</summary>
              {alternatives.map((item, index) => (
                <button
                  key={item.id}
                  disabled={busy}
                  onClick={() =>
                    void run(async () =>
                      resumeHypothesis(
                        await invoke<ResearchSession>("real_research_get", {
                          sessionId: item.id,
                        }),
                      ),
                    )
                  }
                >
                  {item.name} · 分支 {index + 1}
                </button>
              ))}
            </details>
          )}
          {!origin.original && (
            <p>原决定尚无可定位的固定解；假设研究不会成为原手评分。</p>
          )}
          <details>
            <summary>原报告、原线路与固定引用</summary>
            <p>
              报告 {origin.reportId ?? "旧入口未固定报告版本"} · 来源{" "}
              {origin.referenceHash ?? "未指定"}
            </p>
            <p>
              {origin.original
                ? readablePath(
                    origin.original.labels,
                    originalPath,
                    origin.facts.rootBoard,
                  ).join(" → ") || "原决策位于求解起点"
                : "原决策尚未覆盖"}
            </p>
            <p>
              固定案例{" "}
              {origin.caseRef
                ? `${origin.caseRef.id}@${origin.caseRef.version}`
                : "无"}{" "}
              · 固定解 {origin.original?.solution.id ?? "无"}
            </p>
          </details>
          {researchConflict && (
            <div role="alert">
              <p>研究分支发生并发更新。本地内容已保留，请选择处理方式。</p>
              <button onClick={() => void run(copyLocalBranch)}>
                复制为新分支
              </button>
              <button
                onClick={() => {
                  try {
                    sessionStorage.removeItem(
                      draftKey(researchRef.current!.id),
                    );
                  } catch {
                    /* Explicit reload discards pending local edits. */
                  }
                  window.location.reload();
                }}
              >
                重新读取保存版本
              </button>
            </div>
          )}
        </section>
      )}
      {routeSession.current && !research && (
        <p role="status">{message || "正在恢复固定原决策与研究会话…"}</p>
      )}
      <section
        className={s.examples}
        aria-label="研究案例"
        hidden={!!practiceSource}
      >
        <strong>研究案例</strong>
        {researchExamples.map((example, i) => (
          <button
            key={example.id}
            disabled={busy}
            onClick={() => loadExample(i)}
          >
            {example.name}
          </button>
        ))}
        <span>加载输入后，点击“开始分析”计算。</span>
      </section>
      {practiceSource && !research && (
        <p className={s.warning}>
          旧入口未固定报告版本；返回原手后可从指定报告重新进入。
        </p>
      )}
      {practiceSource && (
        <details
          className={s.source}
          open={sourceExpanded}
          onToggle={(e) => setSourceExpanded(e.currentTarget.open)}
          aria-label="原手牌研究来源"
        >
          <summary>原决策与研究笔记</summary>
          <div>
            <strong>
              来自第 {practiceSource.snapshot.number} 手 · 全手第{" "}
              {practiceSource.sequence + 1} 步行动前
            </strong>
            <span>
              {practiceSource.eligible
                ? origin?.analysisTarget === "bot"
                  ? origin.original
                    ? "已带入原报告的固定Bot条件范围与结果；改变输入将形成独立假设。"
                    : "原报告采用Bot动作条件范围，当前决定尚无固定结果；可返回复盘查看覆盖状态，或明确设置新假设。未用标准范围自动补齐。"
                  : `以${(origin?.facts.rootBoard.length ?? practiceSource.root?.board.length) === 3 ? "翻牌" : (origin?.facts.rootBoard.length ?? practiceSource.root?.board.length) === 4 ? "转牌" : "河牌"}开始时为根；${practiceSource.caseRef ? "已带入固定研究范围与结果。" : practiceSource.root?.heroPlayer !== undefined ? rangeNotice : "旧来源未记录玩家映射，双方范围需要你设定。"}`
                : "该节点暂不支持真实求解，可先保存研究问题。"}
            </span>
          </div>
          <details>
            <summary>原行动与分析边界</summary>
            <Board cards={practiceSource.snapshot.board} />
            <p>
              Hero{" "}
              <ComboCards combo={practiceSource.snapshot.heroCards.join("")} />{" "}
              · 当时底池{" "}
              {practiceSource.snapshot.pot /
                (practiceSource.snapshot.sng?.bigBlind ?? 100)}{" "}
              bb
            </p>
            <p>
              {practiceSource.snapshot.events
                .map(
                  (a) =>
                    `座位 ${a.actor + 1} ${a.kind}${a.amount ? ` ${a.amount / (practiceSource.snapshot.sng?.bigBlind ?? 100)} bb` : ""}`,
                )
                .join(" → ") || "翻前首个决策"}
            </p>
            <p>
              两人局部模型，无抽水；原背景 {practiceSource.snapshot.players}{" "}
              人。
              {origin?.referenceHash && origin.original
                ? "范围来自已接纳来源的原手条件化；翻后仍限声明行动树，不代表完整 GTO。"
                : "输入范围属于局部研究假设，忽略弃牌私牌相关性；结果不代表整手或六人均衡。"}
            </p>
          </details>
          {practiceSource.snapshot.sng && (
            <p>
              原手牌金额按当手大盲 {practiceSource.snapshot.sng.bigBlind}{" "}
              筹码换算；策略、EV和权益曲线均按当手大盲显示。高级输入保留原求解金额单位，不改变原解。
            </p>
          )}
          <label>
            研究问题
            <textarea
              aria-label="研究问题"
              value={researchNote}
              rows={2}
              onChange={(e) => setResearchNote(e.target.value)}
            />
          </label>
          <div className={s.actions}>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const saved = await gameCall<ResearchSource>(
                    "game_study_note",
                    { studyId: practiceSource.id, note: researchNote },
                  );
                  setPracticeSource({
                    ...saved,
                    caseRef:
                      researchRef.current?.origin.caseRef ?? saved.caseRef,
                  });
                  setMessage("研究问题已保存");
                })
              }
            >
              保存笔记
            </button>
            <a href="/solver/real">新建独立研究</a>
          </div>
        </details>
      )}
      {message && (
        <div className={s.notice} role="status">
          {message}
        </div>
      )}
      {nodeError && (
        <div className={s.notice} role="alert">
          {nodeError}
        </div>
      )}
      {queryLoading && <p aria-live="polite">正在读取所选节点…</p>}
      {(solution || research) && (
        <small aria-label="研究位置保存状态" aria-live="polite">
          {browseStatus}
        </small>
      )}
      <button
        aria-expanded={!inputsCollapsed}
        onClick={() => setInputsCollapsed(!inputsCollapsed)}
      >
        {inputsCollapsed ? "调整局面与范围" : "收起局面设置"}
      </button>
      <div className={`${s.layout} ${inputsCollapsed ? s.wide : ""}`}>
        <aside className={s.panel} hidden={inputsCollapsed}>
          <fieldset
            disabled={busy || practiceSource?.eligible === false}
            style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
          >
            <div className={s.sectionHead}>
              <h2>局面与范围</h2>
              <button
                onClick={() => {
                  if (routeSession.current) {
                    window.location.assign("/solver/real");
                    return;
                  }
                  ++loadTicket.current;
                  loadingCase.current = "";
                  selectedId.current = "";
                  loaded.current = "";
                  dirty.current = false;
                  sourceId.current = "";
                  setPracticeSource(undefined);
                  setResearchNote("");
                  setSelected(undefined);
                  setSpec(undefined);
                  setDraft(initial);
                  history.replaceState(null, "", "/solver/real");
                }}
              >
                新建
              </button>
            </div>
            {conflict && (
              <div className={s.warning}>
                MCP 或另一入口已更新该作品；当前草稿保留。
                <button
                  onClick={() => {
                    dirty.current = false;
                    void adopt(workspace!.selectedCase!);
                  }}
                >
                  接收最新版本
                </button>
              </div>
            )}
            <label>
              作品名称
              <input
                aria-label="作品名称"
                value={draft.name}
                onChange={(e) => update("name", e.target.value)}
              />
            </label>
            <label>
              研究起点
              <select
                aria-label="研究起点"
                value={
                  [
                    "turn",
                    "flop",
                    "flop-wide",
                    "postflop",
                    "general",
                    "compressed",
                  ].includes(draft.model)
                    ? draft.model
                    : "river"
                }
                onChange={(e) => {
                  if (["general", "compressed"].includes(e.target.value))
                    update("model", e.target.value);
                  else if (
                    [
                      "turn",
                      "flop",
                      "flop-wide",
                      "postflop",
                      "general",
                    ].includes(e.target.value)
                  ) {
                    update("model", e.target.value);
                    update(
                      "board",
                      draft.board
                        .trim()
                        .split(/\s+/)
                        .slice(
                          0,
                          ["flop", "flop-wide", "postflop"].includes(
                            e.target.value,
                          )
                            ? 3
                            : 4,
                        )
                        .join(" "),
                    );
                  } else update("model", "explicit");
                  setPendingBoard(undefined);
                }}
              >
                <option value="postflop">翻后当前街多尺度（完整范围）</option>
                <option value="compressed">压缩多街研究 · 4GiB（较慢）</option>
                <option value="general">翻后每街多尺度</option>
                <option value="river">河牌</option>
                <option value="turn">转牌 → 河牌</option>
                <option value="flop">翻牌 → 转牌 → 河牌（16 组合）</option>
                <option value="flop-wide">
                  翻牌 → 转牌 → 河牌（完整范围）
                </option>
              </select>
            </label>
            {draft.model === "turn" && (
              <p className={s.muted}>
                每方最多 128
                个组合；每街一个固定下注尺寸，无再加注。切换到转牌会移除原河牌，后续按合法河牌枚举。
              </p>
            )}
            {["flop", "flop-wide"].includes(draft.model) && (
              <p className={s.muted}>
                每方最多 {draft.model === "flop-wide" ? "1176" : "16"}{" "}
                个组合；三街每方各一个固定下注尺寸，无再加注。全部合法转牌/河牌由真实引擎枚举。
                {draft.model === "flop-wide"
                  ? "完整范围最多计算 600 秒、预检内存上限 2 GiB；是否达标以实际质量反馈为准。"
                  : "范围是给定研究假设，未覆盖通用翻前策略。"}
              </p>
            )}
            <CardSlots
              label="公共牌"
              cards={draft.board.trim().split(/\s+/).filter(Boolean)}
              count={
                ["general", "compressed"].includes(draft.model)
                  ? Math.max(
                      3,
                      Math.min(5, draft.board.trim().split(/\s+/).length),
                    )
                  : draft.model === "postflop"
                    ? Math.max(
                        3,
                        Math.min(4, draft.board.trim().split(/\s+/).length),
                      )
                    : ["flop", "flop-wide"].includes(draft.model)
                      ? 3
                      : draft.model === "turn"
                        ? 4
                        : 5
              }
              onChange={changeBoard}
            />
            {pendingBoard && (
              <div className={s.warning} role="alert">
                新公共牌与已有范围组合冲突。
                <button
                  onClick={() => {
                    const board = pendingBoard;
                    for (const key of ["oop", "ip"] as const) {
                      const weights = parseRange(draft[key]);
                      update(
                        key,
                        rangeText(
                          Object.fromEntries(
                            Object.entries(weights).filter(
                              ([c]) =>
                                !board.includes(c.slice(0, 2)) &&
                                !board.includes(c.slice(2)),
                            ),
                          ),
                        ),
                      );
                    }
                    update("board", board.join(" "));
                    setPendingBoard(undefined);
                  }}
                >
                  清除冲突组合并应用
                </button>
                <button onClick={() => setPendingBoard(undefined)}>
                  取消更换
                </button>
              </div>
            )}
            <details>
              <summary>公共牌牌码输入</summary>
              <label>
                公共牌
                <input
                  aria-label="公共牌"
                  value={draft.board}
                  onChange={(e) => update("board", e.target.value)}
                />
              </label>
            </details>
            <div className={s.two}>
              <label>
                根底池 bb
                <input
                  aria-label="根底池 bb"
                  value={draft.pot}
                  onChange={(e) => update("pot", e.target.value)}
                />
              </label>
              <label>
                有效后手 bb
                <input
                  aria-label="有效后手 bb"
                  value={draft.stack}
                  onChange={(e) => update("stack", e.target.value)}
                />
              </label>
            </div>
            {draft.model === "postflop" && (
              <details open>
                <summary>当前街多尺度行动树</summary>
                <label>
                  当前街下注与加注路径
                  <textarea
                    aria-label="当前街下注与加注路径"
                    rows={6}
                    value={draft.treeText}
                    onChange={(e) => update("treeText", e.target.value)}
                  />
                </label>
                <p className={s.muted}>
                  当前街按精确金额建树，支持底池百分比与超池；后续街使用下方固定尺寸，0表示过牌摊牌。完整范围需要原生内存预检，预算不足不缩树或剪组合。
                </p>
              </details>
            )}
            {["general", "compressed"].includes(draft.model) ? (
              <details open>
                <summary>每街下注与加注尺寸</summary>
                <p className={s.muted}>
                  各街按当时底池计算；多个尺寸用逗号分隔，例如 33%,75%。加注可用
                  2.5x；a
                  表示全下，留空不提供主动下注或加注。范围与尺寸完整保留，超出计算预算会明确拒绝。
                </p>
                {(["flop", "turn", "river"] as const).map((street, index) => (
                  <fieldset key={street}>
                    <legend>{["翻牌", "转牌", "河牌"][index]}</legend>
                    {([0, 1] as const).flatMap((player) =>
                      (["bet", "raise"] as const).map((kind) => {
                        const title = `${["翻牌", "转牌", "河牌"][index]} ${player === 0 ? "OOP" : "IP"} ${kind === "bet" ? "下注" : "加注"}`;
                        return (
                          <label key={`${player}-${kind}`}>
                            {title}
                            <input
                              aria-label={title}
                              value={draft.streetMenus[street][player][kind]}
                              onChange={(e) => {
                                const streetMenus = structuredClone(
                                  draft.streetMenus,
                                );
                                streetMenus[street][player][kind] =
                                  e.target.value;
                                update("streetMenus", streetMenus);
                              }}
                            />
                          </label>
                        );
                      }),
                    )}
                  </fieldset>
                ))}
              </details>
            ) : [
                "turn",
                "flop",
                "flop-wide",
                "postflop",
                "general",
                "compressed",
              ].includes(draft.model) ? (
              <details open>
                <summary>
                  {["flop", "flop-wide"].includes(draft.model)
                    ? "三街下注"
                    : "转牌与河牌下注"}
                </summary>
                <p className={s.muted}>
                  {draft.model === "postflop"
                    ? "以下仅配置后续街；当前街由上方显式路径定义。"
                    : ""}
                  尺寸以 bb 计，0
                  表示只过牌。河牌尺寸适用于每条路径，必须不超过跟注转牌后的剩余筹码。
                </p>
                {(
                  [
                    ...(["flop", "flop-wide"].includes(draft.model)
                      ? ([
                          ["flopOop", "翻牌 OOP 下注 bb"],
                          ["flopIp", "翻牌 IP 下注 bb"],
                        ] as const)
                      : []),
                    ["turnOop", "转牌 OOP 下注 bb"],
                    ["turnIp", "转牌 IP 下注 bb"],
                    ["riverOop", "河牌 OOP 下注 bb"],
                    ["riverIp", "河牌 IP 下注 bb"],
                  ] as const
                ).map(([key, title]) => (
                  <label key={key}>
                    {title}
                    <input
                      aria-label={title}
                      value={draft[key]}
                      onChange={(e) => update(key, e.target.value)}
                    />
                  </label>
                ))}
              </details>
            ) : (
              <details>
                <summary>行动树设置</summary>
                <label>
                  河牌树模型
                  <select
                    aria-label="河牌树模型"
                    value={draft.model}
                    onChange={(e) => update("model", e.target.value)}
                  >
                    <option value="simple">单一下注</option>
                    <option value="explicit">自定义行动树</option>
                  </select>
                </label>
                {["explicit", "postflop"].includes(draft.model) ? (
                  <>
                    <label>
                      下注与加注路径
                      <textarea
                        aria-label="下注与加注路径"
                        rows={8}
                        value={draft.treeText}
                        onChange={(e) => update("treeText", e.target.value)}
                      />
                    </label>
                    <p className={s.muted}>
                      支持「下注 50%」「下注 150%」和「下注 50% &gt; 加注
                      75%」。
                      下注按行动前底池，加注按跟注后底池计算，金额四舍五入到
                      0.01
                      bb；恰好达到有效筹码会标为全下，超过时需改用「全下」。
                      也可写「下注至 5」「加注至 10」，表示本街累计投入 bb。
                      每行新增一个路径，父路径在前。过牌、弃牌、跟注由引擎保留。最多
                      32 行、每行 12 个行动，不自动合并或缩树。
                    </p>
                    <button
                      type="button"
                      onClick={() => update("treeText", percentageRiverDraft)}
                    >
                      填入底池多尺度（含125% / 150% / 200%）
                    </button>
                  </>
                ) : (
                  <label>
                    OOP 下注 / 底池 %
                    <input
                      aria-label="下注百分比"
                      value={draft.betPercent}
                      onChange={(e) => update("betPercent", e.target.value)}
                    />
                  </label>
                )}
              </details>
            )}
            {(["oop", "ip"] as const).map((key) => {
              let weights: Record<string, number> = {},
                error = "";
              try {
                weights = parseRange(draft[key]);
              } catch (e) {
                error = String(e);
              }
              return (
                <RangeInput
                  maxCombos={
                    ["flop-wide", "postflop", "general", "compressed"].includes(
                      draft.model,
                    )
                      ? 1176
                      : draft.model === "flop"
                        ? 16
                        : draft.model === "turn"
                          ? 128
                          : 200
                  }
                  key={key}
                  label={key.toUpperCase()}
                  weights={weights}
                  error={error}
                  board={draft.board.split(/\s+/)}
                  onChange={(next) => update(key, rangeText(next))}
                />
              );
            })}
            <details>
              <summary>范围文本输入</summary>
              {(["oop", "ip"] as const).map((key) => (
                <label key={key}>
                  {key.toUpperCase()} 输入范围
                  <textarea
                    aria-label={key.toUpperCase() + " 输入范围"}
                    rows={4}
                    value={draft[key]}
                    onChange={(e) => update(key, e.target.value)}
                  />
                </label>
              ))}
              <p className={s.muted}>
                每行一个具体组合与输入权重，如
                AcAd:100。各模型的正权重组合上限见当前研究起点说明。
              </p>
            </details>
            <button
              className={s.primary}
              disabled={busy || !!pendingBoard}
              onClick={() => void run(analyze)}
            >
              开始分析
            </button>
            <details>
              <summary>分步保存与计算</summary>
              <button
                className={s.primary}
                disabled={busy}
                onClick={() => void run(saveCase)}
              >
                保存局面与范围
              </button>
              <div className={s.actions}>
                <button
                  disabled={busy || !selected}
                  onClick={() => void run(freeze)}
                >
                  固定规格并预检
                </button>
                <button
                  disabled={busy || !spec}
                  onClick={() => void run(start)}
                >
                  运行真实分析
                </button>
              </div>
            </details>
            {selected && (
              <p className={s.muted}>
                局面版本 {selected.ref.version} · 范围{" "}
                {selected.ranges.map((r) => `v${r.version}`).join(" / ")}
              </p>
            )}
            <h3>最近作品</h3>
            {workspace?.cases
              .slice()
              .reverse()
              .map((c) => (
                <button
                  className={s.work}
                  key={c.ref.id}
                  onClick={() => {
                    dirty.current = false;
                    if (researchRef.current) {
                      setResearchMode("hypothesis");
                    } else {
                      sourceId.current = "";
                      setPracticeSource(undefined);
                    }
                    void run(() => adopt(c));
                    setSpec(undefined);
                  }}
                >
                  {c.name}
                  <small>
                    v{c.ref.version} · {c.pot / 100} bb 底池
                  </small>
                </button>
              ))}
          </fieldset>
        </aside>
        <section className={s.content}>
          <details
            className={s.panel}
            open={
              !solution ||
              currentJobs.some((j) =>
                [
                  "queued",
                  "running",
                  "postprocessing",
                  "cancel_requested",
                ].includes(j.status),
              )
            }
          >
            <summary>计算与结果</summary>
            {!currentJobs.length && <p>还没有真实作业。</p>}
            {currentJobs
              .slice()
              .reverse()
              .map((j) => (
                <div className={s.job} key={j.ref.id}>
                  <div>
                    <strong>{statuses[j.status]}</strong>
                    <small>
                      第 {j.attempt} 次尝试 · {j.iterations.toLocaleString()}{" "}
                      迭代{" "}
                      {j.exploitabilityBb !== null
                        ? `· 可利用性 ${j.exploitabilityBb.toFixed(6)} bb`
                        : ""}
                    </small>
                    {j.error && <p className={s.error}>{j.error}</p>}
                  </div>
                  <div className={s.actions}>
                    {j.result && (
                      <button
                        onClick={() =>
                          void run(() => openSolution(j.result!.id))
                        }
                      >
                        打开真实解
                      </button>
                    )}
                    {["queued", "running", "cancel_requested"].includes(
                      j.status,
                    ) && (
                      <button
                        onClick={() =>
                          void run(async () => {
                            await invoke("real_analysis_cancel", {
                              jobId: j.ref.id,
                            });
                            setMessage("取消请求已处理，请以作业状态为准。");
                          })
                        }
                      >
                        取消
                      </button>
                    )}
                    {["failed", "interrupted", "cancelled"].includes(
                      j.status,
                    ) && (
                      <button
                        onClick={() =>
                          void run(async () => {
                            await invoke("real_analysis_retry", {
                              jobId: j.ref.id,
                            });
                            setMessage("已用原固定规格创建新尝试。");
                          })
                        }
                      >
                        按原规格重试
                      </button>
                    )}
                  </div>
                </div>
              ))}
            <div className={s.actions}>
              {workspace?.solutions
                .filter(
                  (m) =>
                    !practiceSource ||
                    (!!selected &&
                      workspace.specs.find((sp) => sp.ref.id === m.spec.id)
                        ?.situation.id === selected.ref.id),
                )
                .slice()
                .reverse()
                .map((m) => (
                  <button
                    key={m.ref.id}
                    onClick={() =>
                      void run(async () => {
                        if (researchRef.current) {
                          setResearchMode("hypothesis");

                          const target = await invoke<RealSpec>(
                            "artifact_inspect",
                            { artifactId: `${m.spec.id}@${m.spec.version}` },
                          );
                          dirty.current = false;
                          await adopt(await readCase(target.situation));
                        }
                        await openSolution(m.ref.id);
                      })
                    }
                  >
                    固定解 · {m.quality === "target-met" ? "达标" : "预算结束"}{" "}
                    · {m.iterations} 次
                  </button>
                ))}
            </div>
          </details>
          {showingDraft && (
            <p className={s.notice}>
              当前假设尚无匹配的固定结果；可回到原决策节点查看原报告结果。
            </p>
          )}
          {solution && !showingDraft && (
            <>
              <section className={s.panel}>
                <div className={s.sectionHead}>
                  <h2>策略研究</h2>
                </div>
                {(dirty.current ||
                  (selected &&
                    solutionSpec &&
                    selected.ref.contentHash !==
                      solutionSpec.situation.contentHash)) && (
                  <p className={s.warning}>
                    当前局面或范围与此固定解不同。这里保留旧输入的真实解；请用新规格重新分析，不会把旧值套到新输入。
                  </p>
                )}
                <details>
                  <summary>
                    计算质量与模型范围 ·{" "}
                    {solution.quality === "target-met"
                      ? "质量达标"
                      : "精度未达标"}
                  </summary>
                  <p
                    className={
                      solution.quality === "target-met" ? s.muted : s.warning
                    }
                  >
                    {" "}
                    {solution.quality === "target-met"
                      ? "质量目标达标"
                      : "质量目标未达到"}{" "}
                    ·{" "}
                    {solution.metricDefinition.quality ===
                    "fixed-public-prefix-half-constrained-nashconv"
                      ? "固定公共前缀下的约束 NashConv"
                      : "NashConv"}{" "}
                    {(solution.nashConvBb * evScale).toFixed(6)} bb
                  </p>
                </details>
                {research && (
                  <NodePath
                    rootLabel={
                      origin?.original && originalPath.length === 0
                        ? "求解起点（原决策）"
                        : "求解起点"
                    }
                    labels={readablePath(
                      pathLabels,
                      currentPath,
                      selected?.board ?? origin?.facts.rootBoard ?? [],
                    ).map((text, i) =>
                      researchMode === "original" &&
                      commonDepth > i &&
                      i + 1 === originalPath.length
                        ? `${text}（原决策）`
                        : text,
                    )}
                    onSelect={(depth) => {
                      setBrowseStatus("正在保存研究位置与草稿…");
                      desiredSave.current = "";
                      setPath(path.slice(0, depth));
                      setTurnPath(turnPath.slice(0, depth));
                      setPathLabels(pathLabels.slice(0, depth));
                      setOffset(0);
                    }}
                  />
                )}
                {query && (
                  <>
                    <div className={s.spotSummary}>
                      <Board cards={query.node.board} />
                      <strong>
                        底池 {(query.node.potBb * evScale).toFixed(2)} bb
                      </strong>
                      <span>
                        {query.node.kind === "decision"
                          ? `${query.node.actor === 0 ? "OOP" : "IP"} 行动`
                          : query.node.kind === "chance"
                            ? "选择下一张公共牌"
                            : "终局"}
                      </span>
                    </div>
                    <div className={s.actions}>
                      <button
                        aria-pressed={player === 0}
                        onClick={() => {
                          setPlayer(0);
                          setOffset(0);
                        }}
                      >
                        OOP
                      </button>
                      <button
                        aria-pressed={player === 1}
                        onClick={() => {
                          setPlayer(1);
                          setOffset(0);
                        }}
                      >
                        IP
                      </button>
                      {!research && (
                        <button
                          onClick={() => {
                            setPath([]);
                            setTurnPath([]);
                            setPathLabels([]);
                            setOffset(0);
                          }}
                        >
                          回到根节点
                        </button>
                      )}
                      {query.node.path.length > 0 && (
                        <button
                          onClick={() => {
                            setPath(path.slice(0, -1));
                            setTurnPath(turnPath.slice(0, -1));
                            setPathLabels(pathLabels.slice(0, -1));
                            setOffset(0);
                          }}
                        >
                          上一步
                        </button>
                      )}
                    </div>
                    {!research && (
                      <NodePath
                        labels={
                          research
                            ? readablePath(
                                pathLabels,
                                currentPath,
                                solutionSpec
                                  ? (selected?.board ??
                                      origin?.facts.rootBoard ??
                                      [])
                                  : (origin?.facts.rootBoard ?? []),
                              )
                            : pathLabels
                        }
                        onSelect={(depth) => {
                          setPath(path.slice(0, depth));
                          setTurnPath(turnPath.slice(0, depth));
                          setPathLabels(pathLabels.slice(0, depth));
                          setOffset(0);
                        }}
                      />
                    )}
                    <p>
                      {query.node.terminal
                        ? query.node.board.length === 4 &&
                          query.node.investedBb[0] === query.node.investedBb[1]
                          ? "终局 · 已全下，后续河牌已枚举计入价值"
                          : "终局"
                        : query.node.kind === "chance"
                          ? "选择下一张公共牌"
                          : query.node.actor === 0
                            ? "OOP 行动"
                            : "IP 行动"}{" "}
                      · 底池 {(query.node.potBb * evScale).toFixed(2)} bb
                    </p>
                    {query.node.kind === "chance" && (
                      <section
                        aria-label={
                          query.node.board.length === 3
                            ? "合法转牌"
                            : "合法河牌"
                        }
                        className={s.chance}
                      >
                        <p className={s.muted}>
                          概率按双方兼容私牌和当前路径计算。— 表示路径不可达，0%
                          表示该发牌在当前范围中不可能。
                        </p>
                        <div className={s.chanceCards}>
                          {query.node.chanceCards?.map((c) => (
                            <button
                              key={c.card}
                              aria-label={`${query.node.board.length === 3 ? "转牌" : "河牌"} ${c.card}`}
                              disabled={
                                c.probability === null || c.probability === 0
                              }
                              onClick={() => {
                                setQuery(undefined);
                                setTurnPath([
                                  ...turnPath,
                                  { kind: "deal", card: c.card },
                                ]);
                                setPathLabels([
                                  ...pathLabels,
                                  `${query.node.board.length === 3 ? "转牌" : "河牌"} ${c.card}`,
                                ]);
                                setOffset(0);
                              }}
                            >
                              <Board cards={[c.card]} />
                              <small>{pct(c.probability)}</small>
                            </button>
                          ))}
                        </div>
                      </section>
                    )}
                    <div
                      className={s.actions}
                      role="group"
                      aria-label="当前节点行动"
                      style={{
                        padding: "10px 0",
                        borderBottom: "1px solid #d5e2d9",
                      }}
                    >
                      {query.node.actions.map((a, i) => (
                        <button
                          key={a}
                          style={{
                            borderBottom: `4px solid ${actionColor(a, query.node.actions)}`,
                          }}
                          onClick={() => {
                            setQuery(undefined);
                            if (usesTurnPath(solution.queryModel))
                              setTurnPath([
                                ...turnPath,
                                { kind: "action", index: i },
                              ]);
                            else setPath([...path, i]);
                            setPathLabels([...pathLabels, nodeLabel(a)]);
                            setOffset(0);
                          }}
                        >
                          {nodeLabel(a)}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                <button onClick={() => setQueryTick((t) => t + 1)}>
                  重新读取节点
                </button>
                <ResearchWorkbench
                  evScale={evScale}
                  rows={matrixRows.map((row) => scaleEvRow(row, evScale))}
                  classes={aggregate?.classes ?? []}
                  actions={query?.node.actions ?? []}
                  sizeContext={sizeContext}
                  heroRow={heroRow ? scaleEvRow(heroRow, evScale) : undefined}
                  hero={hero}
                  player={player}
                  solutionId={solution.ref.id}
                  path={path}
                  turnPath={turnPath}
                  board={
                    query?.node.board ?? [
                      ...(selected?.board ?? origin?.facts.rootBoard ?? []),
                      ...turnPath.flatMap((step) =>
                        step.kind === "deal" ? [step.card] : [],
                      ),
                    ]
                  }
                  loading={queryLoading || matrixLoading}
                  error={nodeError}
                  metric={matrixMetric}
                  onMetric={setMatrixMetric}
                  onInspect={setHero}
                  pathLabels={pathLabels}
                  nodeReady={!!query}
                  onNavigatePath={(target) => {
                    setQuery(undefined);
                    setBrowseStatus("正在读取所选街道的固定节点…");
                    desiredSave.current = "";
                    setPath([...target.path]);
                    setTurnPath(target.turnPath ? [...target.turnPath] : []);
                    setPathLabels([...target.labels]);
                    setOffset(0);
                  }}
                />
                <CardSlots
                  label="关注手牌"
                  cards={hero.match(/.{2}/g) ?? []}
                  count={2}
                  dead={query?.node.board ?? []}
                  onChange={(cards) => setHero(cards.join(""))}
                />
                <details>
                  <summary>手牌代码输入</summary>
                  <label>
                    Hero 具体组合
                    <input
                      aria-label="Hero 具体组合"
                      value={hero}
                      onChange={(e) => setHero(e.target.value)}
                    />
                  </label>
                </details>
                <p className={s.muted}>
                  EV 以当前引擎节点为原点，历史投入视为沉没；终局 EV
                  包含未跟注返还，无抽水。组合比例在兼容私牌与当前路径上条件化，不是从根到达概率。
                </p>
                {!queryLoading && query && heroRow?.allocation && (
                  <details>
                    <summary>精确行动数值</summary>{" "}
                    <table aria-label="Hero 行动比较">
                      <thead>
                        <tr>
                          <th>行动</th>
                          <th>频率</th>
                          <th>行动 EV</th>
                        </tr>
                      </thead>
                      <tbody>
                        {heroRow.allocation.map((f, i) => (
                          <tr key={i}>
                            <td>{nodeLabel(query?.node.actions[i] ?? "")}</td>
                            <td>{pct(f)}</td>
                            <td>
                              {bb(
                                heroRow.actionEvBb?.[i] === undefined
                                  ? null
                                  : heroRow.actionEvBb[i] * evScale,
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </details>
                )}
                <details open={!!hand}>
                  <summary>组合明细与派生范围</summary>
                  <div className={s.actions}>
                    <button
                      onClick={() => {
                        setHand("");
                        setOffset(0);
                      }}
                    >
                      全部组合
                    </button>
                    <button
                      onClick={() => {
                        setShowAll(!showAll);
                        setOffset(0);
                      }}
                    >
                      {showAll ? "只看输入范围" : "显示全部 1,326 组合"}
                    </button>
                    {aggregate?.frequencies.map((a) => (
                      <span className={s.stat} key={a.action}>
                        {nodeLabel(a.action)} {pct(a.frequency)}
                      </span>
                    ))}
                  </div>
                  <div
                    className={s.tableWrap}
                    role="region"
                    aria-label="具体组合表"
                  >
                    <table>
                      <thead>
                        <tr>
                          <th>具体组合</th>
                          <th>输入 / 路径权重</th>
                          <th>条件占比</th>
                          <th>权益</th>
                          <th>EV</th>
                          <th>动作频率</th>
                        </tr>
                      </thead>
                      <tbody>
                        {query?.items.map((r) => (
                          <tr key={r.combo} onClick={() => setHero(r.combo)}>
                            <td>
                              <ComboCards combo={r.combo} />
                            </td>
                            <td>
                              {pct(r.inputWeight)} / {pct(r.ownReachWeight)}
                            </td>
                            <td>{pct(r.conditionalProbability)}</td>
                            <td>{pct(r.equity)}</td>
                            <td>
                              {bb(r.evBb === null ? null : r.evBb * evScale)}
                            </td>
                            <td>
                              {r.allocation
                                ? r.allocation
                                    .map(
                                      (n, i) =>
                                        `${nodeLabel(query.node.actions[i])} ${pct(n)}`,
                                    )
                                    .join(" / ")
                                : r.availability === "dead"
                                  ? "牌面冲突"
                                  : r.availability === "unreachable"
                                    ? "不可达"
                                    : r.availability === "outside-input-range"
                                      ? "不在输入范围"
                                      : "该玩家当前不行动"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className={s.actions}>
                    <button
                      disabled={offset === 0}
                      onClick={() => setOffset(Math.max(0, offset - 30))}
                    >
                      上一页
                    </button>
                    <span>
                      {offset + 1}–{Math.min(offset + 30, query?.total ?? 0)} /{" "}
                      {query?.total ?? 0}
                    </span>
                    <button
                      disabled={query?.nextOffset === null}
                      onClick={() => setOffset(query?.nextOffset ?? 0)}
                    >
                      下一页
                    </button>
                    {query &&
                      !multiStreet &&
                      !query.node.terminal &&
                      query.node.actions.map((action, index) => (
                        <button
                          key={action}
                          onClick={() =>
                            void run(async () => {
                              const r = await invoke<{ ref: Ref }>(
                                "real_range_derive",
                                {
                                  solutionId: solution.ref.id,
                                  path,
                                  action: index,
                                },
                              );
                              setMessage(
                                `已沿固定行动保存派生范围 ${r.ref.id}；来源与原解保留，编辑它会创建新假设。`,
                              );
                            })
                          }
                        >
                          保存{nodeLabel(action)}后的范围
                        </button>
                      ))}
                  </div>
                </details>
                <details>
                  <summary>固定来源与计算说明</summary>
                  <p>
                    解 {solution.ref.id} · 规格 {solution.spec.id}
                  </p>
                  <p>
                    完整引擎提交 {solution.engineCommit} · {solution.algorithm}
                  </p>
                  <p>二进制 {solution.binaryHash}</p>
                  {solutionSpec && (
                    <p>
                      固定局面 v{solutionSpec.situation.version} · OOP 范围 v
                      {solutionSpec.ranges[0].version} / IP 范围 v
                      {solutionSpec.ranges[1].version} · 下注树{" "}
                      {solutionSpec.treeHash}
                    </p>
                  )}
                  <p>
                    本地原生解、节点制品与输入均随工作区备份保存。此解只属于给定范围与受限下注树，不代表整体扑克
                    GTO 或六人均衡。
                  </p>
                </details>
              </section>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
