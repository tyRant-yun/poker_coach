# HU参考体验 Solver线：S1阶段验收

最新增量（2026-12-03）：**S1.1满缓存open事务修复已完成**，源提交`5c674866f746005ee3000e0eaf5ab5f0989e17f3`，新二进制SHA和独立集成清单见文末S1.1记录。以下S1原收据/蓝图/handoff保持原值，不改写旧验收；S2仍未启动。

2026-12-02。**S1完成并本地提交；S2未启动，列为下一增量。计算窗口已释放，本次不重开重型工作。** 产品尚未集成，不能把源仓交付写成练习/复盘体验已上线。

## 固定任务、所有权与版本

共享架构与门以[主任务包](hu-reference-experience-2026-12-02.md)和[蓝图schema](../../contracts/reference/hu-blueprint-v1.schema.json)为准。该schema SHA256=`fe41b81d8b10b354956d98a32096ff63b8044b5f85899143700c573ba732ca3d`，本线只读，源仓保留逐字节副本，没有修改共享合同。

- 源工作树：`E:/riverline-solver-worktrees/hu-reference-20261202`，分支`codex/hu-reference-20261202`，严格基于`1bd0fcc2c467fe263e5d99e880e486de060be7fe`；保留`7476237` utility工作树，不切共享源仓分支。
- 本地提交：**`b56a7a6eb16d9928d6897bb513f25b997e911a46`**，12个源码/合同副本/测试/文档文件，无原始CFR、蓝图、依赖、日志或原生解入Git。
- 本线产品写入仅本记录和`.data/reference-candidates/hu-experience-solver-20261202/`。未写runtime/UI/组件快照/锁/总状态/计划、Bot或旧CFR/证据；本轮未派子Agent、安装、推送、部署、参赛或启动共享产品服务。
- 全部编译和重型检查在本线`compute-window.json=busy`期间进行；[计算窗口](../../.data/reference-candidates/hu-experience-solver-20261202/compute-window.json)现为`released`，释放后只整理轻量文档/交付元数据，不重跑编译、基准或求解。

原件身份沿用只读`pio-usable-20261201/full-recovery-receipt.json`的17源。既有109项Python、两包98转牌、4666权益与当前严格读器证据复用，未因等待商业Pio认证而阻止候选开发，也未重新认证原始策略或缓存行动EV。

## 可消费交付

入口为[handoff.json](../../.data/reference-candidates/hu-experience-solver-20261202/handoff.json)，`status=complete`。其schemaSHA、两份蓝图绝对路径/文件SHA/treeHash经真实schema、语义、原生逐行、范围、来源和规则门后才原子发布。Bot可只读加载，不需要在线访问CFR。

| 独立场景 | 原件 | 蓝图决定/动作菜单项 | 字节 | 首入菜单（centibb，原顺序） |
| --- | --- | ---: | ---: | --- |
| `old-limp` | `100bb_25x_Limp.cfr`，源SHA `2ee5511cefb6fd95023a569aaec25b8abc54095c3ecbf96238665dd6619f1e57` | 12 / 33 | 143576 | raiseTo250 / call / fold |
| `new-no-rake` | `HU_NoRake/100bb_HU.cfr`，源SHA `64da6e054b9c4e29e2085e938b97749a52720691e0122711d2f28b2894112098` | 23 / 66 | 264467 | raiseTo300 / raiseTo250 / raiseTo200 / call / fold |

不同来源/菜单不合并，文件实际SHA和treeHash见handoff。两份均为`cfr-candidate`、`zero-assumed`，不是已接纳StrategyPack或完整GTO。所有169类、1326组合、根因子与完整菜单显式保存；没有actionEV。原生`limp`映射到合同的公开`call`，call不带歧义金额；账本单列本次增投与raise-to。

其余发布文件：

- [总manifest](../../.data/reference-candidates/hu-experience-solver-20261202/manifest.json)、[总STATUS](../../.data/reference-candidates/hu-experience-solver-20261202/STATUS.json)：固定各交付文件SHA、来源提交和S1/S2状态。
- [17源能力目录](../../.data/reference-candidates/hu-experience-solver-20261202/s1-v1/catalog.json)：全部严格重读/SHA校验；6源可表达为v1，另外11源不强塞100BB/无费用配置。所有6份有抽水原件明确`fee-model-unsupported`；其他深度仍可原生读取，但v1拒绝。
- [集成允许文件与精确SHA](../../.data/reference-candidates/hu-experience-solver-20261202/integration-files.json)：13项，包括原1bd0fcc的resolver依赖，防止主负责人只复制新增模块而丢失读器基线。
- [主验收收据](../../.data/reference-candidates/hu-experience-solver-20261202/s1-v1/acceptance.json)、[索引回归](../../.data/reference-candidates/hu-experience-solver-20261202/index-cache-regression.json)、[最终二进制回验](../../.data/reference-candidates/hu-experience-solver-20261202/release-checks.json)。原件、大数据和收据均留本机忽略目录，Git不能代替备份。

