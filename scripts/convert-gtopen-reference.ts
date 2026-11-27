import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { handClasses } from "../src/modules/study/domain.ts";
import {
  validateStrategyPack,
  type StrategyPack,
} from "../src/modules/play/strategy.ts";

const commit = "b589576b2ee19b9ca7ed188d25571c5e49e6a805";
const modelSha =
  "59e53db4909e8c13777f891d3c4de3d2faf0157b7158d564a1776b55ee8d9658";
const equitySha =
  "78b4656ddace5efdb84c77811e9e7891982fb9180d9909a770e7ca4a28fd27ad";
const realizationSha =
  "3f3040ca917930fafa0c9ab8982c44d31513321f3e63d44f39b3d2157673bf18";
const sha = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
type Action = { kind: string; to: number; freq: number };
export type RawGtopen = {
  schema: string;
  upstreamCommit: string;
  modelGrade: string;
  leafBookkeeping: { pin: string; sum: string; blocking: boolean };
  leafStats: { terminals: number; nonzeroCorrections: number };
  evsBb: number[];
  config: {
    positions: string[];
    posts: number[];
    stack: number;
    rake_pct: number;
    ante: number;
    bb_ante: number;
    card_removal: boolean;
    realization: string;
    leaf_net: string;
    max_raises: number;
    limp: boolean;
    add_allin: boolean;
    [key: string]: unknown;
  };
  iteration: number;
  classes: string[];
  gapsBb: number[];
  trajectory: { iteration: number; leafDriftPotFraction: number }[];
  nodes: {
    path: number[];
    physicalBranchProbability: number;
    actionEvBb: (number | null)[][] | null;
    view: {
      kind: string;
      actor: number;
      actions: Action[];
      strategy: number[] | null;
      history: { chosen: number | null; actions: Action[] }[];
    };
  }[];
};
type Provenance = {
  originalSha256: string;
  modelSha256: string;
  equitySha256: string;
  exporterSha256: string;
  realizationSha256: string;
};

