// Versioned engine identities and transport budgets. Old identities retain their
// semantics; changing the active strategy provider does not rewrite saved solves.
const models = [
  {
    version: 1,
    queryModel: undefined,
    worker: "worker",
    preflight: "preflight-river",
    maxCombos: 200,
  },
  {
    version: 2,
    queryModel: "native-paged/2",
    worker: "worker-tree",
    preflight: "preflight-river-tree",
    maxCombos: 1081,
  },
  {
    version: 3,
    queryModel: "native-turn/3",
    worker: "worker-turn",
    preflight: "preflight-turn",
    maxCombos: 16,
  },
  {
    version: 4,
    queryModel: "native-turn-paged/4",
    worker: "worker-turn-page",
    preflight: "preflight-turn-page",
    maxCombos: 128,
  },
  {
    version: 5,
    queryModel: "native-flop-paged/5",
    worker: "worker-flop-page",
    preflight: "preflight-flop-page",
    maxCombos: 16,
  },
  {
    version: 6,
    queryModel: "native-flop-paged/6",
    worker: "worker-flop-wide-page",
    preflight: "preflight-flop-wide-page",
    maxCombos: 1176,
  },
  {
    version: 7,
    queryModel: "native-postflop-paged/7",
    worker: "worker-wide-postflop-page",
    preflight: "preflight-wide-postflop-page",
    maxCombos: 1176,
  },
  {
    version: 8,
    targetModel: "hu-general-postflop/8",
    valueModel: "exact-postflop-runouts-all-street-menus/8",
    queryModel: "native-general-postflop-paged/8",
    worker: "worker-general-postflop-page",
    preflight: "preflight-general-postflop-page",
    maxCombos: 1176,
  },
  {
    version: 9,
    targetModel: "hu-compressed-postflop/9",
    valueModel: "exact-postflop-runouts-all-street-menus-u16/9",
    queryModel: "native-compressed-postflop-paged/9",
    worker: "worker-compressed-postflop-page",
    preflight: "preflight-compressed-postflop-page",
    maxCombos: 1176,
  },
] as const;
export type SolverVersion = (typeof models)[number]["version"];
export type SolverQueryModel = Exclude<
  (typeof models)[number]["queryModel"],
  undefined
>;
export function solverModel(version: number) {
  const model = models.find((m) => m.version === version);
  if (!model) throw Error(`Unsupported solver version: ${version}`);
  return {
    ...model,
    typedPath: model.version >= 3,
    pagedPath: model.version >= 4,
    fileBacked: model.version >= 6,
    maxMemoryBytes:
      model.version === 9
        ? 4_294_967_296
        : model.version >= 6
          ? 2_147_483_648
          : 268_435_456,
    targetModel: "targetModel" in model ? model.targetModel : undefined,
    valueModel: "valueModel" in model ? model.valueModel : undefined,
    maxSeconds: model.version >= 6 ? 600 : 120,
    queryTimeoutMs: model.version >= 6 ? 60_000 : 5_000,
    cancelTimeoutMs: model.version >= 6 ? 5_000 : 2_000,
    publishAllowanceSeconds: model.version >= 6 ? 90 : 15,
  };
}
export function queryModelCapability(queryModel?: string) {
  const model = models.find((m) => m.queryModel === queryModel);
  return model ? solverModel(model.version) : undefined;
}
export const usesTypedPath = (model?: string) =>
  queryModelCapability(model)?.typedPath === true;
export const usesPagedPath = (model?: string) =>
  queryModelCapability(model)?.pagedPath === true;
export const usesNativeFile = (model?: string) =>
  queryModelCapability(model)?.fileBacked === true;
export const usesStreetMenus = (kind?: string) =>
  kind === "hu-general-postflop/8" || kind === "hu-compressed-postflop/9";
export const usesExplicitCurrentStreet = (kind?: string) =>
  kind === "hu-wide-postflop/7";

export function hasStreetMenus<T extends { kind: string }>(
  profile: T | undefined,
): profile is Extract<
  T,
  { kind: "hu-general-postflop/8" | "hu-compressed-postflop/9" }
> {
  return usesStreetMenus(profile?.kind);
}

export const allSolverModels = () =>
  models.map(({ version }) => solverModel(version));
