import {
  botSupportsTable,
  huReferenceId,
  huSngReferenceId,
  huSolverPreviewId,
  huPracticalId,
  huLegacySngReferenceId,
  isReferenceBot,
  referenceScenarioNames,
} from "./seating";
import { openReviewResearch, returnKey } from "./research-navigation";
import { useEffect, useState, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Board } from "../../shared/ui";
import { ProductNav } from "./ProductNav";
import { gameCall } from "./client";
import { positions, streetNames } from "./domain";
import type { HandSummary, HandView, LegalAction } from "./domain";
import s from "./Play.module.css";
import { usePlayback } from "./presentation";
import { optimisticAction } from "./optimistic-action";
import type { PublicFrame } from "./domain";
import { AutoReviewPanel } from "./AutoReviewPanel";
import { PracticeTable } from "./PracticeTable";
import { trainingDepths } from "./stack-profile";
import {
  canRetrySolverPause,
  solverPauseDescription,
  solverPreviewNotice,
} from "./solver-pause";
import type { TrainingDepth } from "./stack-profile";

const amount = (n: number) => `${(n / 100).toFixed(n % 100 ? 2 : 0)} bb`;
const actionName = (kind: string) =>
  ({ check: "过牌", fold: "弃牌", call: "跟注", raise: "下注/加注至" })[kind] ??
  kind;
