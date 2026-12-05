/** Metric conversion only: callers must supply an independently proved NashConv bound.
 * This never estimates a game's exploitability from strategy frequency or solver iterations.
 */
export function huExploitabilityBb(
  nashConvUpperBoundChips: number,
  currentBigBlindChips: number,
) {
  if (
    !Number.isFinite(nashConvUpperBoundChips) ||
    nashConvUpperBoundChips < 0 ||
    !Number.isSafeInteger(currentBigBlindChips) ||
    currentBigBlindChips < 2
  )
    throw Error("invalid HU bound or nominal BB");
  return nashConvUpperBoundChips / 2 / currentBigBlindChips;
}

/** Planning lower bound only. Cluster design, secondary comparisons and achieved
 * power must be independently reviewed before freezing a formal registration.
 */
export function pilotNormalApproximation(
  upper95Sd: number,
  targetEffect: number,
) {
  if (
    !Number.isFinite(upper95Sd) ||
    upper95Sd < 0 ||
    !Number.isFinite(targetEffect) ||
    targetEffect <= 0
  )
    throw Error("invalid pilot variance or target effect");
  const count = Math.ceil(
    (((1.96 + 1.281552) * upper95Sd) / targetEffect) ** 2,
  );
  if (!Number.isSafeInteger(count)) throw Error("pilot sample count overflow");
  return Math.max(20, count);
}
