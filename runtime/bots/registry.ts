import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { createInterface } from "node:readline";
import { botRequestSchema, botReplySchema } from "../../contracts/bot.ts";
import type { BotRequest, BotReply } from "../../contracts/bot.ts";
import { baselineAction } from "./baseline.ts";
import { hash } from "../store.ts";
import {
  huReferenceId,
  huSngReferenceId,
  huLegacySngReferenceId,
  isReferenceBot,
  type ReferenceIdentity,
} from "../../src/modules/play/seating.ts";
import {
  referenceProvider,
  referenceWorkerPath,
  referenceCatalog,
  verifyReferencePackage,
} from "./hu-reference-package.ts";
import {
  sixmaxId,
  sixmaxAdapterDir,
  sixmaxPackageDir,
  verifySixmaxPackage,
} from "./sixmax-package.ts";
const packageDir = resolve(".data/bots/hu-v2.2.2-m1");
const source = JSON.parse(
  readFileSync(resolve("engines/bot/source.json"), "utf8"),
) as {
  sourceArchiveSha256: string;
  files: Record<string, string>;
};
const python = () =>
  process.env.RIVERLINE_BOT_PYTHON ??
  resolve(
    process.platform === "win32"
      ? ".venv-bot/Scripts/python.exe"
      : ".venv-bot/bin/python",
  );