## 实现与不变语义

源仓新命令（实际CLI）：

```powershell
engines/postflop/target/release/riverline-solver.exe export-cfr-blueprint source.cfr request.json new-directory
engines/postflop/target/release/riverline-solver.exe verify-cfr-blueprint new-directory EXPECTED_BLUEPRINT_FILE_SHA256
engines/postflop/target/release/riverline-solver.exe catalog-cfr catalog-request.json
engines/postflop/target/release/riverline-solver.exe serve-cfr-index
```

请求、schema和错误语义详见源工作树`docs/CFR-BLUEPRINT.md`。`export`固定expectedSha256、schemaSha、id/label、sourceKind和显式零抽水假设。原件单位必须整除为centibb；全源费用/第三投入字段检查，非100BB或不支持费用拒绝v1。逐节点候选概率来自严格读器，非法补余为unavailable，不补均匀/零；唯一菜单动作从结构确定为1，原生查询仍有`only-legal-action` origin，manifest另列对应offset。

新目录先写incomplete；临时文件sync+原子rename，完整写出/核验才complete，失败写failed，中断保留incomplete。外部固定的蓝图文件SHA、manifest哈希、状态中的文件SHA/treeHash和实际语义必须同时一致。重复目录拒绝，不覆盖旧制品。真数据只进入两个真实场景；损坏/合成测试目录不列入handoff。

索引服务每次open只读并校验一次，后续query以来源SHA引用不可变快照。LRU最多两项、640MiB记账，包含raw bytes/index和保守蓝图估算；不是OS硬内存隔离。错误SHA不建立handle，驱逐后明确拒绝旧handle；每批最多64查询，单页仍为32子节点或64范围行，JSONL每行最多1MiB。原`query-cfr`/`resolve-cfr`与profile1–7原义保留。

`handoff`沿精确公开动作路径更新两方独立reach因子，返回完整1326槽、公开账本、来源/树、公牌与联合兼容质量。只按明确公牌排除冲突，不筛真实私牌、不把对手边缘权重再乘一次；零到达、离树、缺失/非法祖先及正权重下溢明确拒绝。它是可研究输入，下游仍需街道/树/质量和资源预检，不能直接冒充已求解spec或评分。

## 实际验收与环境

环境为Windows、既有Python3.14.3/jsonschema/PokerKit0.7.8、Rust1.85.1、固定Cargo.lock和单线程。原始源只读，运行目录独占。旧19合同检查通过现有固定node_modules的本地junction复用，未安装依赖。源仓日志在其忽略目录`.artifacts/hu-reference-20261202/`。

| 门/真实命令 | 结果 |
| --- | --- |
| `node scripts/solver-tool.mjs test` | 最终33项Rust通过，0失败/跳过；含非法补余、唯一动作、物理组合域、非法路径、零到达、错误深度/schema以及complete状态SHA/tree绑定 |
| `node scripts/solver-tool.mjs format`、`fmt`、`build`、`clippy` | 固定工具链格式、release构建和Clippy通过；不改变原生求解算法 |
| `node --import tsx scripts/contracts-check.ts` | 旧12+宽翻牌3+profile7四项，共19个合同一致性门通过；共享蓝图另用实际JSON schema验证 |
| `python -X utf8 benchmarks/solver/cfr_blueprint_acceptance.py --binary engines/postflop/target/release/riverline-solver.exe --receipt E:/poker_coach/.data/reference-candidates/pio-usable-20261201/full-recovery-receipt.json --schema E:/poker_coach/contracts/reference/hu-blueprint-v1.schema.json --rules-python E:/poker_coach/.venv-rules/Scripts/python.exe --rules-helper E:/poker_coach/engines/rules/helper.py --output E:/poker_coach/.data/reference-candidates/hu-experience-solver-20261202 --run-id s1-v1` | 两个真实来源schema/独立treeHash通过；35节点×169，共5915牌类列、16731逐动作概率对照原生；两方完整范围在无公牌/AsKdQh下对照185640槽；双按钮70次PokerKit重放通过；两次导出的blueprint/manifest/STATUS逐字节一致 |
| 主验收拒绝门 | 原件/蓝图截断、manifest损坏、状态缺失/incomplete、非法频率、反序组合、错误source/schemaSHA、非100BB、全源费用、精确树外尺寸共12场景拒绝；重复目录不改原文件 |
| 索引补充回归 | 真实三来源LRU驱逐/旧handle拒绝、错误SHA后已知快照仍可查询、65批次和未知字段拒绝；最终缓存项数/记账不超限 |
| `python -X utf8 benchmarks/solver/cfr_blueprint_release_gate.py --binary engines/postflop/target/release/riverline-solver.exe --handoff E:/poker_coach/.data/reference-candidates/hu-experience-solver-20261202/handoff.json --schema E:/poker_coach/contracts/reference/hu-blueprint-v1.schema.json --rules-python E:/poker_coach/.venv-rules/Scripts/python.exe --rules-helper E:/poker_coach/engines/rules/helper.py --output E:/poker_coach/.data/reference-candidates/hu-experience-solver-20261202/release-checks.json` | 最终二进制回验两制品、35个AA列，独立再检查双按钮70前缀的198个行动菜单合法性；蓝图文件未改 |
| 源仓本地链接/共享schema副本SHA、`git diff --check`与暂存审阅 | 通过；本线产品记录仅交付主负责人，不暂存/提交产品或同伴文件 |

