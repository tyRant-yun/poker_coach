import { usesTypedPath as usesTurnPath } from "../../../contracts/solver/model-capabilities.ts";
import type { TurnPath } from "../../../contracts/solver/turn";
import { scaleEvRow } from "../../shared/poker-display";
import { connectAnalysis, callAnalysis } from "./client";
import type { RealSolution, RealTool } from "./real-domain";
import type {
  RangeDistributionRow,
  RangeDistributionSeries,
} from "./range-distribution";

type Page = {
  solution: { contentHash: string };
  node: { path: unknown; board: string[]; potBb: number };
  items: RangeDistributionRow[];
  total: number;
  nextOffset: number | null;
};
export async function readRangeComparison({
  solutionId,
  path,
  turnPath,
  labels,
  cancelled = () => false,
  evScale = 1,
}: {
  solutionId: string;
  path: number[];
  turnPath?: TurnPath;
  labels?: [string, string];
  cancelled?: () => boolean;
  evScale?: number;
}) {
  async function read<T>(
    tool: RealTool,
    input: Record<string, unknown>,
    attempt = 0,
  ): Promise<T> {
    if (cancelled()) throw Error("范围曲线读取已取消");
    try {
      return (await callAnalysis<T>(await connectAnalysis(), tool, input)).data;
    } catch (error) {
      if (String(error).includes("RESOURCE_LIMIT") && attempt < 20) {
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(250, 50 * (attempt + 1))),
        );
        return read(tool, input, attempt + 1);
      }
      throw error;
    }
  }
  const solution = await read<RealSolution>("real_solution_load", {
    solutionId,
  });
  const multiStreet = usesTurnPath(solution.queryModel);
  const nodePath = multiStreet ? (turnPath ?? []) : path;
  const tool = multiStreet ? "real_turn_solution_query" : "real_solution_query";
  const series: RangeDistributionSeries[] = [];
  let board: string[] = [];
  let signature = "";
  for (const player of [0, 1] as const) {
    const rows: RangeDistributionRow[] = [];
    let offset: number | null = 0;
    let total: number | undefined;
    while (offset !== null) {
      if (cancelled()) throw Error("范围曲线读取已取消");
      const page: Page = await read(tool, {
        solutionId,
        path: nodePath,
        player,
        offset,
        limit: multiStreet ? 100 : 200,
        inRangeOnly: true,
      });
      const actual = JSON.stringify([
        page.solution.contentHash,
        page.node.path,
        page.node.board,
        page.node.potBb,
      ]);
      if (!signature) {
        signature = actual;
        board = [...page.node.board];
      }
      if (
        actual !== signature ||
        !Number.isInteger(page.total) ||
        page.total < 0 ||
        page.total > 1326 ||
        (total !== undefined && total !== page.total) ||
        (page.nextOffset !== null &&
          (page.nextOffset <= offset || page.nextOffset > page.total))
      )
        throw Error("范围分页身份或完整性不一致，未展示部分曲线");
      total = page.total;
      rows.push(...page.items.map((row) => scaleEvRow(row, evScale)));
      if (rows.length > 1326) throw Error("范围组合超出上限");
      offset = page.nextOffset;
    }
    const keys = rows.map((r) =>
      [r.combo.slice(0, 2), r.combo.slice(2)].sort().join(""),
    );
    if (rows.length !== total || new Set(keys).size !== rows.length)
      throw Error("范围分页缺失或重复，未展示部分曲线");
    series.push({
      label: labels?.[player] ?? (player === 0 ? "OOP" : "IP"),
      rows,
    });
  }
  return {
    series: series as [RangeDistributionSeries, RangeDistributionSeries],
    quality: solution.quality,
    board,
  };
}