/** Preset gates are independent of a run's result. Failing runs remain candidates. */
export function convertGtopen(
  raw: RawGtopen,
  provenance: Provenance,
): StrategyPack {
  const config = raw.config;
  if (
    raw.schema !== "riverline-gtopen-raw/2" ||
    raw.upstreamCommit !== commit ||
    raw.modelGrade !== "approximate-leafnet-class-model"
  )
    throw Error("未固定的 Solver 来源或原件版本");
  if (
    raw.leafBookkeeping?.pin !== "exact" ||
    raw.leafBookkeeping.sum !== "dealt" ||
    raw.leafBookkeeping.blocking !== false ||
    !(raw.leafStats?.nonzeroCorrections > 0) ||
    !(raw.leafStats.terminals > 0)
  )
    throw Error("缺少实际学习模型或无抽水总值约束");
  if (
    provenance.modelSha256 !== modelSha ||
    provenance.equitySha256 !== equitySha ||
    provenance.realizationSha256 !== realizationSha
  )
    throw Error("模型/权益原件摘要与固定来源不符");
  if (
    JSON.stringify(config.positions) !== '["SB","BB"]' ||
    JSON.stringify(config.posts) !== "[0.5,1]" ||
    ![100, 50, 30, 20].includes(config.stack) ||
    config.rake_pct !== 0 ||
    config.ante !== 0 ||
    (config.bb_ante ?? 0) !== 0 ||
    !config.card_removal ||
    config.realization !== "leafnet" ||
    config.leaf_net !== "v4" ||
    config.max_raises < 5 ||
    !config.limp ||
    !config.add_allin
  )
    throw Error("规则或模型不匹配");
  if (
    raw.classes.length !== 169 ||
    new Set(raw.classes).size !== 169 ||
    raw.classes.some((c) => !handClasses.some((h) => h.label === c))
  )
    throw Error("169 类映射无效");
  if (
    raw.gapsBb.length !== 2 ||
    raw.gapsBb.some((g) => !Number.isFinite(g) || g < 0)
  )
    throw Error("收敛记录无效");
  const drift = raw.trajectory.at(-1);
  if (
    !drift ||
    drift.iteration !== raw.iteration ||
    !Number.isFinite(drift.leafDriftPotFraction) ||
    drift.leafDriftPotFraction < 0
  )
    throw Error("缺少最终叶子漂移测量");
  const gap = raw.gapsBb.reduce((a, b) => a + b, 0),
    targetGap = 0.02,
    maxDrift = 0.001;
  if (raw.evsBb.length !== 2 || raw.evsBb.some((v) => !Number.isFinite(v)))
    throw Error("缺少零和账本核验");
  const residual = Math.abs(raw.evsBb[0] + raw.evsBb[1]),
    maxResidual = 0.0001;
  const tailDrift = Math.max(
    ...raw.trajectory.slice(-3).map((d) => d.leafDriftPotFraction),
  );
  const converged =
    gap <= targetGap && tailDrift <= maxDrift && residual <= maxResidual;
  const classes = new Map(handClasses.map((c) => [c.label, c.combos]));
  const ranges = Object.fromEntries(
    handClasses.flatMap((c) => c.combos).map((c) => [c, 1]),
  );
  const byPath = new Map(raw.nodes.map((n) => [JSON.stringify(n.path), n]));
  if (byPath.size !== raw.nodes.length) throw Error("重复原件路径");
  const root = byPath.get("[]");
  if (!root?.view.strategy || !root.actionEvBb || root.view.actor !== 0)
    throw Error("缺少根节点行动价值核验");
  let rootValue = 0;
  for (let h = 0; h < 169; h++) {
    const mass = classes.get(raw.classes[h])!.length / 1326;
    for (let a = 0; a < root.view.actions.length; a++) {
      const value = root.actionEvBb[a]?.[h];
      if (value === undefined || value === null || !Number.isFinite(value))
        throw Error("根节点行动价值缺失");
      rootValue += mass * root.view.strategy[a * 169 + h] * value;
    }
  }
  if (Math.abs(rootValue - 0.5 - raw.evsBb[0]) > 0.0001)
    throw Error("根节点行动EV与平均策略价值口径不一致");
  const action = (
    actor: number,
    a: Action,
  ): StrategyPack["nodes"][number]["actions"][number] => {
    if (actor !== 0 && actor !== 1) throw Error("行动者不符");
    const position = actor === 0 ? ("BTN/SB" as const) : ("BB" as const);
    if (a.kind === "raise" || a.kind === "jam") {
      const amount = Math.round(a.to * 100);
      if (Math.abs(amount - a.to * 100) > 1e-6)
        throw Error("原件尺寸不能精确表示为centibb");
      return { position, kind: "raise", amount };
    }
    if (!["check", "call", "fold"].includes(a.kind))
      throw Error("未知原件行动");
    return { position, kind: a.kind as "check" | "call" | "fold" };
  };
  const nodes = raw.nodes.map((n) => {
    const view = n.view,
      actions = view.actions.map((a) => action(view.actor, a));
    const path = n.path.map((index, i) => {
      const parent = byPath.get(JSON.stringify(n.path.slice(0, i)));
      if (!parent || !parent.view.actions[index]) throw Error("原件缺少父路径");
      return action(parent.view.actor, parent.view.actions[index]);
    });
    const history = view.history.filter((h) => h.chosen !== null);
    if (history.length !== path.length) throw Error("原件历史长度不匹配");
    const minimum = Math.min(
      1,
      ...history.map((h) => h.actions[h.chosen!]?.freq ?? NaN),
    );
    const probability = n.physicalBranchProbability;
    if (
      !Number.isFinite(probability) ||
      probability < 0 ||
      probability > 1.00001 ||
      !Number.isFinite(minimum)
    )
      throw Error("原件到达率无效");
    const status = !view.strategy
      ? "unavailable"
      : !converged
        ? "not-converged"
        : probability < 1e-4 || minimum < 0.001
          ? "low-reach"
          : "qualified";
    const rows: StrategyPack["nodes"][number]["rows"] = {};
    if (view.strategy) {
      if (
        view.strategy.length !== actions.length * 169 ||
        (n.actionEvBb &&
          (n.actionEvBb.length !== actions.length ||
            n.actionEvBb.some((r) => r.length !== 169)))
      )
        throw Error("原件维度错误");
      for (let h = 0; h < 169; h++) {
        const frequencies = actions.map((_, a) => view.strategy![a * 169 + h]);
        const total = frequencies.reduce((a, b) => a + b, 0);
        if (
          frequencies.some((f) => !Number.isFinite(f) || f < 0 || f > 1) ||
          Math.abs(total - 1) > 1e-5
        )
          throw Error("原件概率不守恒");
        const values = n.actionEvBb?.map((r, a) => {
          const v = r[h];
          if (v === null) return null;
          if (
            !Number.isFinite(v) ||
            v < -config.stack - 1e-3 ||
            v > config.stack * 2 + 1e-3
          )
            throw Error("原件EV越界");
          if (actions[a].kind === "fold") {
            if (Math.abs(v) > 5e-5) throw Error("弃牌EV原点核对失败");
            return 0;
          }
          return v;
        });
        const row = {
          frequencies: frequencies.map((f) => f / total),
          ...(values?.every((v) => v !== null)
            ? { actionEvBb: values as number[] }
            : {}),
        };
        for (const combo of classes.get(raw.classes[h])!)
          rows[combo] = structuredClone(row);
      }
    }
    return {
      path,
      actor: view.actor === 0 ? ("BTN/SB" as const) : ("BB" as const),
      actions,
      rows,
      validation: {
        status,
        branchProbability: Math.min(1, probability),
        minHistoryFrequency: minimum,
      },
      continuation:
        "GTOpen Leafnet v4 近似翻后价值，169类且启用HU阻断；后续使用同一固定平均策略；非完整全街扑克均衡。",
    };
  });
  return validateStrategyPack({
    schema: "riverline-strategy/3",
    id: `gtopen-hu-${config.stack}bb-v4`,
    version: `b589576-${raw.iteration}-${provenance.originalSha256.slice(0, 12)}`,
    name: `HU ${config.stack}BB 无抽水 · Leafnet v4 模型初版`,
    source: {
      kind: "solver-export",
      url: `https://github.com/MatthewPDingle/GTOpen/tree/${commit}`,
      originalSha256: provenance.originalSha256,
      producer: "GTOpen CPU DCFR / Riverline 可复现导出",
      settings: JSON.stringify(config),
      quality: `近似模型参考；BR gap合计 ${gap}bb/hand（门0.02）；尾部叶子漂移 ${tailDrift}（门0.001pot）；无抽水总值残差 ${residual}bb（门0.0001）；罕见分支不提供答案；未作商业Solver交叉校准。`,
      credit:
        "MatthewPDingle/GTOpen，Apache-2.0；本地新计算，未使用私有 Range Lab 图表。",
      localUseBasis:
        "公开 Apache-2.0 源码/模型的本地可复现研究初版；保留上游许可证和固定原件，不将近似模型称为完整GTO。",
      model: {
        kind: "approximate-leafnet-class-model",
        solverCommit: commit,
        modelSha256: provenance.modelSha256,
        equitySha256: provenance.equitySha256,
        exporterSha256: provenance.exporterSha256,
        realizationSha256: provenance.realizationSha256,
        iterations: raw.iteration,
        bestResponseGapBb: gap,
        targetGapBb: targetGap,
        leafDriftPotFraction: tailDrift,
        maxLeafDriftPotFraction: maxDrift,
        leafTotalPin: "exact-dealt",
        zeroSumResidualBb: residual,
        maxZeroSumResidualBb: maxResidual,
      },
    },
    rules: {
      players: 2,
      stackCentibb: config.stack * 100,
      smallBlind: 50,
      bigBlind: 100,
      ante: 0,
      rake: "none",
      objective: "chipEV",
    },
    metric: { unit: "bb", origin: "current-node", invested: "sunk" },
    rootRanges: [ranges, { ...ranges }],
    nodes,
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [rawPath, externalRoot, exporterPath, outputPath] =
    process.argv.slice(2);
  if (!outputPath)
    throw Error(
      "usage: convert-gtopen-reference.ts raw.json fixed-checkout exporter.rs output.json",
    );
  const bytes = readFileSync(rawPath);
  const pack = convertGtopen(JSON.parse(bytes.toString()), {
    originalSha256: sha(bytes),
    modelSha256: sha(readFileSync(join(externalRoot, "cache/leaf_net_v4.bin"))),
    equitySha256: sha(
      readFileSync(join(externalRoot, "cache/preflop_eq169.bin")),
    ),
    exporterSha256: sha(readFileSync(exporterPath)),
    realizationSha256: sha(
      readFileSync(join(externalRoot, "cache/realization_fit.json")),
    ),
  });
  writeFileSync(outputPath, JSON.stringify(pack));
  console.log(
    JSON.stringify({
      outputPath,
      sha256: sha(readFileSync(outputPath)),
      nodes: pack.nodes.length,
      qualified: pack.nodes.filter((n) => n.validation?.status === "qualified")
        .length,
      model: pack.source.model,
    }),
  );
}