export function PlayPage() {
  const location = useLocation(),
    navigate = useNavigate(),
    reviewMode = location.pathname === "/hands";
  const [hands, setHands] = useState<HandSummary[]>([]),
    [showCompletedTable, setShowCompletedTable] = useState(false),
    [reviewLoading, setReviewLoading] = useState(false),
    [loading, setLoading] = useState(true),
    [hand, setHand] = useState<HandView>(),
    [snapshot, setSnapshot] = useState<HandView>(),
    [decision, setDecision] = useState<number>(),
    [raise, setRaise] = useState(""),
    [raiseInChips, setRaiseInChips] = useState(false),
    [mode, setMode] = useState<"practice" | "sng">("practice"),
    [players, setPlayers] = useState<2 | 6>(6),
    [stackBb, setStackBb] = useState<TrainingDepth>(100),
    [positionMode, setPositionMode] = useState<"rotate" | "fixed" | "random">(
      "rotate",
    ),
    [fixedPosition, setFixedPosition] = useState(0),
    [botId, setBotId] = useState("baseline-heuristic/1"),
    [referenceScenario, setReferenceScenario] =
      useState<keyof typeof referenceScenarioNames>("old-limp"),
    [bots, setBots] = useState<
      {
        id: string;
        name: string;
        available: boolean;
        tableSizes: number[];
        description: string;
        scenarios?: { id: string; available: boolean }[];
      }[]
    >([]),
    [busy, setBusy] = useState(false),
    [pendingAction, setPendingAction] = useState<{
      frame: PublicFrame;
      label: string;
    }>(),
    [syncRequired, setSyncRequired] = useState(false),
    [error, setError] = useState("");
  const commandInFlight = useRef(false);
  const params = new URLSearchParams(location.search),
    selected = params.get("hand"),
    requestedDecision = params.get("decision"),
    reportId = params.get("report") ?? undefined,
    filterPosition = params.get("position") ?? "",
    filterStreet = params.get("street") ?? "",
    markedOnly = params.get("marked") === "1";
  const selectionTicket = useRef(0);
  const [logOpen, setLogOpen] = useState(
    () => window.matchMedia("(min-width: 1101px)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1101px)");
    const update = () => setLogOpen(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const playback = usePlayback(setError);
  const mounted = useRef(true),
    route = useRef(location.pathname + location.search),
    settings = useRef<HTMLDetailsElement>(null);
  route.current = location.pathname + location.search;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const listInput = () =>
    reviewMode
      ? {
          position: filterPosition || undefined,
          street: filterStreet === "" ? undefined : Number(filterStreet),
          markedOnly,
        }
      : {};
  useEffect(() => {
    void gameCall<typeof bots>("game_bot_list")
      .then(setBots)
      .catch(() => {});
  }, []);
  const setFilter = (key: string, value: string) => {
    const query = new URLSearchParams(location.search);
    for (const field of ["hand", "decision", "report", "resume"])
      query.delete(field);
    if (value) query.set(key, value);
    else query.delete(key);
    navigate(`/hands?${query}`);
  };
  async function load() {
    const list = await gameCall<HandSummary[]>("game_list", listInput());
    setHands(list);
    const id = selected ?? list[0]?.id;
    if (id) {
      const current = await gameCall<HandView>("game_get", { handId: id });
      setHand(current);
      setMode(current.sng ? "sng" : "practice");
      setPlayers(current.players);
      setStackBb(current.stackBb ?? 100);
      setPositionMode(current.session?.mode ?? "rotate");
      setFixedPosition(current.session?.fixedPosition ?? 0);
      setBotId(current.session?.botId ?? "baseline-heuristic/1");
      setReferenceScenario(
        current.session?.reference?.scenarioId ?? "old-limp",
      );
    }
  }
  useEffect(() => {
    playback.cancel(false);
    ++selectionTicket.current;
    setPendingAction(undefined);
    setSyncRequired(false);
    let alive = true;
    setReviewLoading(reviewMode);
    setLoading(true);
    setSnapshot(undefined);
    setDecision(undefined);
    setHand((current) => (current?.id === selected ? current : undefined));
    setError("");
    void gameCall<HandSummary[]>("game_list", listInput())
      .then(async (list) => {
        if (!alive) return;
        setHands(list);
        const id = selected ?? list[0]?.id;
        if (id) {
          const h = await gameCall<HandView>("game_get", { handId: id });
          if (alive) {
            setHand(h);
            setMode(h.sng ? "sng" : "practice");
            setPlayers(h.players);
            setStackBb(h.stackBb ?? 100);
            setPositionMode(h.session?.mode ?? "rotate");
            setFixedPosition(h.session?.fixedPosition ?? 0);
            setBotId(h.session?.botId ?? "baseline-heuristic/1");
            setReferenceScenario(
              h.session?.reference?.scenarioId ?? "old-limp",
            );
            if (reviewMode && h.complete) {
              const explicit =
                requestedDecision !== null
                  ? Number(requestedDecision)
                  : undefined;
              const first =
                h.events
                  .map((e, sequence) => ({ ...e, sequence }))
                  .find((d) => d.sequence === explicit) ??
                h.decisions.find((d) => d.marked) ??
                h.decisions[0] ??
                (h.events[0] ? { ...h.events[0], sequence: 0 } : undefined);
              if (first) {
                const before = await gameCall<HandView>("game_review", {
                  handId: h.id,
                  decision: first.sequence,
                });
                if (alive) {
                  setDecision(first.sequence);
                  setSnapshot(before);
                }
              }
            }
          }
        }
      })
      .catch((e) => {
        if (alive) setError(String(e.message));
      })
      .finally(() => {
        if (alive) {
          setReviewLoading(false);
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [
    selected,
    requestedDecision,
    reviewMode,
    filterPosition,
    filterStreet,
    markedOnly,
  ]);
  const run = async (fn: () => Promise<void>) => {
    if (commandInFlight.current) return;
    commandInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败");
    } finally {
      commandInFlight.current = false;
      setBusy(false);
    }
  };
  const create = async () => {
    setShowCompletedTable(false);
    if (settings.current) settings.current.open = false;
    const origin = route.current;
    const next = canContinue;
    const h = await gameCall<HandView>(
      next ? "game_next" : "game_create",
      next
        ? { handId: hand!.id }
        : {
            mode,
            players,
            stackBb,
            positionMode,
            fixedPosition,
            botId,
            ...(isReferenceBot(botId) ? { referenceScenario } : {}),
          },
    );
    setSnapshot(undefined);
    setDecision(undefined);
    setRaise("");
    await playback.play(h, () => setHand(h));
    if (!mounted.current || route.current !== origin) return;
    navigate(`/play?hand=${h.id}`);
    setHands(await gameCall<HandSummary[]>("game_list", listInput()));
  };
  const exportHands = async () => {
    const backup = await gameCall("game_export"),
      url = URL.createObjectURL(
        new Blob([JSON.stringify(backup)], { type: "application/json" }),
      );
    const link = document.createElement("a");
    link.href = url;
    link.download = "riverline-hands-backup.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const act = async (a: LegalAction) => {
    if (!hand || syncRequired) return;
    const before = hand,
      origin = route.current,
      ticket = selectionTicket.current;
    const current = () =>
      mounted.current &&
      route.current === origin &&
      ticket === selectionTicket.current;
    const extra =
      a.kind === "raise"
        ? {
            amount: hand.sng
              ? raiseInChips
                ? parseChips(raise || String(a.min!))
                : Math.round(
                    Number(raise || String(a.min! / hand.sng.bigBlind)) *
                      hand.sng.bigBlind,
                  )
              : parseAmount(raise || String(a.min! / 100)),
          }
        : {};
    const frame = optimisticAction(before, a, extra.amount);
    setPendingAction({
      frame,
      label: `${actionName(a.kind)}${frame.amount ? ` ${amount(frame.amount)}` : ""}`,
    });
    try {
      const h = await gameCall<HandView>("game_act", {
        handId: before.id,
        handRevision: before.revision,
        kind: a.kind,
        ...extra,
      });
      if (!current()) return;
      setRaise("");
      await playback.play(
        h,
        () => {
          setHand(h);
          setPendingAction(undefined);
        },
        { actor: before.hero, actionCount: before.events.length + 1 },
      );
      if (!current()) return;
      // The saved action is authoritative; a sidebar refresh must not turn it into a failed action.
      void gameCall<HandSummary[]>("game_list", listInput())
        .then((list) => {
          if (current()) setHands(list);
        })
        .catch(() => {});
    } catch (e) {
      if (!current()) return;
      setPendingAction(undefined);
      setSyncRequired(true);
      // A lost response may follow a committed action. Read once; never resubmit it automatically.
      try {
        const saved = await gameCall<HandView>("game_get", {
          handId: before.id,
        });
        if (!current()) return;
        setHand(saved);
        setSyncRequired(false);
      } catch {
        /* Keep actions blocked until the server can confirm the state. */
      }
      if (current())
        throw Error(
          `${e instanceof Error ? e.message : "行动确认失败"}；请核对当前手牌后继续。`,
        );
    }
  };
  const selectDecision = async (sequence: number) => {
    const ticket = ++selectionTicket.current,
      handId = hand!.id;
    const view = await gameCall<HandView>("game_review", {
      handId: hand!.id,
      decision: sequence,
    });
    if (mounted.current && ticket === selectionTicket.current) {
      setSnapshot(view);
      setDecision(sequence);
      const query = new URLSearchParams(location.search);
      query.set("hand", handId);
      query.set("decision", String(sequence));
      navigate(`/hands?${query}`, { replace: true });
    }
  };
  const openResearch = (url: string) => {
    const id = new URL(url, window.location.origin).searchParams.get("session");
    if (id) {
      try {
        const saved = JSON.parse(sessionStorage.getItem(returnKey(id)) ?? "{}");
        const back = new URL(
          saved.url ?? `/hands?hand=${hand!.id}&decision=${decision}`,
          window.location.origin,
        );
        if (filterPosition) back.searchParams.set("position", filterPosition);
        if (filterStreet) back.searchParams.set("street", filterStreet);
        if (markedOnly) back.searchParams.set("marked", "1");
        sessionStorage.setItem(
          returnKey(id),
          JSON.stringify({
            ...saved,
            url: back.pathname + back.search,
            scrollY: window.scrollY,
            showCompletedTable,
          }),
        );
      } catch {
        /* A fixed-origin return remains available. */
      }
    }
    navigate(url);
  };
  const study = async () =>
    openResearch(await openReviewResearch(hand!.id, decision!, reportId));
  useEffect(() => {
    if (loading || reviewLoading || !hand) return;
    const id = params.get("resume");
    if (!id) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(returnKey(id)) ?? "{}");
      setShowCompletedTable(!!saved.showCompletedTable);
      let frame = 0,
        done = false;
      const restore = () => {
        if (done) return;
        const panel = document.querySelector<HTMLElement>(
          '[aria-label="自动复盘报告"]',
        );
        if (
          !panel?.dataset.reportId ||
          (reportId && panel.dataset.reportId !== reportId)
        )
          return;
        done = true;
        const states = new Map<string, boolean>(
          (saved.details ?? []).map((item: { key: string; open: boolean }) => [
            item.key,
            item.open,
          ]),
        );
        [
          ...document.querySelectorAll<HTMLDetailsElement>("main details"),
        ].forEach((element, index) => {
          const key = `${index}:${element.querySelector(":scope > summary")?.textContent?.trim() ?? ""}`;
          if (states.has(key)) element.open = states.get(key)!;
        });
        frame = requestAnimationFrame(() =>
          window.scrollTo(0, saved.scrollY ?? 0),
        );
      };
      const observer = new MutationObserver(restore);
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-report-id"],
      });
      restore();
      const timer = setTimeout(() => observer.disconnect(), 5000);
      return () => {
        clearTimeout(timer);
        cancelAnimationFrame(frame);
        observer.disconnect();
      };
    } catch {
      /* New tabs still select the original report and decision. */
    }
  }, [loading, reviewLoading, hand?.id, location.search]);
  const optimistic =
    !reviewMode && pendingAction?.frame.view.id === hand?.id
      ? pendingAction
      : undefined;
  const view =
      snapshot ?? playback.frame?.view ?? optimistic?.frame.view ?? hand,
    feedbackMode = !reviewMode && !!hand?.complete && !playback.playing,
    raiseAction = hand?.legal.find((a) => a.kind === "raise"),
    callAction = hand?.legal.find((a) => a.kind === "call");
  const bigBlind = view?.sng?.bigBlind ?? 100;
  const amount = (n: number) =>
    view?.sng
      ? `${n} 筹码（${(n / bigBlind).toFixed(2)} bb）`
      : `${(n / 100).toFixed(n % 100 ? 2 : 0)} bb`;
  const canContinue = !!(
    hand?.complete &&
    hand.session &&
    mode === (hand.sng ? "sng" : "practice") &&
    (!hand.sng || hand.sng.status === "playing") &&
    players === hand.players &&
    stackBb === (hand.stackBb ?? 100) &&
    positionMode === hand.session.mode &&
    fixedPosition === hand.session.fixedPosition &&
    botId === hand.session.botId &&
    (!isReferenceBot(botId) ||
      referenceScenario === hand.session.reference?.scenarioId)
  );
  const nextLabel = canContinue
    ? "下一手"
    : hand?.sng && mode === "sng"
      ? "按设置新开一场 SNG"
      : hand?.sng
        ? "按设置新建练习"
        : mode === "sng"
          ? "按设置新开一场 SNG"
          : "下一手";
  const raiseUnit = hand?.sng ? (raiseInChips ? 1 : hand.sng.bigBlind) : 100;

  return (
    <main className={`${s.page} ${!reviewMode ? s.practice : ""}`}>
      <ProductNav />
      <div className={s.heading}>
        <div>
          <h1>
            {reviewMode ? "手牌复盘" : mode === "sng" ? "单挑 SNG" : "整手练习"}
          </h1>
          <p hidden={!reviewMode}>
            {reviewMode
              ? "选一手牌，回到当时的决定。"
              : "从翻前打完一手，再看值得研究的决定。"}
          </p>
        </div>
        {!reviewMode && (
          <div className={s.start}>
            <>
              <label>
                <span className={s.settingLabel}>模式</span>
                <select
                  aria-label="对局模式"
                  value={mode}
                  disabled={
                    loading ||
                    busy ||
                    playback.playing ||
                    (!!hand && !hand.complete && !hand.stopped)
                  }
                  onChange={(e) => {
                    const selectedMode = e.target.value as "practice" | "sng";
                    setMode(selectedMode);
                    if (selectedMode === "sng") {
                      setPlayers(2);
                      if (
                        botId !== huSolverPreviewId &&
                        botId !== huPracticalId &&
                        bots.some(
                          (b) => b.id === huSngReferenceId && b.available,
                        )
                      )
                        setBotId(huSngReferenceId);
                      setStackBb(100);
                      setPositionMode("rotate");
                      setFixedPosition(0);
                      if (
                        ![
                          "baseline-heuristic/1",
                          "hu-v2.2.2-experimental",
                          huSngReferenceId,
                          huSolverPreviewId,
                          huPracticalId,
                        ].includes(botId) &&
                        !bots.some(
                          (b) => b.id === huSngReferenceId && b.available,
                        )
                      )
                        setBotId("baseline-heuristic/1");
                    }
                  }}
                >
                  <option value="practice">普通练习</option>
                  <option value="sng">HU 连续筹码 SNG</option>
                </select>
              </label>
              <label>
                <span className={s.settingLabel}>桌型</span>
                <select
                  aria-label="桌型"
                  value={players}
                  disabled={
                    mode === "sng" ||
                    loading ||
                    busy ||
                    playback.playing ||
                    (!!hand && !hand.complete && !hand.stopped)
                  }
                  onChange={(e) => {
                    setPlayers(Number(e.target.value) as 2 | 6);
                    setFixedPosition(0);
                    if (!botSupportsTable(botId, Number(e.target.value)))
                      setBotId("baseline-heuristic/1");
                    if (e.target.value === "6") setStackBb(100);
                    else if (
                      bots.some((b) => b.id === huSngReferenceId && b.available)
                    )
                      setBotId(huSngReferenceId);
                  }}
                >
                  <option value={6}>6 人桌</option>
                  <option value={2}>单挑</option>
                </select>
              </label>
              <label>
                <span className={s.settingLabel}>起始筹码</span>
                <select
                  aria-label="起始筹码"
                  value={stackBb}
                  disabled={
                    loading ||
                    mode === "sng" ||
                    players !== 2 ||
                    busy ||
                    playback.playing ||
                    (!!hand && !hand.complete && !hand.stopped)
                  }
                  onChange={(e) =>
                    setStackBb(Number(e.target.value) as TrainingDepth)
                  }
                >
                  {trainingDepths.map((depth) => (
                    <option
                      key={depth}
                      value={depth}
                      disabled={botId === huReferenceId && depth !== 100}
                    >
                      {depth} BB
                    </option>
                  ))}
                </select>
              </label>
              {!hand && (
                <button
                  className={s.primary}
                  onClick={() => void run(create)}
                  disabled={loading || busy}
                >
                  {mode === "sng" ? "开始 SNG" : "开始练习"}
                </button>
              )}
            </>
          </div>
        )}
        {!reviewMode && (
          <div className={s.playbackControls}>
            <label>
              行动节奏{" "}
              <select
                aria-label="行动节奏"
                value={playback.speed}
                onChange={(e) =>
                  playback.setSpeed(
                    e.target.value as "comfort" | "fast" | "instant",
                  )
                }
              >
                <option value="comfort">舒适</option>
                <option value="fast">快速</option>
                <option value="instant">即时</option>
              </select>
            </label>
            <div className={s.playbackStatus} hidden={!playback.playing}>
              <button
                aria-label="跳过动作播放"
                onClick={() => playback.cancel()}
              >
                跳过播放
              </button>
            </div>
          </div>
        )}
        {!reviewMode && (
          <details
            ref={settings}
            className={s.sessionSettings}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.currentTarget.open = false;
                e.currentTarget
                  .querySelector("summary")
                  ?.focus({ preventScroll: true });
              }
            }}
          >
            <summary>位置与对手</summary>
            <fieldset
              disabled={
                loading ||
                busy ||
                playback.playing ||
                (!!hand && !hand.complete && !hand.stopped)
              }
            >
              <label>
                位置安排
                <select
                  aria-label="位置安排"
                  disabled={mode === "sng"}
                  value={positionMode}
                  onChange={(e) =>
                    setPositionMode(e.target.value as typeof positionMode)
                  }
                >
                  <option value="rotate">按钮轮转</option>
                  <option value="fixed">指定位置</option>
                  <option value="random">随机位置</option>
                </select>
              </label>
              {positionMode === "fixed" && (
                <label>
                  Hero位置
                  <select
                    aria-label="Hero位置"
                    value={fixedPosition}
                    onChange={(e) => setFixedPosition(Number(e.target.value))}
                  >
                    {positions(players).map((p, i) => (
                      <option key={p} value={i}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                对手
                <select
                  aria-label="对手"
                  value={botId}
                  onChange={(e) => {
                    setBotId(e.target.value);
                    if (e.target.value === huReferenceId) setStackBb(100);
                  }}
                >
                  <option value="baseline-heuristic/1">基础对手</option>
                  {bots
                    .filter(
                      (b) =>
                        b.id !== "baseline-heuristic/1" &&
                        b.tableSizes.includes(players) &&
                        (mode !== "sng" ||
                          b.id === huSngReferenceId ||
                          b.id === huSolverPreviewId ||
                          b.id === huPracticalId ||
                          b.id === hand?.session?.botId) &&
                        (b.id !== huLegacySngReferenceId ||
                          hand?.session?.botId === huLegacySngReferenceId),
                    )
                    .map((b) => (
                      <option key={b.id} value={b.id} disabled={!b.available}>
                        {b.name} · {b.available ? "实验候选" : "未安装"}
                      </option>
                    ))}
                </select>
              </label>
              {isReferenceBot(botId) && (
                <label
                  style={{ flexWrap: "wrap", minWidth: 0, maxWidth: "100%" }}
                >
                  参考场景
                  <select
                    aria-label="参考场景"
                    value={referenceScenario}
                    style={{ minWidth: 0, maxWidth: "100%" }}
                    onChange={(e) =>
                      setReferenceScenario(
                        e.target.value as keyof typeof referenceScenarioNames,
                      )
                    }
                  >
                    {Object.entries(referenceScenarioNames).map(
                      ([id, name]) => (
                        <option
                          key={id}
                          value={id}
                          disabled={
                            !bots
                              .find((b) => b.id === botId)
                              ?.scenarios?.some(
                                (s) => s.id === id && s.available,
                              )
                          }
                        >
                          {name}
                        </option>
                      ),
                    )}
                  </select>
                </label>
              )}
              <p>
                {botId === huReferenceId ? (
                  `HU 参考候选限100BB；${referenceScenarioNames[referenceScenario]}。翻前参考所选场景，翻后复用原HU 2.2.2策略，整体强度未认证。`
                ) : botId === huSngReferenceId ? (
                  `实验Bot：${referenceScenarioNames[referenceScenario]}。仅匹配的100BB翻前节点使用固定表；筹码变化、离树与翻后使用启发式，完整SNG策略尚未完成。`
                ) : botId === huPracticalId ? (
                  <p>
                    范围权益与底池赔率驱动的轻量近似，适合连续练习；复盘不提供GTO
                    EV评分。
                  </p>
                ) : botId === huSolverPreviewId ? (
                  <strong aria-label="Solver研究预览限制">
                    {solverPreviewNotice}
                  </strong>
                ) : botId === "hu-v2.2.2-experimental" ? (
                  "HU 2.2.2为固定本地候选，整体强度未证明。"
                ) : botId === "sixmax-reference/0.2" ? (
                  "六人0.2限100BB无抽水；固定基础对手门通过，整体强度未认证。"
                ) : (
                  "基础对手使用轻量启发式，未作GTO声明。"
                )}{" "}
                {mode === "sng"
                  ? "单挑每方初始10000筹码（100BB），按钮轮转，每10手升盲；下一手保留剩余筹码，一方筹码归零结束。更改设置将新开一场。"
                  : "更改设置后将按设置新建练习会话。"}
              </p>
            </fieldset>
          </details>
        )}
      </div>
      {reviewMode && (
        <div className={s.reviewFilters}>
          <label>
            筛选位置
            <select
              aria-label="筛选位置"
              value={filterPosition}
              onChange={(e) => setFilter("position", e.target.value)}
            >
              <option value="">全部位置</option>
              {["BB", "BTN/SB", "SB", "UTG", "HJ", "CO", "BTN"].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <label>
            筛选街道
            <select
              aria-label="筛选街道"
              value={filterStreet}
              onChange={(e) => setFilter("street", e.target.value)}
            >
              <option value="">全部街道</option>
              {streetNames.slice(0, 4).map((p, i) => (
                <option key={p} value={i}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={markedOnly}
              onChange={(e) => setFilter("marked", e.target.checked ? "1" : "")}
            />
            只看有疑问的手牌
          </label>
          <small>最近1000手中筛选，最多显示100手。</small>
        </div>
      )}
      {error && (
        <div className={s.error} role="alert">
          {error}
          <button onClick={() => void run(load)} disabled={busy}>
            重新连接
          </button>
        </div>
      )}
      {!view && (
        <div className={s.empty}>
          {reviewMode
            ? "完成第一手后，在这里回看你的决定。"
            : loading
              ? "正在读取手牌…"
              : mode === "sng"
                ? "HU SNG · 每方10000筹码 · 每10手升盲 · 无抽水"
                : `每手 ${stackBb} bb · 无抽水`}
        </div>
      )}
      {view && (
        <div className={reviewMode ? s.reviewLayout : s.layout}>
          {reviewMode && (
            <aside className={s.handList} aria-label="手牌列表">
              {hands.map((h) => (
                <button
                  key={h.id}
                  aria-pressed={h.id === hand?.id}
                  onClick={() => {
                    const query = new URLSearchParams(location.search);
                    query.set("hand", h.id);
                    for (const field of ["decision", "report", "resume"])
                      query.delete(field);
                    navigate(`/hands?${query}`);
                  }}
                >
                  第 {h.number} 手
                  <span>
                    {h.complete
                      ? `${h.position ?? ""} · ${h.decisions} 次Hero决策 · ${h.marked} 个疑问`
                      : "未完成"}
                  </span>
                  <small>
                    {h.net === null
                      ? "继续练习后复盘"
                      : h.sng
                        ? `${h.net >= 0 ? "+" : ""}${h.net} 筹码`
                        : `${h.net >= 0 ? "+" : ""}${(h.net / 100).toFixed(h.net % 100 ? 2 : 0)} bb`}
                  </small>
                </button>
              ))}
            </aside>
          )}
          <section className={s.main}>
            {view.sng && (
              <section
                className={s.sngProgress}
                aria-label="SNG 比赛进度"
                aria-live="polite"
              >
                <strong>
                  {view.sng.status === "won"
                    ? "SNG 获胜"
                    : view.sng.status === "lost"
                      ? "SNG 落败"
                      : "HU SNG 进行中"}
                </strong>
                <span>
                  第 {view.sng.level} 级 · 盲注 {view.sng.smallBlind}/
                  {view.sng.bigBlind} 筹码
                </span>
                <span>
                  本场第 {view.session?.handIndex ?? 1} 手 · 已完成{" "}
                  {view.sng.handsPlayed} 手
                </span>
                <span>
                  每10手升盲 · 下一手保留筹码 · 金额中的 bb 按当前大盲换算
                </span>
                <div>
                  {view.stacks.map((stack, seat) => (
                    <span key={seat}>
                      {seat === view.hero ? "Hero" : "Bot"}：{amount(stack)} ·
                      赢手 {view.sng!.wins[seat] ?? 0}
                    </span>
                  ))}
                </div>
                {view.sng.status === "playing" && (
                  <small>
                    {view.complete && view.sng.handsPlayed % 10 === 0
                      ? "下一手升盲"
                      : `距下次升盲还需完成 ${10 - (view.sng.handsPlayed % 10)} 手${!view.complete ? "（含本手）" : ""}`}
                    ；手中筹码不含已投入底池。
                  </small>
                )}
              </section>
            )}
            {feedbackMode && (
              <div className={s.result} aria-label="本手结果">
                <strong>
                  本手结束 · Hero {hand!.payoffs[hand!.hero] >= 0 ? "+" : ""}
                  {amount(hand!.payoffs[hand!.hero])}
                </strong>
                <button onClick={() => navigate(`/hands?hand=${hand!.id}`)}>
                  复盘这手牌
                </button>
                <button
                  className={s.primary}
                  disabled={loading || busy}
                  onClick={() => void run(create)}
                >
                  {nextLabel}
                </button>
                <button
                  aria-expanded={showCompletedTable}
                  onClick={() => setShowCompletedTable(!showCompletedTable)}
                >
                  {showCompletedTable ? "收起牌桌" : "查看本手牌桌"}
                </button>
              </div>
            )}
            {(reviewMode || feedbackMode) && hand?.complete && (
              <AutoReviewPanel
                key={hand.id}
                hand={hand}
                decision={decision}
                selectionBusy={busy || reviewLoading}
                onSelect={(n) => void run(() => selectDecision(n))}
                reportId={reportId}
                onReportChange={(id) => {
                  const query = new URLSearchParams(location.search);
                  query.delete("resume");
                  if (id) query.set("report", id);
                  else query.delete("report");
                  navigate(`${location.pathname}?${query}`, { replace: true });
                }}
                onOpen={openResearch}
                preview={feedbackMode}
              />
            )}
            {(reviewMode || feedbackMode) &&
              hand?.complete &&
              !playback.playing &&
              hand.trainingRevealed && (
                <section
                  className={s.trainingReveal}
                  aria-label="Bot手后实际底牌"
                >
                  <strong>训练秀牌 · 本手Bot实际底牌（含弃牌者）</strong>
                  <div>
                    {hand.trainingRevealed.map((cards, i) =>
                      cards.length === 2 ? (
                        <span key={i}>
                          对手 {i + 1} ·{" "}
                          {
                            (hand.session?.positions ??
                              positions(hand.players))[i]
                          }{" "}
                          <Board cards={cards} small />
                        </span>
                      ) : null,
                    )}
                  </div>
                </section>
              )}
            {reviewMode && hand?.complete && (
              <h2 className={s.replayHeading}>行动前牌桌回放</h2>
            )}
            <div className={s.context}>
              <span>
                第 {view.number} 手 · {streetNames[view.street]}
              </span>
              <span>
                Hero ·{" "}
                {
                  (view.session?.positions ?? positions(view.players))[
                    view.hero
                  ]
                }
              </span>
              {!reviewMode && playback.playing && (
                <strong role="status" aria-live="polite">
                  {playback.thinking !== undefined
                    ? `对手 ${playback.thinking + 1} 正在行动…`
                    : frameText(playback.frame)}
                </strong>
              )}
              {optimistic && (
                <strong role="status" aria-label="行动确认中">
                  已选择{optimistic.label} · 正在确认并等待对手…
                </strong>
              )}
              {snapshot && (
                <button
                  onClick={() => {
                    setSnapshot(undefined);
                    setDecision(undefined);
                  }}
                >
                  返回整手结果
                </button>
              )}
            </div>
            {view.session && (
              <p className={s.opponent}>
                对手：
                {view.session.botId === huReferenceId
                  ? `HU 参考候选 · ${view.session.reference ? referenceScenarioNames[view.session.reference.scenarioId] : "参考场景未记录"} · 翻后原HU策略`
                  : view.session.botId === huSngReferenceId
                    ? "HU 实验 Bot 0.5 · 完整SNG策略尚未完成"
                    : view.session.botId === huPracticalId
                      ? "HU 理论近似"
                      : view.session.botId === huSolverPreviewId
                        ? "HU Solver 研究预览 · 翻后覆盖有限"
                        : view.session.botId === huLegacySngReferenceId
                          ? "HU Bot 0.4 · 历史版本，存在翻前全下应对缺陷"
                          : view.session.botId === "hu-v2.2.2-experimental"
                            ? "HU Bot 2.2.2 · 实验候选"
                            : view.session.botId === "sixmax-reference/0.2"
                              ? "六人 Bot 0.2 · 实验候选"
                              : "基础对手"}{" "}
                · 本会话第 {view.session.handIndex} 手
                {view.session.mode !== "rotate"
                  ? ` · ${view.session.mode === "fixed" ? "指定位置练习" : "随机位置练习"}`
                  : ""}
              </p>
            )}
            {!reviewMode ? (
              <PracticeTable
                view={view}
                hidden={feedbackMode && !showCompletedTable}
                thinking={playback.thinking}
                frame={playback.frame ?? optimistic?.frame}
                frameLabel={
                  playback.frame ? frameText(playback.frame) : optimistic?.label
                }
              />
            ) : (
              <div
                className={s.table}
                hidden={feedbackMode && !showCompletedTable}
                aria-label="当前牌桌"
                data-players={view.players}
              >
                <div className={s.board}>
                  <span>
                    底池 <strong>{amount(view.pot)}</strong>
                  </span>
                  <Board cards={view.board} />
                  {!view.board.length && <span className={s.muted}>翻前</span>}
                </div>
                <div className={s.seats}>
                  {view.stacks.map((stack, i) => (
                    <div
                      key={i}
                      data-seat={i}
                      data-position={
                        (view.session?.positions ?? positions(view.players))[i]
                      }
                      data-hero={i === view.hero}
                      data-dealer={
                        i === (view.session?.dealerSeat ?? view.players - 1)
                      }
                      data-player-id={
                        view.session?.playerIds[i] ?? `legacy-${i}`
                      }
                      style={{
                        gridArea:
                          view.players === 2
                            ? i === view.hero
                              ? "f"
                              : "a"
                            : ["f", "d", "a", "b", "c", "e"][
                                (i - view.hero + view.players) % view.players
                              ],
                      }}
                      className={`${s.seat} ${i === (playback.thinking ?? view.actor) ? s.acting : ""} ${!view.active[i] && !view.complete ? s.folded : ""}`}
                    >
                      <div>
                        <strong>
                          {i === view.hero ? "Hero" : `对手 ${i + 1}`}
                        </strong>
                        <span>
                          {i ===
                            (view.session?.dealerSeat ?? view.players - 1) && (
                            <b className={s.dealer} title="按钮">
                              D
                            </b>
                          )}{" "}
                          {
                            (view.session?.positions ??
                              positions(view.players))[i]
                          }
                        </span>
                      </div>
                      <span>
                        {amount(stack)}
                        {view.bets[i] > 0
                          ? ` · 已投入 ${amount(view.bets[i])}`
                          : ""}
                      </span>
                      {i === view.hero ? (
                        <Board cards={view.heroCards} />
                      ) : view.complete &&
                        view.trainingRevealed?.[i]?.length ? (
                        <span aria-label="Bot手后训练秀牌">
                          <Board cards={view.trainingRevealed[i]} small />
                          训练秀牌
                        </span>
                      ) : view.revealed[i]?.length ? (
                        <Board cards={view.revealed[i]} small />
                      ) : (
                        <span className={s.cardBack}>▧ ▧</span>
                      )}

                      {playback.frame?.actor === i &&
                        playback.frame.kind === "player-acted" &&
                        !!playback.frame.amount && (
                          <i
                            key={playback.frame.id}
                            className={s.chipMove}
                            aria-hidden="true"
                          >
                            ● ●
                          </i>
                        )}
                      <strong className={s.actionCue}>
                        {playback.thinking === i
                          ? "正在行动…"
                          : playback.frame?.actor === i
                            ? frameText(playback.frame)
                            : !view.active[i] && !view.complete
                              ? "已弃牌"
                              : " "}
                      </strong>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {!reviewMode &&
              hand!.solverPause &&
              !hand!.stopped &&
              !playback.playing && (
                <section className={s.actionArea} aria-label="Solver策略已暂停">
                  <strong>Solver 对手已暂停</strong>
                  <p>{solverPauseDescription(hand!.solverPause)}</p>
                  {canRetrySolverPause(hand!.solverPause) && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          playback.cancel(false);
                          setHand(
                            await gameCall<HandView>("game_solver_resume", {
                              handId: hand!.id,
                              handRevision: hand!.revision,
                            }),
                          );
                        })
                      }
                    >
                      重试当前策略
                    </button>
                  )}
                  <button
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        playback.cancel(false);
                        setHand(
                          await gameCall<HandView>("game_solver_stop", {
                            handId: hand!.id,
                            handRevision: hand!.revision,
                          }),
                        );
                      })
                    }
                  >
                    停止本手，不计胜负
                  </button>
                </section>
              )}
            {!reviewMode && hand!.stopped && (
              <section className={s.actionArea} aria-label="本手已停止">
                <strong>本手已停止</strong>
                <p>原行动已保存，没有自动弃牌，也未记录胜负或 EV 损失。</p>
                <button disabled={busy} onClick={() => void run(create)}>
                  按设置开始新练习
                </button>
              </section>
            )}
            {!reviewMode &&
              !hand!.solverPause &&
              !hand!.stopped &&
              (!hand!.complete || playback.playing) && (
                <section className={s.actionArea} aria-label="行动区">
                  <div className={s.actionHeading}>
                    <strong
                      role={busy && !playback.playing ? "status" : undefined}
                      aria-live="polite"
                    >
                      {playback.playing
                        ? "对手动作播放中"
                        : busy
                          ? optimistic
                            ? "行动确认中…"
                            : "正在处理行动…"
                          : "轮到你"}
                      {!playback.playing && !optimistic && callAction
                        ? ` · 待跟注 ${amount(callAction.amount!)}`
                        : ""}
                    </strong>
                    <button
                      disabled={
                        busy ||
                        playback.playing ||
                        hand!.marks.includes(hand!.events.length)
                      }
                      onClick={() =>
                        void run(async () =>
                          setHand(
                            await gameCall<HandView>("game_mark", {
                              handId: hand!.id,
                              decision: hand!.events.length,
                            }),
                          ),
                        )
                      }
                    >
                      {hand!.marks.includes(hand!.events.length)
                        ? "已标记疑问"
                        : "标记疑问"}
                    </button>
                  </div>
                  {syncRequired && (
                    <p role="alert">
                      尚未确认服务器状态，请先
                      <button
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const id = hand!.id,
                              origin = route.current;
                            const saved = await gameCall<HandView>("game_get", {
                              handId: id,
                            });
                            if (mounted.current && route.current === origin) {
                              setHand(saved);
                              setSyncRequired(false);
                            }
                          })
                        }
                      >
                        同步当前手牌
                      </button>
                    </p>
                  )}
                  <div
                    className={s.actions}
                    inert={playback.playing || busy || syncRequired}
                    style={{
                      visibility: playback.playing ? "hidden" : undefined,
                    }}
                  >
                    {hand!.legal
                      .filter((a) => a.kind !== "raise")
                      .map((a) => (
                        <button
                          key={a.kind}
                          disabled={busy}
                          onClick={() => void run(() => act(a))}
                        >
                          {actionName(a.kind)}
                          {a.kind === "call" ? ` ${amount(a.amount!)}` : ""}
                        </button>
                      ))}
                    {raiseAction && (
                      <>
                        {hand?.sng && (
                          <label>
                            下注单位
                            <select
                              aria-label="下注单位"
                              value={raiseInChips ? "chips" : "bb"}
                              onChange={(e) => {
                                setRaiseInChips(e.target.value === "chips");
                                setRaise("");
                              }}
                            >
                              <option value="bb">当前 BB</option>
                              <option value="chips">筹码</option>
                            </select>
                          </label>
                        )}
                        <label>
                          下注/加注至{" "}
                          {hand?.sng && raiseInChips ? "筹码" : "bb"}
                          <input
                            aria-label={
                              hand?.sng && raiseInChips
                                ? "下注/加注至筹码"
                                : "下注/加注至 bb"
                            }
                            type="number"
                            step={hand?.sng && raiseInChips ? "1" : "any"}
                            min={raiseAction.min! / raiseUnit}
                            max={raiseAction.max! / raiseUnit}
                            value={raise}
                            placeholder={String(raiseAction.min! / raiseUnit)}
                            onChange={(e) => setRaise(e.target.value)}
                          />
                        </label>
                        <button
                          className={s.primary}
                          disabled={busy}
                          onClick={() => void run(() => act(raiseAction))}
                        >
                          下注/加注
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => {
                            setRaise(String(raiseAction.max! / raiseUnit));
                          }}
                        >
                          填入全下额
                        </button>
                      </>
                    )}
                  </div>
                </section>
              )}
            {view.complete &&
              !snapshot &&
              !playback.playing &&
              !feedbackMode && (
                <div
                  className={`${s.result} ${s.settlement}`}
                  aria-label="本手结果"
                >
                  <strong>
                    本手结束 · Hero {hand!.payoffs[hand!.hero] >= 0 ? "+" : ""}
                    {amount(hand!.payoffs[hand!.hero])}
                  </strong>
                  <span>已保存 {hand!.events.length} 次行动</span>
                  {!reviewMode && (
                    <>
                      <button
                        disabled={playback.playing || busy}
                        onClick={() => navigate(`/hands?hand=${hand!.id}`)}
                      >
                        复盘这手牌
                      </button>
                      <button
                        className={s.primary}
                        disabled={loading || playback.playing || busy}
                        onClick={() => void run(create)}
                      >
                        {nextLabel}
                      </button>
                    </>
                  )}
                </div>
              )}
            {!!view.botDecisions?.some((d) => d.fallback) && (
              <p role="status" className={s.opponent}>
                {view.session?.botId === huReferenceId &&
                view.botDecisions.filter((d) => d.fallback).at(-1)?.fallback ===
                  "postflop-frozen-core"
                  ? "本手翻后已使用原HU核心，实际执行版本已记录。"
                  : `本手有对手回退：${view.botDecisions.filter((d) => d.fallback).at(-1)?.fallback}。已记录实际执行版本。`}
              </p>
            )}
            {!!view.botDecisions?.length && (
              <details>
                <summary>对手与运行记录</summary>
                <p>所选对手固定版本只决定其行动，不是当前手牌的评分答案。</p>
                {view.botDecisions.map((d) => (
                  <p key={d.sequence}>
                    {d.sequence + 1}号行动 ·{" "}
                    {
                      (view.session?.positions ?? positions(view.players))[
                        d.actor
                      ]
                    }{" "}
                    · {d.executed} · {d.elapsedMs.toFixed(1)}ms
                    {d.fallback ? ` · ${d.fallback}` : ""}
                  </p>
                ))}
              </details>
            )}
            {reviewMode && !hand!.complete && (
              <div className={s.result}>
                <span>
                  {hand!.stopped ? "本手已停止，未计胜负" : "本手尚未完成"}
                </span>
                <button
                  className={s.primary}
                  onClick={() => navigate(`/play?hand=${hand!.id}`)}
                >
                  {hand!.stopped ? "返回练习" : "继续这手牌"}
                </button>
              </div>
            )}
          </section>
          <aside className={s.rail}>
            {reviewMode && hand!.complete ? (
              <>
                <h2>全手行动</h2>
                <div className={s.decisions}>
                  {hand!.events
                    .map((e, sequence) => ({
                      ...e,
                      sequence,
                      marked: hand!.marks.includes(sequence),
                    }))
                    .map((d) => (
                      <button
                        key={d.sequence}
                        aria-pressed={decision === d.sequence}
                        disabled={busy || reviewLoading}
                        onClick={() =>
                          void run(() => selectDecision(d.sequence))
                        }
                      >
                        {d.actor === hand!.hero
                          ? "Hero"
                          : `Bot${hand!.players > 2 ? ` ${d.actor + 1}` : ""}`}{" "}
                        · {streetNames[d.street]} · {actionName(d.kind)}
                        {d.amount ? ` ${amount(d.amount)}` : ""}
                        {d.marked ? " · 有疑问" : ""}
                      </button>
                    ))}
                </div>
                {snapshot && (
                  <button
                    className={s.primary}
                    onClick={() => void run(study)}
                    disabled={busy || reviewLoading}
                  >
                    研究此决策
                  </button>
                )}
                <p className={s.muted}>
                  输赢是本手结果。策略评价需要匹配的范围与分析模型。
                </p>
              </>
            ) : (
              <>
                <details
                  className={s.actionLog}
                  open={logOpen}
                  onToggle={(e) => setLogOpen(e.currentTarget.open)}
                >
                  <summary>
                    行动记录<span>{view.events.length} 个公开行动</span>
                  </summary>
                  <ol className={s.log}>
                    {view.events.map((e, i) => (
                      <li key={i}>
                        <span>
                          {streetNames[e.street]} ·{" "}
                          {
                            (view.session?.positions ??
                              positions(view.players))[e.actor]
                          }
                        </span>
                        <strong>
                          {actionName(e.kind)}
                          {e.amount ? ` ${amount(e.amount)}` : ""}
                        </strong>
                        {view.marks.includes(i) && <small>疑问</small>}
                      </li>
                    ))}
                  </ol>
                </details>
                <details>
                  <summary>练习设置</summary>
                  <p>
                    {view.sng
                      ? "HU SNG 保留剩余筹码，每10手升盲，直至一方筹码归零；无抽水。"
                      : `每手重置到 ${view.stackBb ?? 100} bb；无抽水。`}
                    位置与对手按本会话设置，手后反馈保留你的原始选择。实验候选的整体强度尚未认证。
                  </p>
                </details>
              </>
            )}
          </aside>
        </div>
      )}
      {(!hand || hand.complete || hand.stopped) && !playback.playing && (
        <details className={s.backup}>
          <summary>练习备份</summary>
          <p>备份包含重放所需的完整发牌数据，不用于未见题。</p>
          <button disabled={busy} onClick={() => void run(exportHands)}>
            导出练习
          </button>
          <label>
            导入练习备份
            <input
              type="file"
              accept="application/json,.json"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                void run(async () => {
                  if (file.size > 1000000) throw Error("备份超过1MB");
                  await gameCall("game_import", {
                    backup: JSON.parse(await file.text()),
                  });
                  await load();
                });
                e.target.value = "";
              }}
            />
          </label>
        </details>
      )}
    </main>
  );
}
function frameText(frame?: import("./domain").PublicFrame) {
  if (!frame) return "正在准备动作…";
  if (frame.kind === "player-acted") {
    const action = frame.view.events.at(-1);
    return action
      ? `${actionName(action.kind)}${frame.amount ? ` ${frame.view.sng ? `${frame.amount} 筹码（${(frame.amount / frame.view.sng.bigBlind).toFixed(2)} bb）` : amount(frame.amount)}` : ""}`
      : "行动已提交";
  }
  return (
    (
      {
        "bets-collected": "筹码收进底池",
        "board-dealt": `${streetNames[frame.view.street]}发牌`,
        "cards-tabled": "亮牌",
        "uncalled-returned": "退还未跟注筹码",
        "pot-awarded": "派发底池",
        "hand-closed": "本手结算",
        "hand-started": "开始本手",
        ready: "轮到你",
      } as Record<string, string>
    )[frame.kind] ?? "行动中"
  );
}
function parseAmount(text: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) throw Error("金额最多两位小数");
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

function parseChips(text: string) {
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text)))
    throw Error("筹码金额必须为整数");
  return Number(text);
}
