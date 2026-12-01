# HU Solver 收尾、上游学习与数据恢复门

2026-12-01。状态：**本轮代码与限定工程门完成；HU独立标准来源恢复门阻断，不能宣布HU完整成熟或全部验收完成。** 六人桌正式数据/模型升级按用户最新指示冻结，现有实验练习保留；不要求三人以上同时求解。

## 任务卡

| 字段 | 本轮固定范围 |
| --- | --- |
| 用户行为 | 优先完成原生HU的可靠求解/复盘；现金桌与常规非赏金MTT区分目标；缺数据时冻结六人正式升级 |
| 产品基线 | `ed6f233ea9294ba4513dfe10933058a919566f8b`，原固定Solver源`20d3acc9a07c286993554c5cfdf56e6d4d9aa9ee` |
| 主Agent所有权 | 产品源桌上下文、Bot输入/报告集成和对应测试；本文件、状态/计划及本地提交；Solver独立worktree的离线效用库/CLI/oracle/源仓文档 |
| 子Agent所有权 | [上游审查](solver-upstream-research-2026-12-01.md)与`.artifacts/solver-upstream-research-20261201/`，后续只读代码复核；一主一子，无递归 |
| 保持只读 | Pio原件、旧导出/审计/候选、旧固定解、Bot冻结发行、正式策略数据库；不改同伴旧任务包，不切共享产品分支 |
| 主验收 | HU真实原生三街报告及恢复、源桌位置/金额和拒绝状态；ICM精确数值与最终两人换算；质量、来源与范围门不放宽 |
| 停止与重开 | 已验证代码冻结；只在恢复固定HU来源、取得额外数据或发现具体失败时重开对应门，不以缺EV补0或用模型名冒充完整GTO |

## 上游理解与选择

[限定审查与固定提交证据](solver-upstream-research-2026-12-01.md)核对5仓34文件及作者论文/社交线索。保留现有 b-inary `9d1509fe5077d019825f833eed04b16d342dfda1`，无需为当前目标另fork重复内核。TexasSolver可作隔离数值对照候选，OpenSpiel可作小博弈oracle候选；未安装/运行第三方实现。其他六人候选的菜单裁剪、近似终态/范围、强度或许可缺口不因仓库公开而消失。

当前内核的可审查理解如下，不将阅读文档表述为绝对“完全理解”或完整扑克认证：

| 层 | 本项目实际语义及不能混淆的事项 |
| --- | --- |
| 公共树 | 给定双方范围、公开牌、底池、有效筹码和离散行动树；产品还须保留原桌/原点，树内求解不自动补齐离树尺寸 |
| 私牌/阻断 | 两方逐组合reach；终态用兼容组合权重，chance/suit映射必须同步还原；花色等价不同于剪除低权重手牌 |
| DCFR | 固定上游交替更新、regret matching与累计平均策略；当前实现按两席遍历，不能直接将人数改6；预算耗尽不同于质量达标 |
| 终态与EV | 上游内部半底池收益基准与产品当前节点/沉没投入原点不同，须经既有账本映射；未知EV不能因fold约定补0 |
| 质量 | 无抽水两人零和的BR/NashConv口径有明确前提；rake或有旁观者的ICM须独立定义/核验目标，不能沿用旧保证 |
| 制品与产品 | 输入/引擎/原生制品固定摘要，分页/恢复读取同解；来源接纳、作业发布与答案权限属于产品业务服务 |

六人原桌已弃牌4人后形成HU，与原生HU的翻前来源不等价。bunching只在声明的各席范围因子下处理弃牌牌张效应，不等于恢复任意联合后验；资源也不能塞入未预检的旧profile预算。此类正式升级当前冻结。

## 已落地行为

### 产品：HU来源上下文与现有局部模型

新增[heads-up-context.ts](../../src/modules/play/heads-up-context.ts)，将原桌位置/物理席位明确映射到OOP/IP，保存当前公共历史、规则版本、公开牌、源底池、匹配底池、待跟注、无法赢取的超额和有效筹码。上下文只读取当前公开信息，不读取Hero/对手私牌、已揭牌或未来牌。