主验收/时延二进制SHA为`e582b65b7fbda32357a5723df9f8ec35864e7c82c1baa07a3ccb057b2168b407`。追加状态SHA/tree绑定专门回归后，最终二进制SHA为`1a96e84bd2fde726ba8e53e266897278a2d84328625da9ff16233245e1089e25`；33项Rust、Clippy与release回验均以最终版为准。query/handoff热路径未改，复用主验收逐列/范围/时延证据，不将旧二进制证据伪写为重跑。

| 延迟/内存指标 | 旧Limp | 新NoRake100 |
| --- | ---: | ---: |
| 蓝图字节 | 143576 | 264467 |
| 首次对象索引ms | 61.3624 | 68.1715 |
| 暖单手P95 ms（120样本） | 0.0618 | 0.0938 |
| 暖64范围行P95 ms（120样本） | 0.3405 | 0.3407 |
| 暖64手批次P95 ms（120样本） | 2.4814 | 3.2424 |
| 旧CLI单手冷调用ms（3样本） | 69.40–74.69 | 79.58–88.90 |

冷指新对象/新进程索引，未清空OS文件缓存；暖值包含Python↔原生JSONL、输出与解析，不只计函数内部。两来源峰值工作集177496064字节，三来源LRU回归峰值193052672字节；不是S2求解内存证明。单场景均远低于16MiB，暖单手/64行P95均低于100ms。

本轮修复的实际失败：初导出未将原生`limp`映射到合同call；空stats变体曾忽略未知字段，改为严格空对象；最终状态字段的SHA/tree绑定补回归时出现测试借用编译错误，已修正。各失败发生在本线新测试/隔离输出，未改原件或旧证据。完成数据发布前的源schema/逐行/范围门均实际通过，追加状态绑定没有更改蓝图内容。

## S2、产品集成与停止点

S1封版后按分阶段交付停止并释放窗口。**S2未启动，不记失败也不宣称已支持**：完整1128组合/方转牌一般下注/有界再加注、路径相关河牌菜单仍需新profile/协议、独立小oracle、2GiB/600秒预检、实际质量、保存/恢复与取消/中断/损坏门，下一增量另行调度。当前没有运行该大树或全翻牌一般未来树，没有剪范围凑旧门。

产品负责人后续以本线源提交和integration-files清单更新允许快照/组件锁、构建并验证UI/MCP；本线不直接集成。Bot可消费已发布两个候选蓝图，但频率一致不等于强度提升。产品练习—报告—研究—复练闭环、正式provider注册、同源结果/报告身份、信息隔离及其浏览器验收仍属主负责人，不能由本S1单独宣布完成。

## S1.1独立验收：失败open与重复open（2026-12-03）

主负责人在满缓存A/B下独立复现P2：S1在load/SHA验证前预驱逐，错误SHA使entries从2变1，A被驱逐；重复open也可能误移除另一项。[主负责人原始复现](../../.data/reference-candidates/hu-reference-solver-review-20261202/acceptance.json)保持只读。本次沿用同一隔离源工作树，保留额度中断前的`indexed.rs`/工具脚本修改；不重做S1。原S1的错误SHA小回归当时未覆盖满缓存，本节补足该边界，不将原记录追写成已覆盖。

