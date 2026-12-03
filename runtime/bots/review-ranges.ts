import { spawn } from "node:child_process";
import {
  readFileSync,
  mkdtempSync,
  mkdirSync,
  copyFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, relative, isAbsolute } from "node:path";
import type { BotRequest } from "../../contracts/bot.ts";
import { botRequestSchema } from "../../contracts/bot.ts";
import { baselineAction } from "./baseline.ts";
import { botCatalog } from "./registry.ts";
import { huReferenceId } from "../../src/modules/play/seating.ts";
import { hash } from "../store.ts";
import { validateRangeSnapshots } from "./range-snapshots.ts";
import type {
  BotRangeEvidence,
  BotRangeSnapshot,
} from "../../src/modules/play/review.ts";
export type BotRangeContext = {
  provider: string;
  opponent: number;
  deadCards: string[];
  maxSeconds: number;
  observations: {
    request: Omit<BotRequest, "ownCards">;
    action: { kind: string; amount?: number };
    executed: string;
    fallback?: string;
  }[];
};
export type BotRangeResult = BotRangeEvidence & {
  weights?: Record<string, number>;
};
const same = (
  a: { kind: string; amount?: number },
  b: { kind: string; amount?: number },
) => a.kind === b.kind && (a.kind !== "raise" || a.amount === b.amount);
export async function replayBotRange(
  context: BotRangeContext,
  cancelled: () => boolean = () => false,
): Promise<BotRangeResult> {
  const { provider, deadCards, observations } = context;
  if (cancelled())
    return { provider, status: "unavailable", reason: "Bot范围重建已取消" };
  if (
    observations.some(
      (o) =>
        o.executed !== provider || (o.fallback && o.fallback !== "size_capped"),
    )
  )
    return {
      provider,
      status: "unavailable",
      reason: "历史执行版本或回退与所选策略不一致",
    };
  if (provider === "baseline-heuristic/1") {
    const deck = [..."23456789TJQKA"].flatMap((r) =>
      [..."cdhs"].map((s) => r + s),
    );
    let weights: Record<string, number> = {};
    for (let a = 0; a < deck.length; a++)
      for (let b = a + 1; b < deck.length; b++) weights[deck[a] + deck[b]] = 1;
    const compatible = (combo: string, board: string[]) =>
      !board.includes(combo.slice(0, 2)) && !board.includes(combo.slice(2));
    const candidateCount = Object.keys(weights).filter((c) =>
        compatible(c, deadCards),
      ).length,
      steps: NonNullable<BotRangeEvidence["steps"]> = [];
    const snapshots: BotRangeSnapshot[] = [
      { kind: "prior", street: 0, board: [], combos: Object.keys(weights) },
    ];
    let currentBoard: string[] = [];
    const filterBoard = (board: string[], sequence?: number) => {
      if (JSON.stringify(currentBoard) === JSON.stringify(board)) return;
      if (
        currentBoard.some((c, i) => board[i] !== c) ||
        board.some((c, i) => deadCards[i] !== c)
      )
        throw Error("公开牌前缀不一致");
      weights = Object.fromEntries(
        Object.entries(weights).filter(([c]) => compatible(c, board)),
      );
      currentBoard = [...board];
      snapshots.push({
        kind: "board",
        sequence,
        street: board.length === 0 ? 0 : board.length - 2,
        board: [...board],
        combos: Object.keys(weights),
      });
    };
    for (const o of observations) {
      if (cancelled()) throw Error("Bot范围重建已取消");
      filterBoard(o.request.board, o.request.sequence);
      const first = Object.keys(weights)[0];
      if (!first)
        return {
          provider,
          status: "unavailable",
          reason: "该公开路径在固定Bot策略下零到达",
        };
      const template = botRequestSchema.parse({
        ...o.request,
        ownCards: [first.slice(0, 2), first.slice(2)],
      });
      weights = Object.fromEntries(
        Object.entries(weights).filter(([combo]) =>
          same(
            baselineAction({
              ...template,
              ownCards: [combo.slice(0, 2), combo.slice(2)],
            }),
            o.action,
          ),
        ),
      );
      steps.push({
        sequence: o.request.sequence,
        street: o.request.street,
        candidateCount: Object.keys(weights).filter((c) =>
          compatible(c, deadCards),
        ).length,
      });
      snapshots.push({
        kind: "action",
        sequence: o.request.sequence,
        street: o.request.street,
        board: [...currentBoard],
        combos: Object.keys(weights),
      });
    }
    filterBoard(deadCards);
    return Object.keys(weights).length
      ? {
          provider,
          status: "available",
          weights,
          snapshots,
          candidateCount,
          positiveCombos: Object.keys(weights).length,
          steps,
          sourceHash: hash(readFileSync(resolve("runtime/bots/baseline.ts"))),
          rangeHash: hash(weights),
          method: observations.length
            ? "deterministic-policy-replay"
            : "uniform-prior-no-own-actions",
        }
      : {
          provider,
          status: "unavailable",
          reason: "该公开路径在固定Bot策略下零到达",
        };
  }
  if (!botCatalog().some((b) => b.id === provider && b.available))
    return {
      provider,
      status: "unavailable",
      reason: "当手固定Bot策略包未安装或校验失败",
    };
  if (provider === huReferenceId)
    return {
      provider,
      status: "unavailable",
      reason: "该参考候选的手后范围接入尚未完成，当前不计算Bot条件行动EV",
    };
  // Verify before copying, then import only the pinned sources into a clean directory.
  // The live HU installation may contain legitimate bytecode caches; leave it intact.
  const directory = mkdtempSync(join(tmpdir(), "riverline-bot-review-"));
  try {
    const lock = JSON.parse(
      readFileSync(resolve("components.lock.json"), "utf8"),
    );
    const adapter = lock.components.bot.files.find(
      (f: { productPath: string }) =>
        f.productPath === "engines/bot/review_ranges.py",
    );
    if (
      !adapter ||
      hash(readFileSync(resolve(adapter.productPath))) !== adapter.sha256
    )
      throw Error("手后范围适配器指纹不匹配");
    const source = JSON.parse(
      readFileSync(resolve("engines/bot/source.json"), "utf8"),
    );
    const hu = join(directory, "hu");
    mkdirSync(join(hu, "hu_bot"), { recursive: true });
    const original = resolve(".data/bots/hu-v2.2.2-m1");
    if (provider === "hu-v2.2.2-experimental") {
      for (const [file, digest] of Object.entries(source.files)) {
        const bytes = readFileSync(join(original, file));
        if (hash(bytes) !== digest) throw Error("HU策略原件校验失败");
        copyFileSync(join(original, file), join(hu, file));
      }
      copyFileSync(join(original, "manifest.json"), join(hu, "manifest.json"));
    }
    const python =
      process.env.RIVERLINE_BOT_PYTHON ??
      resolve(
        process.platform === "win32"
          ? ".venv-bot/Scripts/python.exe"
          : ".venv-bot/bin/python",
      );
    const raw = await new Promise<Record<string, unknown>>(
      (resolveResult, reject) => {
        const child = spawn(
          python,
          [
            "-B",
            resolve("engines/bot/review_ranges.py"),
            "--replay-child",
            "--hu-package",
            hu,
            "--sixmax-package",
            resolve("engines/bot-sixmax/package"),
          ],
          { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
        );
        let out = "",
          error = "";
        let settled = false;
        const finish = (failure?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          clearInterval(watch);
          if (failure) {
            child.kill();
            reject(failure);
          } else {
            try {
              resolveResult(JSON.parse(out));
            } catch {
              reject(Error("Bot范围回复无效"));
            }
          }
        };
        const timer = setTimeout(
          () => finish(Error("Bot范围重建超时；未使用部分范围")),
          35000,
        );
        const watch = setInterval(() => {
          if (cancelled()) finish(Error("Bot范围重建已取消"));
        }, 100);
        child.stdout.on("data", (bytes) => {
          out += bytes.toString();
          if (out.length > 2_000_000) finish(Error("Bot范围回复超过上限"));
        });
        child.stderr.on("data", (bytes) => {
          error = (error + bytes.toString()).slice(-1000);
        });
        child.on("error", (e) => finish(e));
        child.on("close", (code) =>
          finish(
            code ? Error(`Bot范围进程失败：${error.slice(-250)}`) : undefined,
          ),
        );
        child.stdin.on("error", () => {});
        const { opponent: _opponent, ...wire } = context;
        child.stdin.end(JSON.stringify(wire) + "\n");
      },
    );
    if (cancelled())
      return { provider, status: "unavailable", reason: "Bot范围重建已取消" };
    if (raw.status !== "available")
      return {
        provider,
        status: "unavailable",
        reason: String(raw.reason ?? "Bot范围不可用"),
      };
    const weights = raw.weights as Record<string, number>;
    if (
      !weights ||
      Object.entries(weights).some(
        ([c, w]) =>
          !/^(?:[2-9TJQKA][cdhs]){2}$/.test(c) ||
          c.slice(0, 2) === c.slice(2) ||
          deadCards.includes(c.slice(0, 2)) ||
          deadCards.includes(c.slice(2)) ||
          w !== 1,
      ) ||
      !Object.keys(weights).length
    )
      throw Error("Bot范围组合或权重无效");
    return {
      ...raw,
      provider,
      status: "available",
      weights,
      snapshots: validateRangeSnapshots(
        raw.snapshots,
        deadCards,
        observations,
        weights,
      ),
      positiveCombos: Object.keys(weights).length,
      rangeHash: hash(weights),
    } as BotRangeResult;
  } catch (error) {
    return {
      provider,
      status: "unavailable",
      reason: (error as Error).message,
    };
  } finally {
    const delta = relative(resolve(tmpdir()), resolve(directory));
    if (
      isAbsolute(delta) ||
      delta.startsWith("..") ||
      !delta.startsWith("riverline-bot-review-")
    )
      throw Error("临时范围目录边界校验失败");
    rmSync(directory, { recursive: true, force: true });
  }
}
