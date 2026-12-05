import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { hash } from "../store.ts";
import {
  validateStrategyPack,
  canonicalCombo,
  pathKey,
} from "../../src/modules/play/strategy.ts";
import type {
  StrategyPack,
  StrategySummary,
} from "../../src/modules/play/strategy.ts";
import type {
  ReviewInput,
  ReviewNode,
  HeroReferenceRange,
} from "../../src/modules/play/review.ts";
import type { BotTheoryAudit } from "../../src/modules/play/bot-theory.ts";
import {
  FixedTablePolicyEngine,
  HeadsUpPolicyEngine,
  PolicyRegistry,
  type PolicyAction,
  type PolicyEngine,
  type LegalAction,
} from "../../engines/policy-core/index.ts";
import {
  policyContext,
  policyReason,
  localizeRange,
  type HeroReferenceOptions,
} from "../../src/modules/play/standard-hero-range.ts";

const formatAction = (a: PolicyAction) =>
  a.kind === "raise" ? `Raise(${a.amount})` : a.kind;

export class StrategyService {
  private db: DatabaseSync;
  readonly policy = new PolicyRegistry().register(
    new FixedTablePolicyEngine([]),
  );
  private policySources = "";
  constructor(directory: string) {
    this.db = new DatabaseSync(join(directory, "strategies.sqlite"));
    this.db.exec(
      "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS packs(hash TEXT PRIMARY KEY, summary TEXT NOT NULL, document TEXT NOT NULL)",
    );
    this.refreshPolicy();
  }
  private refreshPolicy() {
    const accepted = this.list().filter(
      (s) => s.status === "accepted" && s.source.kind !== "synthetic-test",
    );
    const key = accepted.map((s) => s.hash).join("|");
    if (key === this.policySources) return;
    const sources = accepted.map((s) => ({
      hash: s.hash,
      pack: this.get(s.hash).pack,
    }));
    this.policy.replace(new FixedTablePolicyEngine(sources));
    this.policySources = key;
  }
  usePolicy(engine: PolicyEngine) {
    try {
      this.policy.get(engine.id);
      this.policy.replace(engine);
    } catch {
      this.policy.register(engine);
    }
    this.policy.use(engine.id);
  }
  attachNativePolicy(engine: PolicyEngine) {
    const previous = this.policy.id;
    try {
      this.policy.get(engine.id);
      this.policy.replace(engine);
    } catch {
      this.policy.register(engine);
    }
    const shared = new HeadsUpPolicyEngine(
      () => this.policy.get("fixed-table/1"),
      () => this.policy.get(engine.id),
    );
    try {
      this.policy.get(shared.id);
      this.policy.replace(shared);
    } catch {
      this.policy.register(shared);
    }
    if (previous === "fixed-table/1") this.policy.use(shared.id);
  }
  list(): StrategySummary[] {
    return (
      this.db
        .prepare("SELECT summary FROM packs ORDER BY rowid DESC LIMIT 100")
        .all() as { summary: string }[]
    ).map((r) => JSON.parse(r.summary));
  }
  private get(key: string) {
    const row = this.db
      .prepare("SELECT summary,document FROM packs WHERE hash=?")
      .get(key) as { summary: string; document: string } | undefined;
    if (!row) throw Error("策略包固定哈希不存在");
    const pack = JSON.parse(row.document) as StrategyPack;
    if (hash(pack) !== key) throw Error("策略包内容校验失败");
    return { pack, summary: JSON.parse(row.summary) as StrategySummary };
  }
  import(raw: unknown) {
    const pack = validateStrategyPack(raw),
      key = hash(pack);
    const existing = this.db
      .prepare("SELECT summary FROM packs WHERE hash=?")
      .get(key) as { summary: string } | undefined;
    if (existing) return JSON.parse(existing.summary) as StrategySummary;
    const summary: StrategySummary = {
      hash: key,
      id: pack.id,
      version: pack.version,
      name: pack.name,
      nodes: pack.nodes.length,
      status: "candidate",
      source: pack.source,
    };
    this.db
      .prepare("INSERT INTO packs VALUES(?,?,?)")
      .run(key, JSON.stringify(summary), JSON.stringify(pack));
    return summary;
  }
  accept(key: string, evidence: string) {
    const { pack, summary } = this.get(key);
    if (summary.status === "accepted") {
      if (summary.acceptance !== evidence)
        throw Error("固定版本的核验记录不可覆盖，请导入新版本");
      this.refreshPolicy();
      return summary;
    }
    if (pack.source.kind === "synthetic-test")
      throw Error("合成测试包不得接纳为产品评价来源");
    const model = pack.source.model;
    if (
      model &&
      (model.bestResponseGapBb > model.targetGapBb ||
        model.leafDriftPotFraction > model.maxLeafDriftPotFraction ||
        model.zeroSumResidualBb > model.maxZeroSumResidualBb)
    )
      throw Error("模型求解未达到预先声明的收敛或叶子漂移质量门");
    if (evidence.trim().length < 20)
      throw Error("需要填写实际核验依据、范围及限制（至少20字符）");
    summary.status = "accepted";
    summary.acceptance = evidence;
    this.db
      .prepare("UPDATE packs SET summary=? WHERE hash=?")
      .run(JSON.stringify(summary), key);
    this.refreshPolicy();
    return summary;
  }
  query(
    key: string,
    path: StrategyPack["nodes"][number]["path"],
    combo: string,
  ) {
    const { pack, summary } = this.get(key);
    const node = pack.nodes.find((n) => pathKey(n.path) === pathKey(path));
    if (!node) return { summary, availability: "off-tree" };
    if (node.validation && node.validation.status !== "qualified")
      return {
        summary,
        availability: "quality-insufficient",
        validation: node.validation,
      };
    const row = node.rows[canonicalCombo(combo)];
    return {
      summary,
      availability: row ? "available" : "unavailable",
      actions: node.actions,
      row,
      continuation: node.continuation,
    };
  }
  reference(input: ReviewInput, frozen?: string | null) {
    return this.referenceForDepth(input.snapshot, frozen);
  }
  heroReference(
    input: ReviewInput,
    options: HeroReferenceOptions,
    frozen?: string | null,
  ): HeroReferenceRange {
    this.refreshPolicy();
    if (frozen === null)
      return {
        status: "unavailable",
        approximate: false,
        adjustments: [],
        path: [],
        reason: "此报告没有匹配的固定标准来源。",
      };
    const context = policyContext(input);
    if (frozen) context.sourceHash = frozen;
    return localizeRange(this.policy.range(context, options));
  }
  decideBot(
    input: ReviewInput,
    unitRandom: number,
    legal: readonly LegalAction[],
  ) {
    this.refreshPolicy();
    return this.policy.decide(
      policyContext(input),
      input.snapshot.heroCards,
      unitRandom,
      legal,
    );
  }
  auditBot(handId: string, inputs: ReviewInput[]): BotTheoryAudit {
    this.refreshPolicy();
    return {
      engineId: this.policy.id,
      handId,
      nodes: inputs.map((input) => {
        const context = policyContext(input);
        const actual: PolicyAction = {
          position: context.position,
          kind: input.chosen.kind,
          ...(input.chosen.kind === "raise"
            ? { amount: input.chosen.amount }
            : {}),
        };
        const result = this.policy.compare(
          context,
          input.snapshot.heroCards,
          actual,
        );
        return {
          sequence: input.sequence,
          actor: input.chosen.actor,
          position: context.position,
          street: input.snapshot.street,
          board: input.snapshot.board,
          combo: input.snapshot.heroCards.join(""),
          action: formatAction(actual),
          bigBlind: context.bigBlind,
          ...result,
          reason: policyReason(result.reason),
          actions: result.actions?.map((a) => ({
            ...a,
            action: formatAction(a.action),
          })),
        };
      }),
    };
  }
  referenceForDepth(
    profile: { players: number; stackBb?: number },
    frozen?: string | null,
  ) {
    if (profile.players !== 2 || frozen === null) return;
    const candidates = frozen
      ? [this.get(frozen)]
      : this.list()
          .filter((s) => s.status === "accepted")
          .map((s) => this.get(s.hash));
    return candidates.find(
      ({ pack, summary }) =>
        summary.status === "accepted" &&
        pack.rules.stackCentibb === (profile.stackBb ?? 100) * 100,
    );
  }
  evaluate(
    input: ReviewInput,
    frozen?: string | null,
  ): Partial<ReviewNode> | undefined {
    this.refreshPolicy();
    if (frozen === null) return;
    const context = policyContext(input);
    if (frozen) context.sourceHash = frozen;
    const actual: PolicyAction = {
      position: context.position,
      kind: input.chosen.kind,
      ...(input.chosen.kind === "raise" ? { amount: input.chosen.amount } : {}),
    };
    const result = this.policy.compare(
      context,
      input.snapshot.heroCards,
      actual,
    );
    if (result.status !== "available" || !result.source || !result.actions)
      return;
    const summary = this.list().find((s) => s.hash === result.source!.hash);
    const source = summary ? this.get(summary.hash).pack : undefined;
    const reference = {
      id: source?.id ?? this.policy.id,
      hash: result.source.hash,
      name: result.source.name,
    };
    if (result.gapBb === undefined)
      return {
        status: "facts",
        reason: "来源只有策略频率，没有完整行动EV；不计算EV损失。",
        reference,
        referenceStrategy: result.actions.map((a) => ({
          action: formatAction(a.action),
          frequency: a.frequency,
        })),
      };
    const actions = result.actions.map((a) => ({
      action: formatAction(a.action),
      frequency: a.frequency,
      evBb: a.evBb!,
    }));
    return {
      status: "completed",
      quality: source?.source.model
        ? "bounded-model-reference"
        : "source-declared",
      actions,
      chosenIndex: result.actions.findIndex(
        (a) => formatAction(a.action) === formatAction(actual),
      ),
      gapBb: result.gapBb,
      reference,
      coverage: {
        source: "declared-reference",
        actions: "partial",
        continuation: "reference-tree",
        missingActions: ["参考树之外的合法尺寸"],
        evidence: [
          result.source.hash,
          ...(source ? [source.source.originalSha256] : []),
        ],
      },
      reason: `使用中央理论引擎 ${this.policy.id} 的精确参考；${source?.source.model ? "近似价值模型内结论，非完整扑克GTO。" : ""}低频本身不判错，差值仅限该来源的同节点行动集。`,
    };
  }
  close() {
    this.db.close();
  }
}
