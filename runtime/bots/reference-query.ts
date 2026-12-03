import { spawn } from "node:child_process";
import { resolve } from "node:path";
import type { ReferenceIdentity } from "../../src/modules/play/seating.ts";
import {
  referenceProvider,
  referenceWorkerPath,
  verifyReferencePackage,
} from "./hu-reference-package.ts";

/** Offline only. A separate process prevents query answers entering live decision workers. */
export async function queryReference(
  identity: ReferenceIdentity,
  query: unknown,
  cancelled: () => boolean = () => false,
  maxSeconds = 30,
): Promise<any> {
  const directory = verifyReferencePackage(identity);
  const body = JSON.stringify(query) + "\n";
  if (Buffer.byteLength(body) > 65536)
    throw Error("手后公开查询超出64KiB请求上限");
  const python =
    process.env.RIVERLINE_BOT_PYTHON ??
    resolve(
      process.platform === "win32"
        ? ".venv-bot/Scripts/python.exe"
        : ".venv-bot/bin/python",
    );
  return new Promise((yes, no) => {
    const child = spawn(
      python,
      [
        "-B",
        "-u",
        referenceWorkerPath(identity),
        "--package",
        directory,
        "--manifest-sha256",
        identity.manifestSha256,
        "--query",
      ],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
    );
    let out = "",
      err = "",
      settled = false;
    const finish = (error?: Error, value?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(watch);
      child.kill();
      error ? no(error) : yes(value);
    };
    const timer = setTimeout(
      () => finish(Error("参考Bot手后查询超时，未使用部分范围")),
      Math.min(180, maxSeconds) * 1000,
    );
    const watch = setInterval(() => {
      if (cancelled()) finish(Error("参考Bot手后查询已取消"));
    }, 50);
    child.stdout.on("data", (bytes) => {
      out += bytes.toString();
      if (Buffer.byteLength(out) > 16 * 1024 * 1024)
        finish(Error("参考Bot手后回复超出16MiB"));
    });
    child.stderr.on("data", (bytes) => {
      err = (err + bytes.toString()).slice(-1000);
    });
    child.on("error", (e) => finish(e));
    child.stdin.on("error", (e) => finish(e));
    child.on("close", (code) => {
      if (settled) return;
      try {
        if (code) throw Error("参考Bot手后进程失败：" + err);
        const lines = out
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
        if (
          lines.length !== 2 ||
          lines[0].ready !== true ||
          lines[0].source !== referenceProvider(identity) ||
          lines[0].treeHash !== identity.treeHash ||
          lines[0].blueprintSha256 !== identity.blueprintSha256 ||
          lines[0].sourceSha256 !== identity.sourceSha256
        )
          throw Error("参考Bot手后来源身份不符");
        if (!lines[1].ok) throw Error(lines[1].error ?? "参考Bot手后查询失败");
        finish(undefined, lines[1].result);
      } catch (e) {
        finish(e as Error);
      }
    });
    child.stdin.end(body);
  });
}
