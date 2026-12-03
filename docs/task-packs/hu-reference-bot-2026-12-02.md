# HU参考蓝图候选Bot：B1/B2实施与验收

更新：2026-12-03恢复收尾（B1/B2于12月2日完成）。**B1真实两包验收完成，B2固定样本pilot完成，均已封版；整体强度未认证，产品P1由主负责人继续。** 本文件为Bot线唯一验收记录；共享设计与合同由主负责人独占。源仓候选可交付集成，不能宣称体验已上线或替换稳定版。

## 固定范围与所有权

- 共享设计：[hu-reference-experience-2026-12-02.md](hu-reference-experience-2026-12-02.md)；schema SHA256 `fe41b81d8b10b354956d98a32096ff63b8044b5f85899143700c573ba732ca3d`，源仓保留字节一致的只读副本。
- 新源仓工作树 `E:/riverline-bot-worktrees/hu-reference-20261202`，分支 `codex/hu-reference-20261202`，起点 `d2485d0ca3f64f43f8d651bf801d1e0c0b1987fc`。共享main `f41cb6a` 与旧五文件保持原发行字节；不复用旧产品驱动spec冒充当前验收。
- 唯一候选provider `hu-cfr-reference/0.1`。在线只读用户选定的预编译包；新目录 `hu_cfr_reference/`、`adapters/riverline_hu_cfr/`、离线 `lab/hu_reference/` 和对应测试可改。产品只写本文件与 `.data/reference-candidates/hu-experience-bot-20261202/`。
- 不改产品runtime/UI/组件快照/锁/总状态/计划、Solver、原件、旧证据；不安装、推送、部署、参赛，不派生子Agent。产品provider注册由主负责人后续执行，不借旧provider身份接入。

## B1当前实现

1. 严格共享schema与语义加载：原始文件SHA、treeHash、完整169类/1326物理组合、独立到达因子、路径/actor/菜单、概率行长度与和，拒绝反序重复、损坏和真实路径中的 `synthetic-test`。
2. 独立本地包与worker：包manifest由调用方固定SHA，包文件集/摘要与冻结核心逐字节校验；在线不读CFR、HTTP、DB、LLM或外部Solver。仅加载所选树，物理按钮映射到逻辑BB/SB，表内匹配真实100BB/完整公开前缀/筹码账本/合法菜单。
3. 用seed、handId、sequence、树和公开决定身份生成可重放随机样本；同决定重试与重启不重抽，换seed真正混频。不是argmax或固定花色分组。
4. 树外、源不可用、零到达、其他深度和翻后明确转冻结核心；预算过低明确走合法保底；六人请求拒绝。返回policy origin、来源/树/蓝图摘要及切换点。
5. 两个离线接口：`source-prefix`返回蓝图独立假设因子和策略，明确不是完整Bot范围；`bot-ranges`沿完整公开观察枚举实际overlay/冻结策略概率，从均匀物理组合先验构造双方因子，不接受真实私牌。已知运行故障返回unavailable；没有执行元数据时标明假设未报告故障不存在。联合阻断不重复应用。

## 证据、调度与待办

| 检查 | 当前状态 |
| --- | --- |
| 显式合成测试 | `E:/riverline-bot/.venv/Scripts/python.exe -B -m pytest -q --import-mode=importlib -p no:cacheprovider --basetemp E:/poker_coach/.data/reference-candidates/hu-experience-bot-20261202/tests-dev2 tests/test_hu_cfr_reference.py`：**25 passed，2.84秒**；不是两个真实包的B1验收 |
| 初次测试启动 | 隔离输出父目录未建立，pytest setup报错，未执行策略断言；建立本线目录后换唯一目录执行上述测试通过。日志 `.../hu-experience-bot-20261202/pytest-dev2.txt` |
| 两个真实包 | S1 handoff已complete，schema摘要一致；本线 `prepare --handoff .../handoff.json --output .../packages-dev1` 通过绝对path/文件SHA/treeHash/源SHA/169与1326域/概率行和等检查，两个testOnly均false。仅加载/打包，不作为最终时延或对局验收 |
| 计算窗口 | 已读取released：`2026-12-02T14:12:24.959142+00:00`，S1 complete、S2未启动且本轮不重开；B1最终资源/对局只在释放后执行 |
| 固定五文件 | 实现、包构建及收尾均验证原发行SHA；新工作树与共享main五文件字节不变，最终机器核查通过 |
| B1正式验收 | 已通过，详见下节；两个真实包共92820个worker/离线组合对照、每包100手、每包3行×10000seed混频、每包10000请求资源门 |
| B2 pilot | **完成**：5个seed、每对手2000配对发牌、交换座位/同牌序100ms预算，共16000手；对冻结基线有正向pilot信号，独立风格区间跨0，不宣称整体变强 |
| 提交/集成 | B1源码最终 `4f70442b31c416b618a4b37a223524f46be532b8`；产品尚未接入，不能宣称训练体验已上线或整体变强 |

