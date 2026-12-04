/** Keep genuinely mixed policies distinct from exact zero/one at display precision. */
export function probabilityLabel(value: number) {
  if (!Number.isFinite(value) || value < 0 || value > 1) return "未知";
  if (value > 0 && value < 0.0005) return "<0.1%";
  if (value < 1 && value >= 0.9995) return ">99.9%";
  return `${(value * 100).toFixed(1)}%`;
}
