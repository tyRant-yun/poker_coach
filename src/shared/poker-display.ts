export const displayBb = (value: number) =>
  Number.isFinite(value) ? Number(value.toFixed(2)).toString() : "未知";

/** Presentation conversion: solver stores bb=100 chips, SNG uses the hand's real BB. */
export function scaleEvRow<
  T extends { evBb: number | null; actionEvBb?: number[] | null },
>(row: T, scale: number): T {
  if (!Number.isFinite(scale) || scale <= 0)
    throw Error("invalid display unit");
  return {
    ...row,
    evBb: row.evBb === null ? null : row.evBb * scale,
    ...(row.actionEvBb
      ? { actionEvBb: row.actionEvBb.map((v) => v * scale) }
      : {}),
  };
}