真实联调只接受S1原子handoff的status=complete、schema摘要及绝对制品path/SHA/treeHash一致。资源/对局门只在窗口released后执行。合同修改提议：当前无；实现未修改共享schema。

## B1正式结果与本地制品

- 实现提交 `ff1c1a2119c52de4186effb8f5b51c08d241afad`；查询状态补齐 `d15b7a8fc61052cdc6d5c8ee868a4b1725947ce8`；实际worker PID/RSS与进程树终止修复 `4f70442b31c416b618a4b37a223524f46be532b8`。旧五文件未改。
- 现有Python3.14.3、chipzen-bot0.4.0、PokerKit0.7.8、Windows。源码冻结相关pytest **36 passed，12.90秒**（28项新候选/8项旧核心与适配）；查询状态受影响3项复验通过；PID/进程树受影响5项复验通过。未把旧B01产品驱动spec作为当前结果。
- S1 handoff SHA `edafb37999e3740aad01c7962bf1e3729c8aacd661ec2ee9dec7d63cbbdab2ba`。旧蓝图12节点/143576字节，新蓝图23节点/264467字节；原件身份、文件SHA、treeHash分别保留，不合并。
- 正式包目录 `.data/reference-candidates/hu-experience-bot-20261202/packages-b1-final/`；[两场景清单](../../.data/reference-candidates/hu-experience-bot-20261202/packages-b1-final/bundles.json)固定默认old-limp及各manifest摘要。生产包均 `testOnly=false`，不包含CFR。

| 门 | 实际结果 |
| --- | --- |
| 全覆盖 | 旧12节点×2按钮×1326＝31824，新23×2×1326＝60996，共92820次真实worker/离线动作和菜单对照；全部169类/1326组合域验证；非法/意外fallback为0，已知零到达回退单列 |
| 真混频 | 每包预选AA/AKs/AKo三行，每行固定seed `B1-mixing-preregistered-00000..09999`，共60000次真实请求；逐行动误差均≤max(0.01,5√(p(1−p)/10000))；重发/重启一致，不是固定花色分组 |
| 完整手 | 每包5个seed×10副牌×2按钮＝100手，共200手PokerKit真实闭环；旧场景221次overlay/261次翻后冻结，新场景215次overlay/275次翻后冻结；没有意外fallback |
| 旧场景时延 | 预热100后10000个树内请求，预算100ms；P50/P95/P99=0.293/0.439/0.533ms，最大1.296ms；冷启动402ms；蓝图额外RSS1220608字节，实际worker峰值32964608字节 |
| 新场景时延 | 同口径10000请求；P50/P95/P99=0.344/0.475/0.620ms，最大1.634ms；冷启动399ms；蓝图额外RSS2199552字节，实际worker峰值34234368字节 |
| 观察/故障/损坏 | 严格额外/嵌套字段、六人拒绝、50/30/20BB显式冻结回退、off-tree/zero/unavailable/低预算/翻后状态、迟到/崩溃/非法/旧响应、重复决定与制品损坏均有对应测试通过；包重封也不能改变固定核心 |

