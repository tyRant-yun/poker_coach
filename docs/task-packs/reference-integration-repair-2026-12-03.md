# HU 范围、EV 与 Bot 接入修复

2026-12-03。用户要求修复本轮发现的全部问题、追查根因、清理过时代码，并利用已有翻前/翻牌数据完成EV与多尺度建议，复用和升级原Bot。基线产品696965c，保留已有未提交来源研究文档及用户运行数据。

## 固定范围与所有权

- 主Agent独占产品合同、数据接纳/范围重建、报告/研究路径、UI、持久化、测试隔离、组件锁、集成与提交。
- Bot子Agent在Bot隔离源工作树交付新0.4适配/包，复用原冻结HU核心及现有B3保护；精确100BB用固定蓝图，其他深度明确切换，不覆盖旧发行。
- Solver子Agent先只读核对源数据；完成后转交独立产品文件preflop-rollout、state-delta、journal-checkpoint及对应测试，主Agent独占共享合同、集成和提交。两源线禁止递归委派；最多主一子二。重型求解/对局与浏览器由主线协调串行。

## 主验收与问题队列

1. 新参考Bot实际范围与完整公开前缀接入；来源/场景/版本、故障/零到达/阻断正确，Hero模型独立。
2. 翻前真实动作EV与频率、翻牌/转牌/河牌多尺度建议；同源输入和金额原点一致。已恢复数据可作为明确模型参考，不用理论可选研究阻塞实际接入，未知不补零。
3. 研究profile7路径统一识别；标准局部旧单尺寸入口迁移，旧固定解与报告保留。
4. 新HU默认使用升级Bot，复用原HU2.2.2续街，SNG动态筹码/盲注正确适配；不把工程门称整体强度证明。
5. 首屏布局、组合频率/权重/EV语义、旧MCP目录断言、组合浏览器共享状态/报告队列干扰修复。
6. 默认标准来源恢复与启动journal增长/恢复耗时根因处理；涉及数据整理先备份/干跑，保留恢复/损坏门，不删除原件。
7. 清理被替代入口和重复型号判断，把跨入口/源身份/能力矩阵等可复用规则写入AGENTS.md；最后冻结功能并跑受影响集成门。

## 恢复联网后的接续结果（2026-12-03，已完成）

本节取代下方断网检查点的当前状态。源Bot升级到0.4：实现提交 `ec8ed0de50dd759b45ac35887b35167ce6f6a232`，文档 `0203f5e`；产品精确锁定17个新增/复用源文件，冻结HU五文件与旧0.1发行不变，组件门134文件通过。

### 根因与最终行为

- 有效金额：公开raise-to与短码待跟额混用导致冻结核心ledger_conflict并直接fold；0.4在适配层计算有效投入、可争夺底池/退款、真实待跟额，保留原公开历史。实时Bot、离线概率/范围和rollout共用同一实现。源94项测试与两包×双座位×翻前/翻后×两盲注的16组真实worker等价状态门通过。
- 策略与范围：新HU/SNG默认0.4，精确100BB固定蓝图混频，其余深度/盲注及翻后复用原HU2.2.2核心。完整公开前缀按对手实际动作概率条件化；历史快照保留浮点权重，13×13显示平均累计到达概率，不以正权重数量或最大值替代概率。旧报告须重分析，不改写旧值。
- 翻前EV：PokerKit真实规则的128组共同样本策略rollout，未知对手牌/未来牌重新抽取，固定Hero决策牌与公开前缀；多个合法尺度、弃牌EV=0、样本标准误和配对差值区间，含0不判确定错误。0.4行动频率来自精确策略查询。此为固定策略模型估计；已有CFR蓝图没有actionEV导出，四槽缓存量纲/策略资格未闭合，未伪造源EV。
- 翻后EV与研究：条件范围接profile7翻牌/转牌当前街多尺度真求解；河牌保留多尺度。普通局部标准入口也复用当前街配置；统一profile7路径识别，UI/MCP/恢复使用同一判定。未来街仍是固定尺寸或过牌摊牌，非通用全街树。
- SNG：每10手升盲、连续筹码；BB/筹码输入切换，报告/下注/原手事实按当前盲注换算。独立研究工作台保留100筹码=1bb的原生单位，并显式提示与原SNG换算差异。旧会话保持原Bot身份。
- 性能与持久化：报告按打开启动，下一手暂停未完成重型报告，重开可接续；隔离测试工作区避免未结束手牌/作业/大制品污染。journal原全量state重复写放大改为校验差分、8MiB或128条检查点及不可变归档；先完整校验后原子发布/截断，损坏拒绝。独立9.6MB样例迁移137ms、再次启动15.9ms，单次差分326B对原400420B，仅为隔离测量。119项状态/持久化测试通过，含恢复、篡改和故障注入；未做真实断电实验。
- 清理：移除标准局部旧单尺寸配置，统一postflop配置与型号判定；旧入口保留兼容re-export，冻结引擎、历史来源、报告/解不覆盖。AGENTS新增有效金额和混合权重跨入口规则。

