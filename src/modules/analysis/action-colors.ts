/** One node-wide scale: wager size increases from pale to dark orange, never wraps. */
export function actionColor(action: string, actions: readonly string[]) {
  const passive: Record<string, string> = {
    fold: "#718195",
    check: "#267f69",
    call: "#286fad",
  };
  if (passive[action.toLowerCase()]) return passive[action.toLowerCase()];
  const amount = (value: string) => {
    const match = /^(?:Bet|Raise|AllIn|All-in)\((\d+(?:\.\d+)?)\)$/i.exec(
      value,
    );
    return match ? Number(match[1]) : /all.?in/i.test(value) ? Infinity : null;
  };
  const value = amount(action);
  if (value === null) return "#718195";
  const sizes = [
    ...new Set(
      [...actions, action].map(amount).filter((v): v is number => v !== null),
    ),
  ].sort((a, b) => a - b);
  const t = sizes.length > 1 ? sizes.indexOf(value) / (sizes.length - 1) : 0.5;
  const light = [248, 217, 181],
    dark = [135, 49, 9];
  return `rgb(${light.map((v, i) => Math.round(v + (dark[i] - v) * t)).join(", ")})`;
}