正式全覆盖命令：源工作树中 `E:/riverline-bot/.venv/Scripts/python.exe -B -m lab.hu_reference.accept --bundles E:/poker_coach/.data/reference-candidates/hu-experience-bot-20261202/packages-b1-v1/bundles.json --window E:/poker_coach/.data/reference-candidates/hu-experience-solver-20261202/compute-window.json --product E:/poker_coach --output E:/poker_coach/.data/reference-candidates/hu-experience-bot-20261202/B1-v1`，**passed，88.21秒**。

资源复核发现Windows venv启动器PID与实际Python worker PID不同，初版父层峰值测到了启动器（约4.5MB）。原来的蓝图额外RSS是worker内部测量，口径正确；父层峰值现已改为ready中实际PID，并在关闭时终止整个自建进程树。5项受影响门通过后，用最终包执行同accept命令，输出改为 `B1-final`，并带 `--reuse-unchanged-evidence E:/poker_coach/.data/reference-candidates/hu-experience-bot-20261202/B1-v1/B1-receipt.json`：**passed，9.42秒**。复用前核对原manifest、蓝图/schema、策略/合同/冻结库与五核心摘要及规则helper一致，只重跑每包10000请求、实际RSS、冷启动及重启；没有宣称重新执行全覆盖/混频/整手。

[最终B1收据](../../.data/reference-candidates/hu-experience-bot-20261202/B1-final/B1-receipt.json)引用[原始全门收据](../../.data/reference-candidates/hu-experience-bot-20261202/B1-v1/B1-receipt.json)。实际运行产品提交为 `27013c628816e1993f621786c7c83f0f40a9948e`，helper摘要另固定；没有锁定旧ed6 spec冒称当前通过。

## B2预注册、执行与结果

固定只比较旧Limp翻前overlay，翻后沿B1冻结核心；不再改策略。候选包采用上述最终manifest，基线为原五文件/原JSONL适配；独立对手将使用不读取蓝图、也不调用旧策略的本地风格脚本，强度未知。计划固定5个seed，每seed400个配对牌序，即每对手2000个配对发牌样本，两个物理座位轮换，候选/基线同牌序与100ms预算。独立样本为配对发牌，不是动作；报告ΔBB/100和探索性95%区间，所有超时/回退及负结果保留，不追加到显著。

B2工具提交 `243f3cb1b99813afba507a12f4484fdae69cd190`，仅新增pilot、独立风格worker与3项测试；**3 passed，1.11秒**。B1策略/worker生产字节没有变化。独立风格对手为 `independent-structured-style/1`，只读自己的牌和公开前缀，以独立翻前阈值与Treys牌型分值决策，不查蓝图或冻结策略；这是风格脚本，不是已认证强对手。

预登记文件：[B2-registration-v1.json](../../.data/reference-candidates/hu-experience-bot-20261202/B2-registration-v1.json)。固定seed为6120201/6120203/6120207/6120211/6120213，每seed400配对牌序；对手为冻结HU与独立风格。每个配对牌序分别交换Hero物理座位，并对候选/基线各跑一手，故每对手8000手、两对手共16000手；按钮随牌序平衡，版本执行顺序交替。牌序、预算、代码/候选包/B1收据/规则helper/基线适配摘要在看结果前冻结。

实际命令在源工作树执行：

```powershell
E:/riverline-bot/.venv/Scripts/python.exe -B -m lab.hu_reference.pilot register --bundles E:/poker_coach/.data/reference-candidates/hu-experience-bot-20261202/packages-b1-final/bundles.json --B1 E:/poker_coach/.data/reference-candidates/hu-experience-bot-20261202/B1-final/B1-receipt.json --product E:/poker_coach --window E:/poker_coach/.data/reference-candidates/hu-experience-solver-20261202/compute-window.json --output E:/poker_coach/.data/reference-candidates/hu-experience-bot-20261202/B2-registration-v1.json
E:/riverline-bot/.venv/Scripts/python.exe -B -m lab.hu_reference.pilot run --spec E:/poker_coach/.data/reference-candidates/hu-experience-bot-20261202/B2-registration-v1.json --output E:/poker_coach/.data/reference-candidates/hu-experience-bot-20261202/B2-v1
```

