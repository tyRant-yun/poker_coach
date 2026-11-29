import { handClasses } from "../study/domain";
import type { ResultRow } from "./ResultViews";
import type { RangeDistributionRow } from "./range-distribution";

export const equityBuckets = [
  { id: "all", label: "全部" },
  { id: "0-25", label: "0–25%" },
  { id: "25-50", label: "25–50%" },
  { id: "50-75", label: "50–75%" },
  { id: "75-100", label: "75–100%" },
] as const;
export type EquityBucket = (typeof equityBuckets)[number]["id"];
type ClassifiedBucket = Exclude<EquityBucket, "all"> | "unknown";

const probability = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

export function comboKey(combo: string) {
  const cards = combo.replace(/\s/g, "").match(/[AKQJT2-9][shdc]/gi);
  return cards?.length === 2
    ? cards
        .map((card) => card[0].toUpperCase() + card[1].toLowerCase())
        .sort()
        .join("")
    : combo;
}

export function comboHand(combo: string) {
  const cards = comboKey(combo).match(/[AKQJT2-9][shdc]/g);
  if (!cards || cards.length !== 2) return "";
  const [a, b] = cards.sort(
    (x, y) => "AKQJT98765432".indexOf(x[0]) - "AKQJT98765432".indexOf(y[0]),
  );
  return a[0] === b[0]
    ? a[0] + b[0]
    : a[0] + b[0] + (a[1] === b[1] ? "s" : "o");
}

export function equityBucket(equity: number | null): ClassifiedBucket {
  if (equity === null || !Number.isFinite(equity) || equity < 0 || equity > 1)
    return "unknown";
  if (equity < 0.25) return "0-25";
  if (equity < 0.5) return "25-50";
  if (equity < 0.75) return "50-75";
  return "75-100";
}

/** Keep original probabilities: selecting a bucket never renormalizes the range. */
export function filterEquityRows<T extends { equity: number | null }>(
  rows: T[],
  bucket: EquityBucket,
): T[] {
  return bucket === "all"
    ? rows
    : rows.filter((row) => equityBucket(row.equity) === bucket);
}

export function rangeSelectionStats(rows: RangeDistributionRow[]) {
  return {
    positiveCombos: rows.filter(
      (row) =>
        probability(row.conditionalProbability) &&
        row.conditionalProbability > 0,
    ).length,
    mass: rows.every((row) => probability(row.conditionalProbability))
      ? rows.reduce((sum, row) => sum + row.conditionalProbability!, 0)
      : null,
  };
}

export function rangeResultRows(rows: RangeDistributionRow[]): ResultRow[] {
  return rows.map((row) => ({
    ...row,
    hand: row.hand ?? comboHand(row.combo),
    availability: row.availability ?? "unknown",
    allocation: row.allocation ?? null,
    actionEvBb: null,
  }));
}

export function rangeClasses(rows: RangeDistributionRow[]) {
  return handClasses.map(({ label: hand }) => {
    const group = rows.filter(
      (row) => (row.hand ?? comboHand(row.combo)) === hand,
    );
    return { hand, probability: rangeSelectionStats(group).mass };
  });
}

/** All theoretical suits stay visible, including blocked and absent combos. */
export function handComboDetails(
  hand: string,
  rows: ResultRow[],
  board: string[],
) {
  const byCombo = new Map(rows.map((row) => [comboKey(row.combo), row]));
  const boardCards = new Set(
    board.map((card) => card[0].toUpperCase() + card[1].toLowerCase()),
  );
  return (handClasses.find((item) => item.label === hand)?.combos ?? []).map(
    (combo) => {
      const row = byCombo.get(comboKey(combo));
      const blocked =
        boardCards.has(combo.slice(0, 2)) || boardCards.has(combo.slice(2));
      const reason =
        blocked || row?.availability === "dead"
          ? "与公共牌冲突"
          : !row || row.availability === "outside-input-range"
            ? "不在输入范围中"
            : row.availability === "unreachable"
              ? "当前路径零到达"
              : row.availability === "not-actor" ||
                  row.availability === "not_actor"
                ? "非当前行动方"
                : row.availability !== "available"
                  ? "当前组合数据未知"
                  : null;
      return { combo, row, blocked, reason };
    },
  );
}

/** Joint mass is sum(P(combo) * P(selected actions | combo)), never a combo count. */
export function actionComposition(
  rows: Pick<ResultRow, "conditionalProbability" | "equity" | "allocation">[],
  selectedActionIndices: number[],
) {
  const indices = [...new Set(selectedActionIndices)].filter(
    (index) => Number.isInteger(index) && index >= 0,
  );
  const massOf = (group: typeof rows) =>
    group.every((row) => probability(row.conditionalProbability))
      ? group.reduce((sum, row) => sum + row.conditionalProbability!, 0)
      : null;
  const selectedMassOf = (group: typeof rows) => {
    if (!indices.length || massOf(group) === null) return null;
    let mass = 0;
    for (const row of group) {
      if (row.conditionalProbability === 0) continue;
      let allocation = 0;
      for (const index of indices) {
        const value = row.allocation?.[index];
        if (!probability(value) || value > 1) return null;
        allocation += value;
      }
      if (allocation > 1 + 1e-8) return null;
      mass += row.conditionalProbability! * allocation;
    }
    return mass;
  };
  const totalMass = massOf(rows);
  const selectedMass = selectedMassOf(rows);
  const buckets = [
    ...equityBuckets.filter((bucket) => bucket.id !== "all"),
    { id: "unknown" as const, label: "权益未知" },
  ].map(({ id, label }) => {
    const group = rows.filter((row) => equityBucket(row.equity) === id);
    const mass = massOf(group);
    const actionMass = selectedMassOf(group);
    return {
      id,
      label,
      positiveCombos: group.filter(
        (row) =>
          probability(row.conditionalProbability) &&
          row.conditionalProbability > 0,
      ).length,
      mass,
      rangeShare:
        totalMass !== null && totalMass > 0 && mass !== null
          ? mass / totalMass
          : null,
      actionProbability:
        mass !== null && mass > 0 && actionMass !== null
          ? actionMass / mass
          : null,
      selectedShare:
        selectedMass !== null && selectedMass > 0 && actionMass !== null
          ? actionMass / selectedMass
          : null,
    };
  });
  return { totalMass, selectedMass, buckets };
}
