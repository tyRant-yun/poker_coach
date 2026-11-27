import type { StrategyPack } from "./strategy.ts";

type StrategyPath = StrategyPack["nodes"][number]["path"];
type RangeWeights = StrategyPack["rootRanges"][number];

export const pathKey = (path: StrategyPath) =>
  JSON.stringify(path.map((a) => [a.position, a.kind, a.amount ?? null]));

export class PreflopRangeError extends Error {
  readonly code:
    | "off-tree"
    | "missing-row"
    | "zero-reach"
    | "invalid-board"
    | "quality-insufficient";

  constructor(code: PreflopRangeError["code"], message: string) {
    super(message);
    this.name = "PreflopRangeError";
    this.code = code;
  }
}

const cardPattern = /^[2-9TJQKA][cdhs]$/;
const split = (combo: string) => [combo.slice(0, 2), combo.slice(2)] as const;
const disjoint = (
  [first, second]: ReturnType<typeof split>,
  [left, right]: ReturnType<typeof split>,
) => first !== left && first !== right && second !== left && second !== right;

export function compatibleOpponentMass(combo: string, opponents: RangeWeights) {
  const cards = split(combo);
  let mass = 0;
  for (const [other, weight] of Object.entries(opponents)) {
    if (weight <= 0) continue;
    if (disjoint(cards, split(other))) mass += weight;
  }
  return mass;
}

/** Retains the two range factors, with card compatibility applied jointly. */
export function derivePreflopRanges(
  pack: Pick<StrategyPack, "rootRanges" | "nodes">,
  path: StrategyPath,
  board: readonly string[] = [],
) {
  const boardCards = new Set(board);
  if (
    boardCards.size !== board.length ||
    board.some((card) => !cardPattern.test(card))
  )
    throw new PreflopRangeError("invalid-board", "公开牌无效或重复");

  const ranges = structuredClone(pack.rootRanges);
  for (let i = 0; i < path.length; i++) {
    const prefix = pathKey(path.slice(0, i));
    const node = pack.nodes.find(
      (candidate) => pathKey(candidate.path) === prefix,
    );
    if (!node || node.actor !== path[i].position)
      throw new PreflopRangeError("off-tree", "公开历史缺少策略节点");
    if (node.validation && node.validation.status !== "qualified")
      throw new PreflopRangeError(
        "quality-insufficient",
        "公开历史经过未达质量门的策略节点",
      );
    const expected = pathKey([path[i]]);
    const action = node.actions.findIndex(
      (candidate) => pathKey([candidate]) === expected,
    );
    if (action < 0)
      throw new PreflopRangeError("off-tree", "树外行动，未做尺寸近似");
    const player = node.actor === "BB" ? 0 : 1;
    for (const [combo, weight] of Object.entries(ranges[player])) {
      if (weight <= 0) continue;
      const row = node.rows[combo];
      if (!row)
        throw new PreflopRangeError(
          "missing-row",
          "范围内组合缺少频率，不能默认为零",
        );
      ranges[player][combo] = weight * row.frequencies[action];
    }
  }

  for (const range of ranges)
    for (const combo of Object.keys(range)) {
      if (split(combo).some((card) => boardCards.has(card))) range[combo] = 0;
    }

  const opponents = Object.entries(ranges[1])
    .filter(([, weight]) => weight > 0)
    .map(([combo, weight]) => ({ cards: split(combo), weight }));
  let jointMass = 0;
  for (const [combo, weight] of Object.entries(ranges[0])) {
    if (weight <= 0) continue;
    const cards = split(combo);
    for (const { cards: otherCards, weight: otherWeight } of opponents)
      if (disjoint(cards, otherCards)) jointMass += weight * otherWeight;
  }
  if (!jointMass)
    throw new PreflopRangeError("zero-reach", "参考路径联合到达概率为零");

  return {
    ranges,
    jointMass,
    model: "compatible-HU-product-conditioned-on-public-path" as const,
  };
}

/** The caller supplies a validated public path that entered the flop. */
export function buildFlopRangeHandoff(
  pack: Pick<StrategyPack, "rootRanges" | "nodes"> & {
    source: Pick<StrategyPack["source"], "originalSha256">;
  },
  packHash: string,
  path: StrategyPath,
  flop: readonly string[],
) {
  if (flop.length !== 3)
    throw new PreflopRangeError("invalid-board", "翻牌交接需要三张公开牌");
  const lineage = derivePreflopRanges(pack, path, flop);
  const [bb, button] = lineage.ranges;
  return {
    ...lineage,
    packHash,
    originalSha256: pack.source.originalSha256,
    path: structuredClone(path),
    board: [...flop],
    seatOrder: ["BB", "BTN/SB"] as const,
    positiveCombos: [
      Object.values(bb).filter((weight) => weight > 0).length,
      Object.values(button).filter((weight) => weight > 0).length,
    ] as const,
  };
}