[Bot输入](../../runtime/game/bot-review-input.ts)复用该映射并检查Hero/行动者；[报告集成](../../runtime/game/auto-review.ts)将其冻结到`sourceTableContext`并参与来源缓存身份。旧报告没有该字段时保持未知，不根据新模型追写。完整范围、profile7当前街多尺度/未来过牌、旧容量门及正式翻前接纳门不变。

15个六人位置对×6物理轮转×双方Hero×3街×有/无待跟注，共1080个纯函数场景通过；另由真实PokerKit0.7.8重放180个前缀，再验证1080个物理投影。它们只证明上下文与账本适配；既有实验六人路径仍标注未建模弃牌相关性，**不解除六人正式数据冻结**。第三名已全下但仍有摊牌资格时仍拒绝两方模型。

### Solver源仓：离线价值工具与最终两人ICM

独立worktree：`E:\riverline-solver-worktrees\solver-utility-20261201`；分支`codex/solver-utility-20261201`；本地提交 **`74762378e0b1bfba01a973a72c32f296b21be769`**。没有切换原源仓main或推送。源码、复现与限制见该worktree的`docs/UTILITY-MODELS.md`。

新增独立`riverline-utility/1` JSONL工具：

- 全场1–20人的精确ICM子集DP，字段必须完整；超容量、外桌筹码缺失不截断/补齐。
- 已结算cash筹码/BB与明确已扣rake守恒；不臆造房间抽水、边池或奇数筹码规则。
- 常规非赏金MTT终态权益：全场筹码、当前桌映射、明确淘汰顺序/并列奖金；保留未参战者权益变化。
- **全场恰剩两人**的ICM仿射换算：同节点合格chipEV相对行动值乘`(冠军奖金−亚军奖金)×BB/全场筹码`。缺EV、未合格或原点未知拒绝；只转换相对价值，不伪造绝对权益。

该工具成功响应仍为`strategySolved:false`。它尚未接入产品MTT UI/MCP评分，也未改变旧worker或产品组件锁。当前产品仍使用原`20d3acc…`固定快照；只有后续真正接入该工具时，才按源仓精确提交映射文件、更新锁并验证产品旅程。

## HU仍然缺少的完成门

| 门 | 当前结果 | 恢复/后续条件 |
| --- | --- | --- |
| 本机HU独立标准来源 | 本次默认`.data/riverline-s1/local/strategies.sqlite`只读查询未找到已接纳100BB包；历史默认原包目录也不存在 | 恢复H04四份`hu-{100,50,30,20}bb-final-2000.pack.json`及来源材料，核对[固定验收哈希](../solver/validation/hu-preflop-initial-2026-11-27.json)，先在隔离目录跑统一导入/接纳/切换门，再按明确授权恢复本机库；不把Git当数据备份 |
| 更高可信HU参考 | Pio仅未认证频率，编码/原树语义/质量/用途依据未完成，无行动EV | 按[既有Pio任务包](hu-pio-solver-data-2026-11-30.md)取得可读原树或供应方导出；不重复Free限制，不补0 |
| HU cash有抽水 | 固定产品是无抽水模型；离线工具只核验已结算rake | 明确rate/cap/舍入/no-flop-no-drop规则，新增独立模型/质量门后产品接入，不改变旧无抽水原义 |
| HU常规MTT | 最终两人精确相对换算的源工具通过；产品赛事参数/报告入口未接 | 合格chipEV来源+全场恰剩两人+明确奖金/原点后接同一产品服务与UI；当前单挑但全场仍多人时，不能套此换算 |
| 丰富未来街/整手值 | 当前仍是声明的有限树模型；局部EV差不能相加 | 独立扩树资源/数值门、同解路径与覆盖验收；不把现有profile7表述为任意完整全街GTO |
| 浏览器全旅程 | 本轮精确频率矩阵/超池树浏览器门通过 | 11月29日记录的全部工作台、Bot全街报告、390px和返回旅程仍需对应门；不能用本轮单例替代 |