### 与GTO Wizard的对照口径

按[GTO Wizard官方Study Mode说明](https://help.gtowizard.com/study-mode/)和[Breakdown说明](https://help.gtowizard.com/breakdown-tab/)核查：范围权重、每手牌的行动频率、行动EV应分别展示，具体组合不可统一成牌类纯策略；不同下注尺度应独立比较。本次修复对应范围浮点权重、组合频率、当前街多尺度与固定研究往返。该对照是公开功能/语义对照，没有登录商业解库、导入其数据或进行相同局面数值交叉认证。我们的翻前策略估计及有限未来街模型仍与商业完整解覆盖有差距。

### 验收与本地运行

环境Windows、Node24.15、现有Python/PokerKit0.7.8；未安装依赖、推送、部署或外部参赛。验收日志前缀 `.artifacts/reference-repair-20261203-`，运行数据与日志不进Git。

| 检查                  | 结果与证据                                                                                                                                                                                                                                                  |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 类型/构建、组件、格式 | `npm run build`通过；`npm run components:check`134文件通过；Prettier及`git diff --check`通过                                                                                                                                                                |
| 状态/持久化           | `npm test`119通过，13文件，11.96秒；`state-final.log`                                                                                                                                                                                                       |
| 游戏全量              | `npm run test:game`88通过、3来源依赖跳过，37.28秒；`game-final.log`                                                                                                                                                                                         |
| 最终受影响游戏/MCP    | `node --import tsx --test tests/game/{sng,hu-reference,reference-integration,auto-review}.test.ts tests/mcp/{sng,game}.test.ts`11通过、无跳过，45.68秒；`affected-final.log`（命令实际用逐文件参数，PowerShell不支持此处花括号简写）                        |
| 默认浏览器门          | 10文件共27项：23通过、4缺旧标准包跳过。按文件隔离运行`journeys-r2.log`，其余通过证据复用；牌桌及整手失败修复后分别`layout-r6.log`1通过、`whole-r4.log`2通过；最终CSS后`round2-final.log`6通过。手机布局修复保留2/6人、多视口卡牌/筹码不重叠和行动区可见断言 |
| 新0.4 SNG实际复盘     | `npx playwright test --config playwright.reference-repair.config.ts`1通过，43.7秒；真实对局、翻前估计、翻牌多尺度、真实小数范围、原解研究往返及390px截图；`real-sng-browser.log`                                                                            |
| SNG当前BB输入         | `npx playwright test --config playwright.sng.config.ts`1通过；11手升盲、75/150时2BB=300筹码、单位切换、手机刷新、模式切换；`sng-browser.log`                                                                                                                |

默认工作区迁移前确认旧写进程已退出，将journal和全部SQLite/WAL/SHM逐文件复制并SHA256复核到 `.data/backups/reference-repair-20261203-before-checkpoint`。原journal实际568,973,914字节，迁移后不可变归档同字节保留、检查点3,975,515字节、active journal为空；blob目录未删除/重写。首次迁移完整重放后成功启动，随后重启在初始10秒观察内ready（非精密性能基准）；业务revision216、原50手牌保留，最新手已结束，0.4与其他旧Bot均available。健康检查`ready:true`；预览[http://127.0.0.1:5174/play](http://127.0.0.1:5174/play)。本地核查记录 `default-migration.json`，不含会话token/私牌。

旧四档标准包与Leafnet资产未恢复，对应来源依赖门保持跳过；源蓝图未导出已认证actionEV，本包使用明确标记的策略rollout估计。一般未来多尺度树与整体Bot强度认证属于后续增量，不能视为本包已完成。产品本地提交以本记录所在Git提交为准；旧断网内容仅作历史追溯。

## 历史断网检查点（已被上方接续结果取代）

**断网检查点：2026-12-03，按用户要求快速收尾。功能未完成，不可将本检查点作为新版本上线或总验收。** 产品分支`codex/hu-sng-20261203`，上一个已验收可运行提交`696965c`；后续WIP提交保存本段列出的增量。没有重新构建dist或重启5174加载这些WIP，当前服务保留原SNG版及用户手牌，不重置工作区。接续先读本文件，不必重做来源研究。

### P0：SNG有效筹码/有效底池根因（先修）

用户实测：对手宣告约199BB，实际有效加注/跟注只有约2BB，Bot却弃掉AK等强牌。本轮只读定位，**尚未按原牌谱复现、修复或验收**。

Bot线定位链：新适配`hu_cfr_sng/contracts.py:97–99`转发真实pot与合法call；原冻结`submission/hu_bot/v2_contracts.py:195–212`将历史最后raise的宣告金额/扣已投入金额与实际`to_call`比较，差超过1BB则判`ledger_status=conflict`；`v2_policy.py:272–276`面对需要call的冲突直接fold。即使产品的合法call已经封顶至2BB，199BB宣告仍可能触发该门。capture末尾才`min(to_call,your_stack)`，时序太晚；179–180行还可能从未截断villain_bet和封顶to_call反推出错误Hero已投入/深度。这是高可信源码定位，仍需端到端反例证明。

下一步在Bot**源适配器**升级版本，不改冻结五文件：保留真实公开历史，另外计算有效可争夺投入、待跟额、超额未跟注退款和有效底池；与PokerKit核对后再传核心观察，不能把公开199BB历史伪造为2BB。先断言effective pot/call/depth/ledger，再比较行动，不能简单规定AK必须call。门：双按钮、AKs/AKo、翻前/翻后、不同此前已投入、call不足SB/BB、只允许call/fold、等价2BB下注与超额退回后的观察/决定一致、同桌筹码守恒。产品Bot请求、手后范围重建和rollout三条入口必须共用该适配，否则同一bug会污染EV。

### 已保存且有限验证的工作

- **Bot源0.3已独立交付**：实现`dc6f21dc2ece24bd5a8a7fdd84166063f389a42e`，文档`b6073e5`，工作树`E:/riverline-bot-worktrees/hu-sng-reference-20261203`。原HU2.2.2冻结核心续街＋既有B3河牌保护，精确50/100且双方10000才用固定蓝图，其他筹码/盲注明确切换旧核心。52项源测试和两包共8组真实worker决定通过；没有新强度认证，且上述有效底池问题仍待修复。
- 两真实包在`.data/reference-candidates/hu-sng-bot-v03-20261203/{old-limp,new-no-rake}`。`integration-handoff.json`固定16生产源文件Git blob SHA、包SHA与收据；`bundles.json`固定场景。产品新增`engines/bot-hu-sng/`及组件锁，**133份固定文件校验通过**。源码Git LF与发行包CRLF只做行尾归一化内容对照；发行包原始字节仍逐文件按固定manifest校验，不改包。
- 0.3手后query协议：`{op:'bot-ranges', observations:[{request:完整Bot/2公开请求但删除ownCards,action,execution?,guardExecution?}],board,applySeats:[对手物理seat]}`。保留全部Hero公开行动以校验前缀，只对指定对手乘概率。回复`comboOrder`、`factorsBB_SB`（相对按钮角色BB/SB）、`snapshots[{sequence,actor,applied,weightsBB_SB}]`；小数概率未压平，最大回复16MiB仅用于独立手后读取器。`source-prefix`还是原100BB来源，不是动态SNG实际策略范围。
- 产品WIP已注册0.3、扩展reply guard严格校验、部分SNG选择与固定身份校验、服务端私有audit保存；**没有完整接通0.3默认选择/手后query/动态复盘**，不要依据选项已注册宣称功能可用。audit不进入实时牌桌投影。
- 研究会话校验新增`usesTurnPath`包含profile7，旧MCP Bot目录测试改为身份包含检查。仅typecheck通过，未复验完整研究旅程；UI其他重复型号判断还需统一。
- 范围图WIP显示累计到达百分比及组合计数，不再用当前最大值归一化伪装100%；snapshot合同新增可选浮点weights，UI优先读取。**后端还未消费新query生成加权快照**，因此截图问题尚未闭合。旧0/1报告保留原义，需新版本重分析，不能凭空填小数。
- **SNG BB输入WIP**：新增“当前BB/筹码”切换，默认当前BB，按当手大盲换成整数筹码；仅类型检查，尚未浏览器验证升盲、切换、最小加注、全下边界。不能称该请求已交付。
- 新独立`runtime/game/preflop-rollout.ts`及`tests/game/preflop-rollout.test.ts`已保存。真实PokerKit完整对局、共同随机数样本、未知牌重抽、给定对手条件范围去Hero阻断、决策原点fold EV=0；完整共同样本不足16或取消/错误账本/运行回退拒绝。**3项测试通过，约3秒**，100BB基础Bot32共同样本×6候选实测1.255秒。尚未接AutoReviewService/UI或新0.3实际运行；区间是明确标记的Bonferroni正态近似，不是严格小样本保证；有限菜单外尺寸不计入菜单频率，总和可能小于1。

### 数据核查结论（避免下次误用）

Solver线只读盘点：两份新蓝图只含频率与范围，handoff明确`actionEV:'unavailable-not-exported'`；四槽源缓存的金额原点/归一化/策略版本未闭合，既有对照最大残差约16.985源筹码，不能直接包装成已认证actionEV。旧四档`hu-*-final-2000.pack.json`及Leafnet上游模型资产/二进制在已查目录未找到，生成/导出源码仍在`benchmarks/solver/gtopen_generate.py`、`gtopen_export.rs`；不重复全盘扫描，不写“四档已安装”。

可直接接通的接口：Solver `serve-cfr-index` JSONL的`open(sourcePath,expectedSha256)`、`handoff(sourceSha256,path,board)`，给`comboOrder`、`rangeFactors[BB,SB]`、`ledger{pot,remaining,contributions}`，centibb。因素尚未乘联合阻断，**不能重复乘compatible mass**。两源及路径见`.data/reference-candidates/hu-experience-solver-20261202/handoff.json`与`s1-v1/{old-limp,new-no-rake}/blueprint.json`；原件清单见`.data/reference-candidates/pio-usable-20261201/full-recovery-receipt.json`。

翻牌/转牌可用同来源范围＋已有profile7当前街多尺度真求解获取EV，不需要再开发读取包装器。一般未来菜单S2未实现，不能称完整未来树。翻前若旧正确动作EV包无法恢复，应接本次真实策略rollout并显示样本数、配对区间、策略/范围版本及“模型估计”；不能将源频率当动作价值或伪称完整GTO。原生节点actionEV为期望赢款，做局部差值可直接除100；换当前BB要除实际bigBlind，沉没投入只在展示整手净值时扣一次。

### 接续顺序与尚未完成

1. **先闭合有效筹码适配**，再让范围/rollout消费修复后的同一版本，否则会对错误Bot行为算出看似合理的EV。
2. 接完整公开前缀＋execution/guard audit至0.3 query，消费applySeats及逐步浮点权重；补0.1兼容路径（旧历史身份不变），允许SNG动态深度复盘，移除`AutoReviewService`当前SNG全节点unsupported保护时必须同时修单位和能力判断。
3. 把rollout接翻前建议，正式固定128/256样本与预算、缓存键和区间判断；不把近似差值当确定性错误。把同源范围接翻牌/转牌profile7及河牌多尺度。清理标准局部`autoConfiguration`仍生成hu-turn/4/单尺寸的旧逻辑，重分析生成新报告，旧解保留。
4. 统一当前BB、金额原点、action label、报告/研究/范围侧栏单位，尤其SNG仍有固定`/100`显示；完成BB输入旅程。0.3改为新HU场次默认时保留已存在会话原Bot，不静默迁移用户旧场次。
5. 首屏报告被训练秀牌推到312px的问题仍未改；旧MCP/profile7新fix待实测；测试共享工作区/未结束手牌/自动报告队列污染仍未修，不通过放宽断言掩盖。
6. 启动约90秒、482MB journal全量重放及全量state写放大仍未改；需要checkpoint/保留治理与真实损坏/恢复门，先备份/干跑，不删用户journal或历史制品。
7. 源/产品格式检查、真实worker/信息隔离、动态盲注/有效底池、恢复/坏备份、三街报告与研究往返、桌面/390px和组合回归；记录失败与跳过，最后重建/重启用户预览。旧来源缺失门不能标通过。

### 检查点实际命令与运行状态

Windows/Node24.15、现有Python环境，无安装/联网/推送。`npm run typecheck`通过；`npm run components:check`133文件通过；`node --import tsx --test tests/game/preflop-rollout.test.ts`3通过；格式及`git diff --check`通过。**本轮未跑完整build、全游戏/MCP/浏览器集成；未重启或部署WIP。** 命令日志在`.artifacts/reference-repair-20261203-*`。

接续基础命令：先`git status --short`核对本包WIP提交和既有用户文档；读上文P0及两个源交接，勿覆盖预存在的Pio/B3文档。修复后运行`npm run typecheck`、`npm run components:check`、定向新门，再构建与浏览器。当前可运行版仍为696965c，其有效底池缺陷和EV缺口并未被本检查点修好。