**修复语义**：open先验证请求路径、文件大小、实际SHA和严格结构；失败不改已有缓存、LRU、记账或成功open计数。命中已缓存SHA也必须先验证请求文件，随后复用原不可变快照、刷新MRU；不再次编译蓝图、不驱逐另一项。只有成功准备、确定插入的新快照才在commit中按两项/640MiB记账提交驱逐；候选本身超过记账上限则原缓存不动。响应新增`validatedPathOnOpen`和`reusedSnapshot`，`opens`计成功验证的open请求数。

源提交：**`5c674866f746005ee3000e0eaf5ab5f0989e17f3`**（父提交`b56a7a6…`），4文件变更，源工作树干净。最终release二进制SHA256：**`990b0b6c68b361a13f18a66e66acb47d05336981d6e001d0cf77542b1037ab2c`**。没有改共享合同、产品业务/UI/快照/锁/主状态、Bot或S1发布数据，没有派子Agent、安装、推送或启动S2。

| 针对门/真实命令 | 实际结果 |
| --- | --- |
| `node scripts/solver-tool.mjs test-cfr-index` | 4通过、0失败、11过滤；含满缓存错误SHA/错路径/损坏/缺失/超限后A/B可查且LRU原序不变、重复A只刷新MRU、成功C才驱逐B、记账超限拒绝和容量驱逐门 |
| `node scripts/solver-tool.mjs format`、`fmt`、`build`、`clippy` | 固定Rust1.85.1/既有依赖环境通过；未运行全范围求解或旧整套策略验收 |
| `python -X utf8 benchmarks/solver/cfr_index_transactional_acceptance.py --binary engines/postflop/target/release/riverline-solver.exe --release-root E:/poker_coach/.data/reference-candidates/hu-experience-solver-20261202 --output E:/poker_coach/.data/reference-candidates/hu-experience-solver-20261202/s1.1-v1` | 最终release实际两源A/B小回归：5类失败open保持满缓存且两源仍可查；成功重复A复用、B保留；新增轻量合成C才按LRU驱逐B。7场景、11次真实AA列查询通过，C仅合成LRU测试，不是发布来源 |
| 旧制品完整性 | 15份S1发布文件SHA逐一不变，含两蓝图/各自manifest和STATUS、handoff、总发布/验收文件及原compute-window；没有覆盖旧收据或重新导出 |
| 差异/暂存与链接检查 | `git diff --check`、暂存审阅通过；本线产品文件仅更新本独占记录，源仓提交由主负责人按新清单集成 |

新版本独立文件位于`s1.1-v1/`：[验收收据](../../.data/reference-candidates/hu-experience-solver-20261202/s1.1-v1/acceptance.json)、[manifest](../../.data/reference-candidates/hu-experience-solver-20261202/s1.1-v1/manifest.json)、[STATUS](../../.data/reference-candidates/hu-experience-solver-20261202/s1.1-v1/STATUS.json)、[15项集成清单与精确SHA](../../.data/reference-candidates/hu-experience-solver-20261202/s1.1-v1/integration-files.json)。清单保留S1完整依赖，另列新回归脚本与已映射构建工具；`changedFromS1`供主负责人精准更新。原13项S1清单仍固定原提交，不覆盖。

中间内存：准备一份新候选时，原缓存、原件/索引及候选编译可能并存；640MiB只约束提交后缓存记账，不是硬RSS上限。真实小回归峰值工作集260124672字节，不能推广为所有原件的峰值。主负责人另指出的`compile`先展开再检查5000节点/16MiB问题已列**后续队列**，本次未修、未声称已前置；两份小蓝图不受影响。

新授权窗口从12月2日额度中断处于busy恢复，使用独立[compute-window-s1.1.json](../../.data/reference-candidates/hu-experience-solver-20261202/compute-window-s1.1.json)，已在finally原子released。旧窗口未改；本窗口释放后不再重开重型工作。未重跑109项Python、全量解码、原S1逐列/范围/时延、Bot对局或强度；相关数据语义未变，复用原证据。S1.1达到门即封版，产品Solver快照仍由主负责人集成。

主线后续：2026-12-03已将产品Solver组件及本机引擎固定到上述S1.1源提交，106项组件检查、3项真实IPC及两份蓝图CLI验证通过，详见[主线验收与接入](hu-reference-solver-review-2026-12-02.md)。产品P1界面与候选Bot注册仍待完成。
