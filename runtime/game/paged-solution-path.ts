import type { TurnPath } from "../../contracts/solver/turn.ts";
import type { Ref } from "../../src/modules/analysis/domain.ts";
import type { GameAction } from "../../src/modules/play/domain.ts";

type FixedSolution = Pick<Ref, "id" | "version" | "contentHash">;
export type PagedSolutionNode = {
  solution: FixedSolution;
  node: {
    path: TurnPath;
    board: string[];
    kind: "decision" | "chance" | "terminal";
    actor: number | null;
    actions: string[];
    chanceCards: { card: string; probability: number | null }[];
  };
  aggregate: { denominator: number };
};
type PublicStep =
  | { kind: "action"; action: GameAction }
  | { kind: "deal"; card: string };

function samePath(actual: TurnPath, expected: TurnPath) {
  return (
    actual.length === expected.length &&
    actual.every((step, i) => {
      const other = expected[i];
      if (step.kind === "action" && other.kind === "action")
        return step.index === other.index;
      return (
        step.kind === "deal" &&
        other.kind === "deal" &&
        step.card === other.card
      );
    })
  );
}

function matchesAction(label: string, action: GameAction) {
  if (action.kind !== "raise") return label.toLowerCase() === action.kind;
  // Native debug actions carry a centibb raise-to amount in parentheses.
  const sized = /^(?:Bet|Raise|AllIn|All-In)\((\d+)\)$/i.exec(label);
  return sized !== null && Number(sized[1]) === action.amount;
}

/**
 * Resolves public events through the paged solution command. Action actors use
 * solver seat order (OOP/IP), and deals are explicit recorded public cards.
 */
export async function followPagedSolution<Page extends PagedSolutionNode>(
  solution: FixedSolution,
  rootBoard: readonly string[],
  steps: readonly PublicStep[],
  query: (address: { solutionId: string; path: TurnPath }) => Promise<Page>,
) {
  let path: TurnPath = [];
  let board = [...rootBoard];
  const stop = (
    status: "off-tree" | "zero-reach" | "evidence-mismatch" | "path-limit",
  ) => ({ status, path });

  if (steps.length > 24) return stop("path-limit");
  for (let i = 0; i <= steps.length; i++) {
    const page = await query({ solutionId: solution.id, path: [...path] });
    if (
      page.solution.id !== solution.id ||
      page.solution.version !== solution.version ||
      page.solution.contentHash !== solution.contentHash ||
      !samePath(page.node.path, path) ||
      page.node.board.length !== board.length ||
      page.node.board.some((card, j) => card !== board[j]) ||
      !Number.isFinite(page.aggregate.denominator) ||
      page.aggregate.denominator < 0
    )
      return stop("evidence-mismatch");
    if (page.aggregate.denominator === 0) return stop("zero-reach");
    if (i === steps.length) return { status: "resolved" as const, path, page };

    const step = steps[i];
    if (step.kind === "deal") {
      if (
        page.node.kind !== "chance" ||
        board.length >= 5 ||
        board.includes(step.card)
      )
        return stop("off-tree");
      const deal = page.node.chanceCards.find(({ card }) => card === step.card);
      if (!deal) return stop("off-tree");
      if (!(deal.probability !== null && deal.probability > 0))
        return stop("zero-reach");
      path = [...path, step];
      board = [...board, step.card];
    } else {
      if (
        page.node.kind !== "decision" ||
        page.node.actor !== step.action.actor
      )
        return stop("off-tree");
      const index = page.node.actions.findIndex((label) =>
        matchesAction(label, step.action),
      );
      if (index < 0) return stop("off-tree");
      path = [...path, { kind: "action", index }];
    }
  }
  throw Error("Unreachable paged solution traversal state");
}