本轮没有安装/接纳新策略包，也没有替换旧报告或固定解。此前文档的“四档已安装”属于11月27日历史环境，恢复后的本机可用性须重新核对，不能当作当前实测。

## 唯一验收记录

环境：Windows PowerShell、Node24.15.0、既有Python3.14.3/PokerKit0.7.8、源仓脚本加载Rust1.85.1及固定Cargo.lock；无安装、外部fork/推送、部署或参赛。产品测试各用独立临时目录；浏览器端口5217和`.artifacts/heads-up-context-20261201/browser-data`独占，未复用用户业务数据。

| 实际命令/门 | 结果与适用范围 |
| --- | --- |
| 源仓 `node scripts/solver-tool.mjs test` | 初版工具的既有22项+新增8项共30项通过；后增最终两人换算仅影响utility，复用其余证据 |
| 源仓 `utility-test`、`utility-build`、`fmt`、`clippy` | 最终9项utility测试、release构建、格式及警告门通过 |
| 源仓 `python -X utf8 benchmarks/solver/utility_model_oracle.py --binary engines/postflop/target/release/utility-model.exe --output .artifacts/utility-model-20261201/oracle-final.json` | 独立Fraction完整名次枚举：82请求，71有效/11拒绝，1848值，最大绝对误差`4.0182e-12`；20人容量与64KiB行门通过；不表示策略求解认证 |
| 产品 `node --import tsx --test tests/game/heads-up-context.test.ts` 与 `heads-up-rules.test.ts` | 6项通过；1080单元场景、PokerKit180前缀/1080位置投影及拒绝/信息隔离门 |
| 产品定向native门：`bot-review.test.ts`、`bot-review-input.test.ts`、`auto-review.test.ts`、`wide-postflop-application.test.ts` | 7项实际通过，包括HU三街Bot有限行动EV、报告版本/旧字段恢复、原生分页及重启。第8项“切换到独立标准来源”因缺H04包`ENOENT`未通过，不能写成全组通过 |
| 产品 `npm run solver:build` | 修复旧本机exe与已固定源码不一致：原exe为11月27日构建，profile7命令拒绝；按当前锁定快照重建后上述HU门通过。新exe SHA256=`c8ffe3d1c1bfd7046d74913f95f6d18dc2fcc69a1c2afd1fab984195a53aa56a` |
| 产品 `npm run typecheck`、`npm run build`、`npm run components:check` | 通过；98个固定组件摘要一致，没有更新锁或追源仓main |
| 产品 `node scripts/test-first-round.mjs real-solver.spec.ts --grep 'Matrix opens'` | 1项浏览器实际通过（7.3秒），精确组合频率与原生超池树；隔离目录/端口，不代表全部旧旅程重验 |
| 独立子Agent代码复核 | 数值/金额/资格边界与最终两人换算未发现阻断或高风险问题；静态审查，不代替动态门 |
| 本地链接/命令/JSON、暂存审阅和`git diff --check` | 收尾检查；本地提交见交付信息，不提交日志、参考数据、依赖或原生制品 |

产品日志在忽略目录`.artifacts/heads-up-context-20261201/`；上游34文件及Fraction反例证据在`.artifacts/solver-upstream-research-20261201/`。初始产品集成批次13项中11通过/1旧exe失败/1缺来源跳过；重建后只重跑受影响native门并扩大一个profile7恢复门，7通过/1来源文件缺失。失败原因和范围保留，不重复重跑缺数据条件。

功能冻结：当前交付为HU工程可靠性与离线MTT数学基座，六人正式升级冻结。下一步是恢复可核验HU来源及完成最终两人ICM产品接入；本记录不宣称完整HU GTO、完整MTT或六人成熟支持。
