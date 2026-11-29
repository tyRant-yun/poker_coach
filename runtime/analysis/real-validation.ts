import { z } from "zod";
import { hash } from "../store.ts";
import {
  caseTreeSchema,
  realStateSchema,
  analysisTurnProfileSchema,
} from "../../src/modules/analysis/real-domain.ts";
import type { RuntimeState, Ref } from "../../src/modules/analysis/domain.ts";

export function validateRealState(s: RuntimeState) {
  if (!s.real) return;
  realStateSchema.parse(s.real);
  const fixed = <T extends { ref: Ref }>(
    record: Record<string, T>,
    reference: Ref,
  ) => {
    const value =
      record[`${reference.id}@${reference.version}`] ?? record[reference.id];
    if (!value || value.ref.contentHash !== reference.contentHash)
      throw Error("真实备份固定引用缺失");
    return value;
  };
  for (const [id, view] of Object.entries(s.real.views ?? {})) {
    const solution = fixed(s.real.solutions, view.solution),
      turn =
        solution.queryModel === "native-turn/3" ||
        solution.queryModel === "native-turn-paged/4" ||
        solution.queryModel === "native-flop-paged/5" ||
        solution.queryModel === "native-flop-paged/6" ||
        solution.queryModel === "native-postflop-paged/7";
    if (
      id !== solution.ref.id ||
      (turn ? view.path.length !== 0 : view.turnPath.length !== 0)
    )
      throw Error("浏览上下文固定身份或路径模型不同");
  }
  for (const [id, session] of Object.entries(s.real.research ?? {})) {
    if (Buffer.byteLength(JSON.stringify(session)) > 110000)
      throw Error("研究上下文超过恢复上限");
    if (id !== session.id || session.origin.workspaceId !== s.workspaceId)
      throw Error("研究会话身份或工作区不同");
    const origin = session.origin;
    if (origin.original) {
      const solution = fixed(s.real.solutions, origin.original.solution);
      const spec = fixed(s.real.specs, solution.spec);
      if (
        hash(spec.ref) !== hash(origin.specRef) ||
        hash(spec.situation) !== hash(origin.caseRef)
      )
        throw Error("研究原点固定引用不同");
    }
    for (const view of [
      origin.original,
      session.view,
      session.hypothesis?.view,
    ]) {
      if (!view) continue;
      const solution = fixed(s.real.solutions, view.solution);
      const turn =
        solution.queryModel?.startsWith("native-turn") ||
        solution.queryModel?.startsWith("native-flop") ||
        solution.queryModel === "native-postflop-paged/7";
      if (turn ? view.path.length : view.turnPath.length)
        throw Error("研究路径与模型不同");
    }
    if (
      session.mode === "original" &&
      session.view &&
      hash(session.view.solution) !== hash(origin.original?.solution)
    )
      throw Error("研究原点的固定解被替换");
    const hypothesis = session.hypothesis;
    if (
      session.mode === "hypothesis" &&
      session.view &&
      hash(session.view) !== hash(hypothesis?.view)
    )
      throw Error("假设浏览位置与分支不同");
    if (hypothesis?.caseRef) fixed(s.real.cases, hypothesis.caseRef);
    if (
      hypothesis?.view &&
      hash(
        fixed(
          s.real.specs,
          fixed(s.real.solutions, hypothesis.view.solution).spec,
        ).situation,
      ) !== hash(hypothesis.caseRef)
    )
      throw Error("假设解与输入不同");
    if (hypothesis?.jobId) {
      const job = s.real.jobs[hypothesis.jobId];
      if (
        !job ||
        hash(fixed(s.real.specs, job.spec).situation) !==
          hash(hypothesis.caseRef)
      )
        throw Error("假设作业与输入不同");
    }
  }
  for (const group of [s.real.cases, s.real.specs, s.real.solutions])
    for (const [key, value] of Object.entries(group)) {
      const { ref: reference, ...payload } = value;
      if (
        (key !== reference.id &&
          key !== `${reference.id}@${reference.version}`) ||
        hash(payload) !== reference.contentHash
      )
        throw Error("真实备份身份或内容哈希错误");
    }
  for (const c of Object.values(s.real.cases)) {
    z.object({
      name: z.string(),
      board: z
        .array(z.string())
        .length(
          c.turn
            ? c.turn.kind === "hu-wide-postflop/7"
              ? c.board.length
              : c.turn.kind === "hu-flop/5" || c.turn.kind === "hu-flop/6"
                ? 3
                : 4
            : 5,
        ),
      pot: z.number().int().positive(),
      stack: z.number().int().positive(),
      betPercent: z.string(),
      ranges: z.array(z.unknown()).length(2),
    }).parse(c);
    if (c.tree) caseTreeSchema.parse(c.tree);
    if (c.turn) {
      analysisTurnProfileSchema.parse(c.turn);
      if (
        c.turn.kind === "hu-wide-postflop/7" &&
        ![3, 4].includes(c.board.length)
      )
        throw Error("宽范围翻后模型公共牌不匹配");
      if (c.tree) throw Error("转牌与河牌树模型不能同时存在");
    }
    c.ranges.forEach((r) => fixed(s.ranges, r));
  }
  for (const spec of Object.values(s.real.specs)) {
    fixed(s.real.cases, spec.situation);
    spec.ranges.forEach((r) => fixed(s.ranges, r));
    const a = fixed(s.artifacts, spec.input);
    if (a.hash !== spec.inputHash) throw Error("真实规格输入摘要错误");
  }
  for (const j of Object.values(s.real.jobs)) {
    z.enum([
      "queued",
      "running",
      "postprocessing",
      "cancel_requested",
      "cancelled",
      "completed",
      "failed",
      "interrupted",
    ]).parse(j.status);
    fixed(s.real.specs, j.spec);
    if (j.result) fixed(s.real.solutions, j.result);
    if (j.status === "completed" && !j.result)
      throw Error("完成作业缺少真实解");
  }
  for (const solution of Object.values(s.real.solutions)) {
    fixed(s.real.specs, solution.spec);
    if (
      solution.dataKind !== "engine-computed" ||
      (solution.queryModel === "native-paged/2" ||
      solution.queryModel === "native-turn/3" ||
      solution.queryModel === "native-turn-paged/4" ||
      solution.queryModel === "native-flop-paged/5" ||
      solution.queryModel === "native-flop-paged/6" ||
      solution.queryModel === "native-postflop-paged/7"
        ? solution.nodes.length !== 0
        : solution.queryModel !== undefined || solution.nodes.length !== 6) ||
      solution.engineCommit !== "9d1509fe5077d019825f833eed04b16d342dfda1"
    )
      throw Error("真实解能力或版本不匹配");
    for (const r of [
      solution.native,
      solution.summary,
      ...solution.nodes.map((n) => n.artifact),
    ])
      fixed(s.artifacts, r);
  }
}
