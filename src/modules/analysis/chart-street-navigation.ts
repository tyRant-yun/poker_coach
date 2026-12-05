import type { TurnPath } from "../../../contracts/solver/turn";
import type { ReviewNode } from "../play/review";

export type ChartStreet = 1 | 2 | 3;
export type ChartStreetOption = {
  street: ChartStreet;
  board?: string[];
  available: boolean;
  reason?: string;
};
export type ResearchStreetTarget = {
  board: string[];
  path: number[];
  turnPath?: TurnPath;
  labels: string[];
};
const streets = [1, 2, 3] as const;

export function reportStreetTargets(nodes: ReviewNode[], current: ReviewNode) {
  return streets.map((street) => {
    const candidates = nodes.filter(
      (n) =>
        n.street === street &&
        n.status === "completed" &&
        n.solutionId &&
        n.board
          .slice(0, Math.min(n.board.length, current.board.length))
          .every((c, i) => c === current.board[i]),
    );
    return (
      candidates.find((n) => n.sequence === current.sequence) ??
      candidates.sort(
        (a, b) =>
          Math.abs(a.sequence - current.sequence) -
          Math.abs(b.sequence - current.sequence),
      )[0]
    );
  });
}

function samePrefix(a: unknown[], b: unknown[]) {
  return a
    .slice(0, Math.min(a.length, b.length))
    .every((v, i) => JSON.stringify(v) === JSON.stringify(b[i]));
}
export function researchStreetTargets(
  current: ResearchStreetTarget,
  visited: ResearchStreetTarget[],
) {
  const targets: Partial<Record<ChartStreet, ResearchStreetTarget>> = {};
  // A restored multi-street path still identifies earlier street starts without a fresh solve.
  const deals =
    current.turnPath?.flatMap((step, i) => (step.kind === "deal" ? [i] : [])) ??
    [];
  const rootLength = current.board.length - deals.length;
  if (current.turnPath && rootLength >= 3 && rootLength <= 5) {
    for (const street of streets) {
      if (street + 2 < rootLength || street + 2 > current.board.length)
        continue;
      const dealIndex = street + 2 - rootLength;
      const depth = dealIndex === 0 ? 0 : deals[dealIndex - 1] + 1;
      targets[street] = {
        board: current.board.slice(0, street + 2),
        path: [],
        turnPath: current.turnPath.slice(0, depth),
        labels: current.labels.slice(0, depth),
      };
    }
  }
  for (const target of visited) {
    const street = target.board.length - 2;
    if (
      street < 1 ||
      street > 3 ||
      !samePrefix(current.board, target.board) ||
      !samePrefix(
        current.turnPath ?? current.path,
        target.turnPath ?? target.path,
      )
    )
      continue;
    targets[street as ChartStreet] = target;
  }
  if (current.board.length >= 3 && current.board.length <= 5)
    targets[(current.board.length - 2) as ChartStreet] = current;
  return targets;
}
