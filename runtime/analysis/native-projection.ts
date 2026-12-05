import type { RuntimeState, Ref } from "../../src/modules/analysis/domain.ts";
import { verifyNativeRoot } from "../engines/native-access.ts";
import { verifyTurnRoot } from "../engines/turn-access.ts";
import { verifyTurnPageRoot } from "../engines/turn-page-access.ts";
import { parseSolverInput, caseTreeHash } from "./model.ts";
import { allCombos } from "../../src/modules/analysis/content.ts";
import { hash } from "../store.ts";
import {
  solverModel,
  hasStreetMenus,
} from "../../contracts/solver/model-capabilities.ts";

import { validateNode } from "./native-node.ts";
export { validateNode } from "./native-node.ts";
export type { NativeNode } from "./native-node.ts";

export function validateRealArtifacts(
  state: RuntimeState,
  read: (reference: Ref) => Buffer,
  nativeFile?: (reference: Ref) => {
    path: string;
    hash: string;
    bytes: number;
  },
) {
  if (!state.real) return;
  const fixed = <T extends { ref: Ref }>(
    record: Record<string, T>,
    reference: Ref,
  ) => {
    const v =
      record[`${reference.id}@${reference.version}`] ?? record[reference.id];
    if (!v || v.ref.contentHash !== reference.contentHash)
      throw Error("ARTIFACT_INCOMPLETE: fixed reference missing");
    return v;
  };
  const parseInput = (bytes: Buffer) =>
    parseSolverInput(JSON.parse(bytes.toString()));
  for (const spec of Object.values(state.real.specs)) {
    const bytes = read(spec.input);
    if (hash(bytes) !== spec.inputHash)
      throw Error("ARTIFACT_INCOMPLETE: input bytes changed");
    const input = parseInput(bytes);
    const c = fixed(state.real.cases, spec.situation),
      ranges = spec.ranges.map((r) => fixed(state.ranges, r));
    const expectedRanges = ranges.map((r) =>
      Object.fromEntries(
        Object.entries(r.weights).map(([k, v]) => [k, v / 10000]),
      ),
    );
    if (
      hash(input.ranges) !== hash(expectedRanges) ||
      hash(input.board) !== hash(c.board) ||
      input.pot !== c.pot ||
      input.stack !== c.stack ||
      (input.schemaVersion === 8 || input.schemaVersion === 9
        ? !hasStreetMenus(c.turn) ||
          c.turn.kind !== solverModel(input.schemaVersion).targetModel ||
          !!c.tree ||
          hash(input.streetMenus) !== hash(c.turn.streetMenus)
        : input.schemaVersion === 7
          ? !c.turn ||
            c.turn.kind !== "hu-wide-postflop/7" ||
            !!c.tree ||
            hash(input.treeLines) !== hash(c.turn.treeLines) ||
            hash(input.turnBets) !== hash(c.turn.turnBets) ||
            hash(input.riverBets) !== hash(c.turn.riverBets)
          : input.schemaVersion === 3 ||
              input.schemaVersion === 4 ||
              input.schemaVersion === 5 ||
              input.schemaVersion === 6
            ? !c.turn ||
              hasStreetMenus(c.turn) ||
              input.schemaVersion !==
                (c.turn.kind === "hu-flop/6"
                  ? 6
                  : c.turn.kind === "hu-flop/5"
                    ? 5
                    : c.turn.kind === "hu-turn/4"
                      ? 4
                      : 3) ||
              !!c.tree ||
              hash(input.turnBets) !== hash(c.turn.turnBets) ||
              hash(input.riverBets) !== hash(c.turn.riverBets) ||
              ((input.schemaVersion === 5 || input.schemaVersion === 6) &&
                hash(input.flopBets) !== hash(c.turn.flopBets))
            : input.schemaVersion === 2
              ? !!c.turn ||
                !c.tree ||
                hash(input.treeLines) !== hash(c.tree.lines)
              : input.schemaVersion !== 1 ||
                !!c.turn ||
                !!c.tree ||
                input.sizes[0][0] !== `${c.betPercent}%`) ||
      (spec.constraints.kind === "none"
        ? input.locks.length !== 0
        : ![2, 7].includes(input.schemaVersion) ||
          input.locks.length !== 1 ||
          hash(input.locks) !== spec.constraints.allocationsHash ||
          hash(input.locks[0].path) !== hash(spec.constraints.path)) ||
      spec.treeHash !== caseTreeHash(c) ||
      spec.scope !==
        (input.schemaVersion === 8 || input.schemaVersion === 9
          ? input.board.length === 3
            ? "given-range-flop-subgame"
            : input.board.length === 4
              ? "given-range-turn-subgame"
              : "given-range-river-subgame"
          : input.schemaVersion === 7
            ? input.board.length === 3
              ? "given-range-flop-subgame"
              : "given-range-turn-subgame"
            : input.schemaVersion === 3 ||
                input.schemaVersion === 4 ||
                input.schemaVersion === 5 ||
                input.schemaVersion === 6
              ? input.schemaVersion === 5 || input.schemaVersion === 6
                ? "given-range-flop-subgame"
                : "given-range-turn-subgame"
              : "given-range-river-subgame") ||
      input.limits.targetExploitability !==
        (c.pot * spec.targetNashConvPotFraction) / 2
    )
      throw Error("ARTIFACT_INCOMPLETE: specification binding differs");
  }
  const canonical = new Map(
    allCombos.flatMap((c) => [
      [c, c],
      [c.slice(2) + c.slice(0, 2), c],
    ]),
  );
  const paths = [[], [0], [0, 0], [1], [1, 0], [1, 1]];
  for (const solution of Object.values(state.real.solutions)) {
    const spec = fixed(state.real.specs, solution.spec),
      input = parseInput(read(spec.input)),
      summary = JSON.parse(read(solution.summary).toString()) as {
        engineCommit: string;
        algorithm: string;
        identity: { specHash: string };
        privateCards: [string[], string[]];
        iterations: number;
        exploitability: number;
        stopReason: string;
        input?: unknown;
        valueModel?: string;
        targetModel?: string;
      };
    if (
      summary.engineCommit !== spec.engineCommit ||
      summary.algorithm !== spec.algorithm ||
      summary.identity.specHash !== spec.inputHash ||
      summary.iterations !== solution.iterations ||
      summary.iterations > input.limits.maxIterations ||
      !Number.isFinite(summary.exploitability) ||
      solution.nashConvBb !== 2 * solution.exploitabilityBb ||
      solution.exploitabilityBb !== summary.exploitability / 100 ||
      solution.stopReason !== summary.stopReason ||
      solution.metricDefinition.quality !==
        (spec.constraints.kind === "fixed-public-bet"
          ? "fixed-public-prefix-half-constrained-nashconv"
          : "unraked-nashconv-equals-two-times-native-exploitability")
    )
      throw Error("ARTIFACT_INCOMPLETE: result binding differs");
    if (
      (input.schemaVersion === 8 || input.schemaVersion === 9) &&
      (spec.valueModel !== solverModel(input.schemaVersion).valueModel ||
        summary.valueModel !== spec.valueModel ||
        summary.targetModel !== solverModel(input.schemaVersion).targetModel ||
        (summary.stopReason === "quality-target" &&
          summary.exploitability > input.limits.targetExploitability))
    )
      throw Error(
        "ARTIFACT_INCOMPLETE: general postflop model or quality binding differs",
      );
    const file = solverModel(input.schemaVersion).fileBacked
      ? nativeFile?.(solution.native)
      : undefined;
    const native = file ? undefined : read(solution.native);
    if (
      native &&
      (native.length < 5 ||
        !native
          .subarray(0, 5)
          .equals(Buffer.from([0xfc, 0x90, 0x57, 0xf1, 0x09])))
    )
      throw Error("ARTIFACT_INCOMPLETE: native header differs");
    for (const p of [0, 1] as const) {
      const cards = summary.privateCards[p].map((c) => canonical.get(c));
      const expected = Object.entries(input.ranges[p])
        .filter(([, v]) => v > 0)
        .map(([c]) => c);
      if (
        cards.some((c) => !c) ||
        new Set(cards).size !== cards.length ||
        cards.length !== solution.handCounts[p] ||
        hash([...cards].sort()) !== hash(expected.sort())
      )
        throw Error("ARTIFACT_INCOMPLETE: private-card mapping differs");
    }
    if (
      input.schemaVersion === 3 ||
      input.schemaVersion === 4 ||
      input.schemaVersion === 5 ||
      input.schemaVersion === 6 ||
      input.schemaVersion === 7 ||
      input.schemaVersion === 8 ||
      input.schemaVersion === 9
    ) {
      if (hash(summary.input) !== hash(input))
        throw Error("ARTIFACT_INCOMPLETE: turn summary input differs");
      if (
        solution.queryModel !== solverModel(input.schemaVersion).queryModel ||
        solution.nodes.length !== 0
      )
        throw Error("ARTIFACT_INCOMPLETE: unexpected turn projection");
      const context = {
        ...(file ? { nativeFile: file.path } : { bytes: native! }),
        nativeHash: file?.hash ?? hash(native!),
        inputHash: spec.inputHash,
        counts: solution.handCounts,
        cards: summary.privateCards,
        board: input.board,
        ...(input.schemaVersion === 5 ||
        input.schemaVersion === 6 ||
        input.schemaVersion === 7 ||
        input.schemaVersion === 8 ||
        input.schemaVersion === 9
          ? { version: input.schemaVersion as 5 | 6 | 7 | 8 | 9 }
          : {}),
      };
      if (input.schemaVersion >= 4) verifyTurnPageRoot(context);
      else verifyTurnRoot({ ...context, bytes: native! });
      continue;
    }
    if (input.schemaVersion === 2) {
      if (
        solution.queryModel !== "native-paged/2" ||
        solution.nodes.length !== 0
      )
        throw Error("ARTIFACT_INCOMPLETE: unexpected general tree projection");
      verifyNativeRoot({
        bytes: native!,
        nativeHash: hash(native!),
        inputHash: spec.inputHash,
        counts: solution.handCounts,
        cards: summary.privateCards,
      });
      continue;
    }
    if (solution.queryModel)
      throw Error("ARTIFACT_INCOMPLETE: legacy query model differs");
    for (let i = 0; i < paths.length; i++) {
      const page = solution.nodes[i];
      if (!page || hash(page.path) !== hash(paths[i]))
        throw Error("ARTIFACT_INCOMPLETE: node index differs");
      const node = validateNode(
        JSON.parse(read(page.artifact).toString()),
        solution.handCounts,
      );
      if (hash(node.path) !== hash(page.path))
        throw Error("ARTIFACT_INCOMPLETE: node path differs");
    }
  }
}
