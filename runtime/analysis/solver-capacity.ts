import { solverModel } from "../../contracts/solver/model-capabilities.ts";
export const solverPositiveComboLimits = {
  river: 200,
  explicitRiver: 1081,
  turn: 128,
  legacyTurn: 16,
  flop: 16,
  wideFlop: 1176,
  widePostflop: 1176,
} as const;

export function assessSolverRangeCapacity(
  schemaVersion: number,
  ranges: readonly Readonly<Record<string, number>>[],
) {
  const limit = solverModel(schemaVersion).maxCombos;
  const positiveCombos = ranges.map(
    (range) => Object.values(range).filter((weight) => weight > 0).length,
  );
  return {
    limit,
    positiveCombos,
    supported: positiveCombos.every((count) => count <= limit),
  };
}