预登记已完成，运行日志 `.../B2-v1.log`。中途只输出样本进度，未读取区间或追加样本；完整结果在结束时写收据。本次执行 **complete，271.57秒**，源码/策略和样本数未变。

| 对手 | 配对发牌/实际手数 | ΔBB/100（候选减基线） | 配对发牌正态近似95%区间 | 候选翻前overlay覆盖 |
| --- | ---: | ---: | --- | ---: |
| 冻结HU v2.2.2 final-r9 | 2000 / 8000 | +11.407 | [+1.827, +20.987] | 3647/3987＝91.47% |
| 独立风格脚本 | 2000 / 8000 | −1.298 | [−14.998, +12.402] | 3966/4154＝95.47% |

区间单位为一次完整配对发牌：两个Hero物理座位的候选收益均值减同牌基线收益均值；不是把行动数或两次座位旋转当独立样本。每seed400个配对样本及结果均保留。两个对手分别报告，不挑选有利对手、合并成“整体提升”或按频率接近推断实力。

结论：对冻结基线存在本pilot内的正向信号；独立风格点估计略负且区间较宽，未证明改善。**保留实验候选、`strengthVerified=false`，不宣传通用强度、完整GTO或替换稳定版。** 后续确认必须另行预登记新seed/样本和更强独立对手，不在本轮看结果后延长。

16000手均完成，76333次行动经真实规则应用；没有非法动作、超时或意外fallback。候选共17913次决定，其中7613次翻前overlay，528次预期树外回退、9772次预期翻后冻结核心；两类回退没有删除牌谱或从收益中剔除。冻结基线与独立风格的故障/回退也未被隐藏。实验中没有调参或改变翻后策略。

[B2正式收据](../../.data/reference-candidates/hu-experience-bot-20261202/B2-v1/B2-receipt.json)包含每seed区间与全部计数；[冻结HU配对明细](../../.data/reference-candidates/hu-experience-bot-20261202/B2-v1/opponent-1-pairs.json)、[独立风格配对明细](../../.data/reference-candidates/hu-experience-bot-20261202/B2-v1/opponent-2-pairs.json)各2000行，保留负收益。另用独立求和/方差公式从两座位原始收益重算Δ与区间、核对seed/样本唯一性和预登记/代码摘要，通过[收尾机器核查](../../.data/reference-candidates/hu-experience-bot-20261202/delivery-verification.json)，没有重复跑对局。

## 离线接口、集成文件与最终边界

两个真实正式包还通过 `worker.py --query` 的source-prefix、bot-ranges和树外路径检查：[query-verification.json](../../.data/reference-candidates/hu-experience-bot-20261202/query-verification.json)。每包1326个实际Bot策略因子与同一查表/回退概率接口一致；完整假设范围没有输入真实私牌，树外333筹码没有最近邻匹配。

另直接向两个真实生产worker各发送6类不应进入策略的请求：对手牌、未来牌、答案、翻前携带翻后board、history内私牌和legal菜单内答案，均拒绝；随后合法决定与拒绝前保持一致，进程未被坏请求污染。见[input-isolation-verification.json](../../.data/reference-candidates/hu-experience-bot-20261202/input-isolation-verification.json)，没有只靠父层先拒绝而冒充worker实测。

解释范围时需保留模型边界：`source-prefix`是原蓝图独立到达因子；`bot-ranges`默认均匀物理组合先验、假设双方都按所选候选策略并积分私有随机数。它不是对真实人类Hero的行为画像。产品应只将实际Bot一方的因子称为当前Bot范围，人类/独立对手范围沿产品选定模型另行处理，不能把候选双方假设直接当作真实双方私牌分布。已知运行故障有execution元数据则明确unavailable；缺执行元数据时返回“假设没有未报告故障”的声明。联合阻断另在合适聚合层应用一次。

允许主负责人按**B1提交4f70442**集成的生产文件：

