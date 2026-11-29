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
  const { river, turn, legacyTurn, flop } = solverPositiveComboLimits;
  // Full board-compatible explicit river ranges still require native 256MiB preflight.
  const limit =
    schemaVersion === 7
      ? solverPositiveComboLimits.widePostflop
      : schemaVersion === 2
        ? solverPositiveComboLimits.explicitRiver
        : schemaVersion === 6
          ? solverPositiveComboLimits.wideFlop
          : schemaVersion === 5
            ? flop
            : schemaVersion === 4
              ? turn
              : schemaVersion === 3
                ? legacyTurn
                : river;
  const positiveCombos = ranges.map(
    (range) => Object.values(range).filter((weight) => weight > 0).length,
  );
  return {
    limit,
    positiveCombos,
    supported: positiveCombos.every((count) => count <= limit),
  };
}