export function botCatalog() {
  let available = false;
  try {
    const m = JSON.parse(
      readFileSync(join(packageDir, "manifest.json"), "utf8"),
    );
    available =
      existsSync(python()) &&
      m.sourceArchiveSha256 === source.sourceArchiveSha256 &&
      hash(m.files) === hash(source.files) &&
      Object.entries(source.files).every(
        ([p, h]) =>
          /^hu_bot\/[a-z0-9_]+\.py$/.test(p) &&
          hash(readFileSync(join(packageDir, p))) === h,
      );
  } catch {}
  let sixmaxAvailable = false;
  try {
    verifySixmaxPackage();
    sixmaxAvailable = existsSync(python());
  } catch {
    /* A damaged bundle is unavailable before any strategy executes. */
  }
  return [
    {
      id: "baseline-heuristic/1",
      name: "基础对手",
      version: "1",
      tableSizes: [2, 6],
      available: true,
      status: "heuristic",
      description: "轻量启发式；没有GTO或强度证明",
    },
    {
      id: "hu-v2.2.2-experimental",
      name: "HU Bot 2.2.2",
      version: "2.2.2-final-r9",
      tableSizes: [2],
      available,
      status: "experimental",
      description: available
        ? "固定本地候选；局部行为有验证，整体强度未证明"
        : "运行 npm run bot:setup 安装固定本地候选",
    },
    {
      id: huReferenceId,
      name: "HU 范围参考 Bot",
      version: "0.1.0",
      tableSizes: [2],
      available:
        existsSync(python()) && referenceCatalog().some((s) => s.available),
      status: "experimental",
      description: "固定100BB翻前蓝图；翻后复用原HU 2.2.2策略",
      scenarios: referenceCatalog(),
    },
    {
      id: huLegacySngReferenceId,
      name: "HU 数据增强 Bot 0.4 · 历史版本",
      version: "0.4.0",
      tableSizes: [2],
      available:
        existsSync(python()) &&
        referenceCatalog(huLegacySngReferenceId).some((s) => s.available),
      status: "experimental",
      description: "历史版本保留；存在部分翻前全下应对缺陷，新场次请用0.5",
      scenarios: referenceCatalog(huLegacySngReferenceId),
    },
    {
      id: huSngReferenceId,
      name: "HU 实验 Bot · 固定翻前表与启发式续街",
      version: "0.5.0",
      tableSizes: [2],
      available:
        existsSync(python()) &&
        referenceCatalog(huSngReferenceId).some((s) => s.available),
      status: "experimental",
      description: "匹配的100BB翻前固定表；深度变化、离树及翻后采用旧启发式，完整SNG策略未完成",
      scenarios: referenceCatalog(huSngReferenceId),
    },
    {
      id: sixmaxId,
      name: "六人 Bot 0.2",
      version: "0.2.0",
      tableSizes: [6],
      available: sixmaxAvailable,
      status: "experimental",
      description: sixmaxAvailable
        ? "100BB无抽水；固定基础对手门通过，整体强度未认证"
        : "六人Bot包或Python运行环境未就绪",
    },
  ];
}
export class HuWorker {
  constructor(
    private command?: { binary: string; args: string[] },
    private provider:
      | "hu-v2.2.2-experimental"
      | typeof sixmaxId
      | typeof huReferenceId
      | typeof huLegacySngReferenceId
      | typeof huSngReferenceId = "hu-v2.2.2-experimental",
    private reference?: ReferenceIdentity,
  ) {}
  private child?: ChildProcessWithoutNullStreams;
  private ready?: Promise<void>;
  private pending?: {
    id: string;
    resolve: (r: BotReply) => void;
    reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  };
  async start() {
    if (this.ready) return this.ready;
    if (!botCatalog().find((b) => b.id === this.provider)?.available)
      throw Error("Bot发行包未安装或校验失败");
    const child = spawn(
      this.command?.binary ?? python(),
      this.command?.args ??
        (isReferenceBot(this.provider)
          ? [
              "-B",
              "-u",
              referenceWorkerPath(this.reference!),
              "--package",
              verifyReferencePackage(this.reference!),
              "--manifest-sha256",
              this.reference!.manifestSha256,
            ]
          : this.provider === sixmaxId
            ? [
                "-B",
                "-u",
                join(sixmaxAdapterDir, "worker.py"),
                sixmaxPackageDir,
              ]
            : ["-u", "engines/bot/worker.py", packageDir]),
      {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, PYTHONUTF8: "1" },
      },
    );
    this.child = child;
    this.ready = new Promise((yes, no) => {
      const timer = setTimeout(() => {
        no(Error("Bot预热超时"));
        this.close();
      }, 5000);
      let frameBytes = 0;
      child.stdout.on("data", (bytes: Buffer) => {
        if (this.child !== child) return;
        for (const byte of bytes) {
          frameBytes = byte === 10 ? 0 : frameBytes + 1;
          if (frameBytes > 16384) {
            no(Error("Bot响应流超限"));
            this.close();
            break;
          }
        }
      });
      createInterface({ input: child.stdout }).on("line", (line) => {
        if (this.child !== child) return;
        try {
          if (Buffer.byteLength(line) > 16384) throw Error("Bot响应超限");
          const r = JSON.parse(line);
          if (r.ready === true) {
            if (
              !["riverline-bot/1", "riverline-bot/2"].includes(r.contract) ||
              r.source !== this.provider ||
              (this.provider !== "hu-v2.2.2-experimental" &&
                r.contract !== "riverline-bot/2") ||
              (isReferenceBot(this.provider) &&
                (!this.reference ||
                  r.testOnly !== false ||
                  r.scenarioId !== this.reference.scenarioId ||
                  r.treeHash !== this.reference.treeHash ||
                  r.sourceSha256 !== this.reference.sourceSha256 ||
                  r.blueprintSha256 !== this.reference.blueprintSha256))
            )
              throw Error("Bot预热合同或来源不符");
            clearTimeout(timer);
            yes();
            return;
          }
          const p = this.pending;
          if (!p) return;
          if (!r.ok) {
            if (r.requestId !== undefined && r.requestId !== p.id)
              throw Error("Bot错误身份不匹配");
            clearTimeout(p.timer);
            this.pending = undefined;
            p.reject(Error(r.error));
            return;
          }
          const result = botReplySchema.parse(r.reply);
          if (result.requestId !== p.id || result.source !== this.provider)
            throw Error("Bot响应身份或来源不匹配");
          if ("policy" in result) {
            const ref = this.reference!;
            if (
              result.policy.blueprintId !== ref.scenarioId ||
              result.policy.blueprintSha256 !== ref.blueprintSha256 ||
              result.policy.treeHash !== ref.treeHash ||
              result.policy.sourceSha256 !== ref.sourceSha256 ||
              (result.fallback === null
                ? result.switchPoint !== null ||
                  result.policy.origin !== "cfr-preflop" ||
                  result.policy.nodeOffset === null
                : !result.switchPoint ||
                  result.switchPoint.reason !== result.fallback)
            )
              throw Error("参考Bot策略身份不符");
          }
          clearTimeout(p.timer);
          this.pending = undefined;
          p.resolve(result);
        } catch (e) {
          no(e);
          if (this.pending) {
            clearTimeout(this.pending.timer);
            this.pending.reject(e as Error);
            this.pending = undefined;
          }
          this.close();
        }
      });
      const fail = () => {
        clearTimeout(timer);
        no(Error("Bot进程中断"));
        if (this.child === child) {
          this.pending?.reject(Error("Bot进程中断"));
          if (this.pending) clearTimeout(this.pending.timer);
          this.pending = undefined;
          this.child = undefined;
          this.ready = undefined;
        }
      };
      child.on("error", fail);
      child.on("close", fail);
      child.stdin.on("error", fail);
      child.stderr.on("data", () => {});
    });
    return this.ready;
  }
  async decide(request: BotRequest) {
    await this.start();
    if (this.pending) throw Error("Bot决策槽繁忙");
    return new Promise<BotReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = undefined;
        reject(Error("Bot本地截止超时"));
        this.close();
      }, request.budgetMs + 100);
      this.pending = { id: request.requestId, resolve, reject, timer };
      this.child!.stdin.write(JSON.stringify(request) + "\n");
    });
  }
  close() {
    this.pending?.reject(Error("Bot进程关闭"));
    if (this.pending) clearTimeout(this.pending.timer);
    this.pending = undefined;
    if (
      isReferenceBot(this.provider) &&
      this.child?.pid &&
      process.platform === "win32"
    )
      spawn("taskkill", ["/PID", String(this.child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      }).on("error", () => {});
    else this.child?.kill();
    this.child = undefined;
    this.ready = undefined;
  }
}
export class SixmaxWorker extends HuWorker {
  constructor(command?: { binary: string; args: string[] }) {
    super(command, sixmaxId);
  }
}
export class BotRegistry {
  private references = new Map<string, HuWorker>();
  constructor(
    private hu: Pick<HuWorker, "start" | "decide" | "close"> = new HuWorker(),
    private sixmax: Pick<
      HuWorker,
      "start" | "decide" | "close"
    > = new SixmaxWorker(),
  ) {}
  private referenceWorker(ref?: ReferenceIdentity) {
    if (!ref) throw Error("缺少固定参考场景");
    verifyReferencePackage(ref);
    let worker = this.references.get(ref.manifestSha256);
    if (!worker) {
      worker = new HuWorker(undefined, referenceProvider(ref), ref);
      this.references.set(ref.manifestSha256, worker);
    }
    return worker;
  }
  async warm(id: string, reference?: ReferenceIdentity) {
    if (isReferenceBot(id)) await this.referenceWorker(reference).start();
    if (id === "hu-v2.2.2-experimental") await this.hu.start();
    if (id === sixmaxId) await this.sixmax.start();
  }
  async decide(id: string, raw: BotRequest, reference?: ReferenceIdentity) {
    const input = botRequestSchema.parse(raw),
      start = performance.now();
    if (id === "baseline-heuristic/1")
      return {
        action: baselineAction(input),
        executed: id,
        elapsedMs: performance.now() - start,
      };
    try {
      if (
        (id === "hu-v2.2.2-experimental" && input.originPlayers !== 2) ||
        (id === huReferenceId &&
          (input.originPlayers !== 2 ||
            input.contract !== "riverline-bot/2" ||
            input.startingStacks?.some((s) => s !== 10000))) ||
        (id === sixmaxId &&
          (input.originPlayers !== 6 ||
            input.contract !== "riverline-bot/2" ||
            input.startingStacks?.some((s) => s !== 10000))) ||
        ![
          "hu-v2.2.2-experimental",
          sixmaxId,
          huReferenceId,
          huSngReferenceId,
          huLegacySngReferenceId,
        ].includes(id)
      )
        throw Error("不支持的Bot桌型或深度");
      const result = await (
        isReferenceBot(id)
          ? this.referenceWorker(reference)
          : id === sixmaxId
            ? this.sixmax
            : this.hu
      ).decide(input);
      if (
        result.requestId !== input.requestId ||
        result.source !== id ||
        result.handId !== input.handId ||
        result.revision !== input.revision ||
        result.sequence !== input.sequence
      )
        throw Error("Bot结果已过期");
      if (
        "policy" in result &&
        result.fallback !== null &&
        (result.policy.origin === "cfr-preflop" ||
          !result.switchPoint ||
          result.switchPoint.sequence > input.sequence ||
          result.switchPoint.street > input.street)
      )
        throw Error("参考Bot回退身份不符");
      const legal = input.legal.find((a) => a.kind === result.action.kind);
      if (
        !legal ||
        (result.action.kind === "raise" &&
          (result.action.amount === undefined ||
            result.action.amount < legal.min! ||
            result.action.amount > legal.max!))
      )
        throw Error("Bot输出非法动作");
      return {
        action: result.action,
        executed: result.source,
        elapsedMs: performance.now() - start,
        ...("policy" in result
          ? {
              audit: {
                origin: result.policy.origin,
                coreFallback: result.policy.coreFallback,
                guardStatus:
                  "guard" in result ? result.guard.status : undefined,
              },
            }
          : {}),
        ...(result.fallback ? { fallback: result.fallback.slice(0, 120) } : {}),
      };
    } catch (e) {
      const safe =
        input.legal.find((a) => a.kind === "check") ??
        input.legal.find((a) => a.kind === "fold") ??
        input.legal.find((a) => a.kind === "call") ??
        input.legal[0];
      return {
        action: {
          kind: safe.kind,
          ...(safe.kind === "raise" ? { amount: safe.min } : {}),
        },
        executed: "legal-safe/1",
        elapsedMs: performance.now() - start,
        fallback: (e instanceof Error ? e.message : String(e)).slice(0, 120),
      };
    }
  }
  close() {
    this.hu.close();
    this.sixmax.close();
    for (const worker of this.references.values()) worker.close();
    this.references.clear();
  }
}
