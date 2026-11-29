export type RangeDistributionRow = {
  hand?: string;
  availability?: string;
  allocation?: number[] | null;
  combo: string;
  conditionalProbability: number | null;
  equity: number | null;
  evBb: number | null;
};
export type RangeDistributionSeries = {
  label: string;
  rows: RangeDistributionRow[];
};
export type DistributionMetric = "equity" | "evBb";

export function summarizeRange(rows: RangeDistributionRow[]) {
  const positive = rows.filter(
    (r) => r.conditionalProbability !== null && r.conditionalProbability > 0,
  );
  const mass = positive.reduce((n, r) => n + r.conditionalProbability!, 0);
  const valid = mass > 0 && Number.isFinite(mass);
  const mean = (metric: DistributionMetric) =>
    valid &&
    positive.every((r) => r[metric] !== null && Number.isFinite(r[metric]))
      ? positive.reduce(
          (n, r) => n + r.conditionalProbability! * r[metric]!,
          0,
        ) / mass
      : null;
  return {
    positiveCombos: positive.length,
    mass,
    meanEquity: mean("equity"),
    meanEvBb: mean("evBb"),
  };
}

/** Weighted quantile staircase: its area is the mean, including unequal reaches. */
export function distributionSegments(
  rows: RangeDistributionRow[],
  metric: DistributionMetric,
) {
  const summary = summarizeRange(rows);
  if ((metric === "equity" ? summary.meanEquity : summary.meanEvBb) === null)
    return null;
  let x = 0;
  return rows
    .filter((r) => (r.conditionalProbability ?? 0) > 0)
    .sort((a, b) => a[metric]! - b[metric]! || a.combo.localeCompare(b.combo))
    .map((r) => {
      const x0 = x;
      x += r.conditionalProbability! / summary.mass;
      return { x0, x1: Math.min(1, x), value: r[metric]!, combo: r.combo };
    });
}
