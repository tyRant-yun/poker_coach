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

type Segment = { x0: number; x1: number };

export function segmentAtQuantile<T extends Segment>(
  segments: readonly T[] | null,
  quantile: number,
) {
  if (!segments?.length) return undefined;
  if (quantile >= 1) return segments[segments.length - 1];
  return (
    segments.find((segment) => quantile < segment.x1) ??
    segments[segments.length - 1]
  );
}

/** Move across one weighted interval, so one press changes at least one hand. */
export function adjacentQuantile(
  series: (readonly Segment[] | null)[],
  quantile: number,
  direction: -1 | 1,
) {
  const q = Math.max(0, Math.min(1, quantile));
  const boundaries = [
    ...new Set([
      0,
      1,
      ...series.flatMap((s) => (s ?? []).flatMap(({ x0, x1 }) => [x0, x1])),
    ]),
  ]
    .filter((x) => x >= 0 && x <= 1)
    .sort((a, b) => a - b);
  const current = series.flatMap((segments) => {
    const segment = segmentAtQuantile(segments, q);
    return segment ? [segment] : [];
  });
  if (!current.length) return direction === 1 ? 1 : 0;
  if (direction === 1) {
    const edge = Math.min(...current.map((s) => s.x1));
    const next = boundaries.find((x) => x > edge + 1e-14);
    return next === undefined ? 1 : (edge + next) / 2;
  }
  const edge = Math.max(...current.map((s) => s.x0));
  let index = boundaries.length - 1;
  while (index > 0 && boundaries[index] >= edge - 1e-14) index--;
  return edge <= 0 ? 0 : (boundaries[index] + edge) / 2;
}

export function quantileLabel(value: number) {
  if (value <= 0) return "0.0%";
  if (value >= 100) return "100.0%";
  // A tiny final interval must never be rounded into a false endpoint.
  if (value > 99.9) return ">99.9%";
  if (value < 0.1) return "<0.1%";
  return `${value.toFixed(1)}%`;
}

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