- `hu_cfr_reference/{__init__,blueprint,client,contracts,frozen,memory,package,runtime}.py`；
- `adapters/riverline_hu_cfr/{worker.py,source.json}`；
- `contracts/hu-reference/hu-blueprint-v1.schema.json`只读副本；
- 本地两个正式包（含独立冻结核心副本），以bundles中的绝对path、manifest SHA、蓝图SHA/treeHash固定；数据不在Git。`lab/`、测试和pilot风格对手不进入生产包。

正式旧/新包manifest SHA分别为 `355489f1bc25e5a75dfae643ea5cf3f1d18e621e557e02e5e733a75942ed9c5c`、`70a3cbd7880320da3a7cf2d3722efb0a45d99d0ef8669350213d4aaf03a5e711`。默认old-limp；新NoRake独立场景，不跨树。B2工具提交为243f3cb，生产策略/worker字节与B1包一致；无需为了pilot换成最新source快照。

性能环境：Intel Core i7-14700HX，20核/28逻辑处理器；Windows 10.0.26200，Python3.14.3、chipzen-bot0.4.0、Treys0.1.8，规则helper固定PokerKit0.7.8。进程冷启动指新worker进程，未清OS文件缓存；P50/P95/P99为父层JSONL往返墙钟，峰值为实际Python worker工作集，蓝图额外RSS为worker内部加载前后差。重型窗口释放后串行验收，没有安装依赖。

12月2日收尾：当时产品 `27013c6...` 的 `npm run components:check` **100文件通过**；源码暂存区/差异检查及固定核心核查通过，独立工作树干净，共享Bot main未切换。共享schema未改，原件/旧证据/正式库未写，未推送、部署、参赛或安装。当时产品contracts/bot.ts与BotRegistry尚无新provider；注册、场景选择、保存/恢复、UI/MCP及“练习→分析→研究→复练”整条浏览器旅程由主负责人P1后续集成，本线不把其他进程的接入工作写成已验收。作答期间policy诊断与范围答案不得直接展示给Hero，应由产品权限隔离并在手后按授权读取。无行动EV仍只展示策略/频率，不显示虚构损失。

本线B1/B2完成即冻结；后续菜单扩展、范围先验选择、确认性强度实验进入下一增量，本轮不继续调策略。

## 2026-12-03额度中断后的恢复核查

中断点为最终交付收尾，B1/B2已实际执行完毕，不是待续跑的对局。恢复后先只读核对最新状态/计划、主线Solver S1/S1.1验收与计算窗口；确认P1由主负责人独占，本线不进入产品runtime/UI/共享合同/组件锁或Solver路径，不启动服务、时延重测或对局。

轻量[恢复核查收据](../../.data/reference-candidates/hu-experience-bot-20261202/recovery-verification-20261203.json)：两正式包各16个文件的摘要、B1/B2及交付/接口收据、预登记输入和规则helper均未变；五文件核心在本线/共享main保持原SHA；源码工作树仍干净，HEAD仍243f3cb、生产包仍4f70442。恢复时产品HEAD为 `dcdafa6cb8ec6e95ced8a7eee074b621de417223`；它包含主线S1.1接入，不能把12月2日的27013c6测试写成对今天整个产品的重新验收。S1.1缓存修复不影响蓝图，已有B1/B2证据按原版本复用。

补齐[机器可读接入清单](../../.data/reference-candidates/hu-experience-bot-20261202/integration-handoff-20261203.json)，列出固定生产提交的11个允许文件及SHA、两个绝对包路径/manifest摘要、默认old-limp、独立worker命令参数及B1/B2收据。清单状态为ready-for-product-integration，明确 `productIntegrated=false`、`strengthVerified=false`；它不是安装、注册或部署操作。主负责人可直接按此清单完成P1，避免重复导出/打包或误用最新工作树。

本次恢复仅写本验收文件与本线隔离目录，无新源码/策略提交，没有暂存或提交另一进程文件；不派生子Agent。P1整条旅程与恢复权限门仍由主负责人执行，本线收尾完成。
