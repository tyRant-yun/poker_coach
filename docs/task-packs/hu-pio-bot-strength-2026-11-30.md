# HU100BB：使用本批翻前数据改进 Bot 并验证强度

> 接续标记（2026-12-04）：本文保留原日期的任务/验收事实，后续修复和版本以[换环境接续入口](../handoff-2026-12-04.md)及[N01–N10设计](bot-vnext-equilibrium-design-2026-12-04.md)为准；本机资产未随Git分发。

设计日期：2026-11-30；执行更新：2026-12-01。阶段：**本轮B01＋B02a基线/价格诊断工程验收完成并封版；策略开发、数据接纳及强度验收未开始。** 本文件是本任务唯一文字验收记录。本线独占此文件与 `.data/reference-candidates/pio-pack3-20261130/bot-development-plan-v1/`；源码在Bot独立工作树实现并本地提交，详见第9–10节。本线未修改策略、Solver、组件锁、旧发行、数据库及其他聊天文件；没有推送、安装或启动服务。

## 1. 用户行为与本包目标

用户选择一个新的 HU 实验 Bot，在100BB、无 ante、声明无抽水的现金桌练习中，面对2/2.5/3BB开池、limp和后续再加注，得到合法、价格与历史一致、可复现的行动；手后能区分实际使用的 Bot 版本、覆盖范围与独立评分来源。只有完整评估通过，才能声明它在**固定对手池与预算内**比冻结基线更强。根频率更接近候选表、工程合法、局部行动价值和整手强度分别验收。

本批数据先用于研究假设与显式实验候选。它不自动成为产品标准题、评分源或实时真值。100BB结果不外推50/30/20BB、六人、赛事、ICM或通用GTO；本包不扩大任何Solver容量门。

优先顺序：**B01评估入口与基线 → B02尺度/离树 → B03首入 → B04防守 → B05再加注 → B06真正混频 → B07局部价值 → B08完整强度 → B09产品集成。** 数据资格D线与B01可独立推进，B03起的表驱动实验依赖D1；每次只改变一个策略因素，资源与观察隔离是每个增量的共同门。

## 2. 固定基线与已核查的实际入口

| 对象 | 固定身份与解释 |
| --- | --- |
| 产品 | `ed6f233ea9294ba4513dfe10933058a919566f8b`；工作区基线清洁 |
| 产品Bot组件锁 | `452d624b56d149c0e402e38c5f10a42f678c849b`；锁内4个适配文件，不能直接追源仓main |
| 本机Bot源仓 | `E:/riverline-bot`，本轮HEAD `f41cb6a54dcc3483d7e5079301be18f3966dd2a8`；与锁不是同一提交，本轮逐字节核对锁定提交、当前适配和产品快照一致 |
| 产品Solver组件锁 | `20d3acc9a07c286993554c5cfdf56e6d4d9aa9ee`；本轮不修改其代码或快照 |
| 策略对照B0 | `hu-v2.2.2-experimental` / `2.2.2-final-r9`，五文件发行字节固定，`strengthVerified=false` |
| 原件 | 本批5份CFR，以本机manifest（本机资产：`../../.data/reference-candidates/pio-pack3-20261130/manifest.json`）的SHA-256为身份；不是Git远程资产 |

限定代码核查定位（以下源仓路径相对 `E:/riverline-bot`）：

- `submission/bot.py:main` 实际实例化 `V2HUBot`，文件内保留的旧 `HUBot` 类不是当前main选择；`submission/hu_bot/v2_bot.py` 是SDK生命周期适配，再调用 `V2Runtime`。
- 产品 `runtime/bots/registry.ts` 校验 `.data/bots/hu-v2.2.2-m1`，启动 `engines/bot/worker.py`，后者严格校验manifest并直接导入 `hu_bot.v2_runtime.V2Runtime`。它**不经过SDK入口**，但使用同一冻结运行核心。
- 五文件为 `__init__.py`、`poker.py`、`v2_contracts.py`、`v2_policy.py`、`v2_runtime.py`。`scripts/package-core.py` 从 `submission/` 取这五个文件，按 `adapters/riverline/source.json` 校验后打包；本轮没有运行该写构建目录的命令。
- `V2Runtime.decide` → `capture` → `choose` → `legalize` → 父层发布。`v2_policy.py` 自带当前翻前牌类规则及 `_legacy_preflop` 回退；这个“legacy”函数也在五文件内。旧 `preflop_blueprint.py`、`preflop_tables.json`、`Engine`、历史表与本批候选不在产品五文件实时路径中，不能修改旧表后声称产品策略已改。
- `v2_contracts.py:_preflop_prices` 的 `VS_OPEN` 网格为2/2.25/2.5/2.6BB；3BB标记off-grid，`_simple_preflop_domain` 拒绝该简化分支，转 `_legacy_preflop`。**这是正常策略路由，不一定产生worker的fallback字段**，因此“fallback=0”不代表精确覆盖。
- `VS_3BET` 网格为7/8/9/10BB，但 `_continuous_3bet_price_domain` 另支持6–11BB走廊；不能把7.5/10.5BB的off-grid标志直接解释成必然回退。`VS_4BET` 按2.2×3bet及1筹码容差检查，仍须回放实际完整路径。
- `_limp_protection_kind` 只哈希排序后的自己的两张牌，固定花色组决定limp；`V2Runtime.seed` 当前被保存，但不传入 `choose(snapshot)`。换seed不会自动让这段策略成为逐次随机混频。
- `lab/hu100_matches.py`、`lab/stable_match_eval.py`、`lab/match.py:benchmark` 实例化旧 `Engine`；后者还自行实现下注与Treys摊牌。**不能直接将这些历史命令的胜率当作V2Runtime/产品真实规则的强度结果。** 可复用离线统计思想，主验收需新适配真实产品worker与PokerKit0.7.8。

本轮限定核查收据（本机资产：`../../.data/reference-candidates/pio-pack3-20261130/bot-development-plan-v1/planning-check-receipt.json`）保存5个核心完整SHA-256、输入摘要、精确函数行号及8例实际worker输出。源仓当前五文件、产品已安装包、本批 `verified-bot` 三份均匹配发行清单；不以源仓HEAD较新推断已升级策略。

## 3. 差异证据与应检验假设

只读依据：既有审计（本机资产：`../../.data/reference-candidates/pio-pack3-20261130/audit-bot-comparison-v1/检查与Bot对照报告.md`）、结构导出说明（本机资产：`../../.data/reference-candidates/pio-pack3-20261130/export-research-v1/README.md`）。既有证据：38个决定、17,407条牌类/行动行、136,578条组合/行动派生行；PokerKit0.7.8重放38前缀/103参考行动；冻结Bot穷举50,388次合法决策、无worker fallback，8例worker一致。计数是覆盖量，不是独立对局样本量。本轮只重做8例进程抽查，没有重跑上述穷举。

| 观察 | 最小实验与禁止的推断 |
| --- | --- |
| 同一2.5BB含limp菜单：候选raise/limp/fold=74.87/10.83/14.30%，Bot=79.34/3.47/17.19% | B03检查首入结构；不能用单一VPIP或更接近10.83%证明强度 |
| Q2o/J3o/T4o，Bot各12组合全fold，候选几乎全继续 | 核验后比较raise/limp/fold及limp后防守；不直接把候选全继续抄入正式版本 |
| BB对2/2.5BB，Bot 3bet到8/10BB；候选7/7.5BB，另一2.5表10.5BB | B02把树身份、价格与行动金额同时建模；不同树不可拼成一张“最佳表” |
| BB对3BB off-grid；真实AA raise到7BB，候选9BB | 可独立修复覆盖路由，但扩一个网格值仍会碰到防守中 `price_bb<=2.6` 限制，不能只加3.0就宣布完成 |
| BB对limp，Bot raise2.5BB，候选4BB | 单独验证iso尺度和limp-call/再加注结构；4BB不因存在于候选就自动更优 |
| 给定2.5→7.5→21→100历史，A2s/76s call | B05强制节点压力测试；先确认Bot自己是否可能走到该完整历史，再报告真实到达/损失 |
| AA/KK约1/6组合limp、AKs约1/4组合limp | B06检验逐次混频与固定花色分组的区别，连同复盘条件范围语义一并设计 |

非首入统计继续沿**各方自己的公开历史**相乘条件概率，再按兼容私牌联合阻断质量加权；不得退回1326均匀平均。分别输出参考条件分布下的Bot行为、Bot自己的真实到达分布、精确动作/尺度覆盖。不同策略自身到达分布上的频率不能直接相减当作同口径效果。

## 4. 数据资格D线与另一聊天的最小依赖

另一条Solver数据处理线独占解码/语义/质量产物及其任务文件。本线不改导出器、不复制CFR解析器、不启动Pio探测、不修改其文件。既有 `.tmp/pio-preflop-review/audit_compare.py` 顶层硬编码输出到 `audit-bot-comparison-v1`，**不能原地执行来复现**，否则覆盖共享只读审计。原始提取、审计与manifest保留原样；需要新结果时由各自负责人输出新版本。

最小交接为“一份版本化资格收据＋指向不可变数据的相对路径/摘要”；先协商实际文件名，本线不替另一聊天创建。交接字段至少如下：

| 级别 | 对方需要交付的证据 | 本线获准用途与停止条件 |
| --- | --- | --- |
| D0结构研究（当前） | 原件/导出SHA、节点/行动索引、原始整数、候选解码与未知列表 | 可形成假设和离线实验草案；B01/B02不依赖候选频率即可推进 |
| D1语义已核验 | 可读树的授权引擎或供应方可追溯导出；5文件全部38节点、103行动的顺序/actor/金额/路径逐项对齐；全部169类与1326展开、旧版映射、uint16分母与末行动补余有独立对照 | 可生成**显式研究候选**，记录每个使用节点资格；未核验节点拒绝使用，缺失不是0；仍不能标正式评分或GTO |
| D2策略接纳资格 | 实际100BB/HU/盲注/ante/rake/初始范围与树设置，求解/收敛质量定义及数值、局部低到达质量和续街模型边界；来源允许本地策略派生，分发用途另核实 | 与B07/B08合并决定是否进入正式策略；仅“无抽水由用户说明”或“概率和为1”不够 |
| D3行动价值资格（独立字段） | 同节点、同范围、同树、同EV原点/单位的各行动EV，支持的组合、误差与质量；若无则明确missing | 仅这些已覆盖节点可做B07局部EV；D1/D2不会自动生成EV，B08直接实战可以在缺EV时独立评价，但不能补写局部损失 |

D1至少核对四个AA警报：2x根0.3983%、2→7为0.6424%、2→7→19→38为1.2787%，2.5x_ONLY的2.5→7.5→18.7→39为0.3784%；以及Q2o/J3o/T4o、AA/AKs、0/65535边界和最后行动。仅改65535为65536不足以解释最大警报。未解释警报的节点不得D2通过；异常可能来自编码、映射或原解质量，不预判原因。只抽样成功不能替代整批语义核验；部分通过须显式列出节点白名单和其他节点状态，禁止拼接未接纳分支。

当前阻碍：`D:/piosolver/PioSOLVER3-free.exe` 实测3.12.2.1不支持 `load_tree/show_metadata/show_save_version/check_tree_health`；能读全局order不等于能认证旧文件。停止重复改封装探测；只有取得可读树能力或可信供应方材料才重开D门。本轮不安装、购买许可、联系供应方或改变外部状态。

Bot只消费由D线固定的最小策略投影：`sourceId/contentSha/modelId/nodeId/publicPath/actor/depthBB/legalRaiseTo/actionProbabilities/eligibility`，与来源收据关联。禁止整份原件、数据库、评分业务、Solver引擎或答案查询接口进入实时Bot。转换器位于Bot源仓离线lab，来源存储/资格业务仍属于产品与D线；不再造第二条解码管道。

## 5. 文件所有权与并行边界

以下为分阶段执行分配。2026-12-01用户要求执行并完成本轮验收后，B01与B02a已在独立Bot工作树实施；B02b及其余卡尚未实施。保留冻结目录和发行字节，不在共享checkout切分支、reset或覆盖另一聊天文件。

| 负责人 | 后续允许路径/职责 | 不得触碰 |
| --- | --- | --- |
| Bot主负责人 | `E:/riverline-bot/lab/hu_pio_v1/`（入口、策略投影、协议与评估）；`tests/test_hu_pio_*.py`；新 `candidates/hu_pio_v1/hu_bot_candidate/` 策略命名空间；新 `adapters/riverline_hu_pio_v1/`、独立打包脚本与manifest | 冻结 `submission/hu_bot`、旧source.json/历史包；Solver原件、导出与对方任务文件 |
| D线负责人 | 资格/模型/数据固定，独占其已声明路径；只交付收据及引用 | Bot源码、此任务包与本线隔离目录 |
| 产品集成负责人（B09才启动） | 精确组件锁、允许快照、`contracts/bot.ts`、`runtime/bots/registry.ts`、`runtime/bots/review-ranges.ts`及相关业务测试/选项/恢复 | 不把策略规则或候选评分真值复制进UI/MCP；不替源仓开发策略 |
| 本轮主负责人 | 此任务包及 `bot-development-plan-v1/` | 其他共享路径全部只读；不提交其他聊天的文件 |

默认串行一人实施。合同固定且文件互不重叠后，可分配一名限定只读评估审查者检查统计/泄漏；主负责人独占合同、生成文件、集成和提交。不递归委派、不为等命令开Agent。每个运行目录唯一，重型试验串行，产品数据目录不启动第二个服务。

## 6. 小增量任务卡

所有卡的收据保存在独立 `runs/<run-id>/`，记录代码提交＋未提交差异SHA、候选制品与适配器SHA、来源资格、Python/SDK/PokerKit版本、CPU/预算/线程/种子、命令、结果及停止原因。原始运行目录不可覆盖；功能冻结后跑一次受影响集成门。后续候选固定ID/版本/包摘要，保留B0，实验版本统一 `strengthVerified=false` 直到有声明范围的接纳证据。

### B01：先让测评测到真正的Bot

- 用户结果：能够复现产品冻结Bot的真实行动，明确哪些路径实际覆盖；尚不改变练习Bot。
- 依赖/所有权：只依赖B0、既有规则与审计，Bot主负责人仅写 `lab/hu_pio_v1/` 和 `tests/test_hu_pio_harness.py`，不等D1。
- 交付：新 `python -m lab.hu_pio_v1` CLI、只读基线校验、PokerKit0.7.8整手驱动及JSONL worker调用；兼容原 `riverline-bot/2` 请求。规则输入中的完整预洗牌只留父进程；发给Bot的只含自身私牌、公开前缀和合法菜单。不调用产品可写业务数据库。
- 主验收：以既有38前缀/1326组合和8个进程例建立行为基线；每次对局记录实际provider/manifest/import路径，明确SDK适配与JSONL适配差异。规则独立检查limp、短all-in/未满额再加注权、fold、check摊牌、未跟注返还、平分、筹码守恒及双方位置；模拟泄漏、坏响应、迟到、进程中断均有明确结果。既有50,388证据若输入/核心未变可复用，不重复冒充新实测。
- 停止：原冻结策略输出和worker抽查一致且规则/隔离门通过即封版；若新驱动与权威规则不一致先修驱动，不调策略去适配错误。旧Engine评估入口只保留为历史。

### B02：先分清尺寸覆盖，再试新尺寸

- 用户结果：面对3BB等公开价格，候选给出明确价格路由和合法raise-to；手后能看到精确匹配、已声明外推或离树。
- 依赖/所有权：B01；Bot主负责人写候选 `contracts.py/policy.py`、lab覆盖工具及 `test_hu_pio_prices.py`。B02a只做诊断/路由规格，独立于D1；B02b新增行为为研究候选，参考表驱动的尺度依赖D1，不直接升级基线。
- 范围：先只处理100BB、无ante、BB对2/2.5/3BB open；另一个小增量再处理limp iso。比较原尺度、单独新尺度两臂，牌类/混频/翻后策略保持固定。显式 `tree/modelId` 选择7/7.5/9/10.5BB等，不能在运行时挑“看起来更优”的表。
- 主验收：每个open价格全1326组合；价格网格相邻值±1筹码及3bet6–11BB边界，检查整数raise-to、最小加注、100BB上限、完整公开路径。3BB不得只修改网格却保留 `<=2.6` 的防守分支缺口。旧合法回退仍可用，但单独计数routing、worker fallback与tree覆盖；未知尺度明确离树，不伪造候选概率。limp4BB实验必须连到真实后续防守。
- 停止：价格/金额身份、规则与观察门通过即冻结；仍无质量/强度结论。不要顺带修改首入牌类或短码策略。

### B03：首入与limp结构

- 用户结果：候选在同一2.5BB含limp菜单下提供可追溯首入分布，弱非同花边界与价值limp能解释其来源。
- 依赖/所有权：B01/B02、所用根及limp后分支D1；候选 `preflop.py`、lab投影和 `test_hu_pio_first_in.py`。
- 范围/交付：只选 `100bb_25x_Limp` 一个model；2x/3x仅raise/fold是独立实验臂。先首入概率模块（纯函数返回分布），B06再接逐次抽样；不把所有灰色牌改成“永远继续”。同时列出limp后未覆盖分支并使用明确候选回退。
- 主验收：169→1326正确、全部分布非负且和为1，Q2o/J3o/T4o及价值/阻断limp可逐组合对照D1；根均匀权重，后续条件阻断权重。报告进入新limp底池的真实到达量与后续表现。若没有limp后可用策略，限制为离线研究，不进入可选完整练习版本。
- 停止：首入模块、来源和未知处理通过即封版；频率接近不作为行动价值或变强完成门。

### B04：BB防守随价格与对手来源变化

- 用户结果：2BB与3BB开池下的call/fold/3bet不再仅套同一粗桶，有明确条件范围和尺度语义。
- 依赖/所有权：B02、相关D1；候选 `preflop.py` 的BB分支、`test_hu_pio_defense.py`。与B03串行，避免同文件并写。
- 主验收：分别固定五份来源树，沿SB实际公开开池概率条件化，兼容组合阻断加权后重算BB分布；直接引用既有审计方法，不重造CFR管道。既比动作类别，也比精确3bet尺度，区分参考到达与Bot自身到达；逐一列出来源覆盖/未知比例。2.5BB的7.5与10.5BB树分别验收，不能平均。新增对手偏离仅属于有标签的外推压力测试。
- 停止：本小片的防守、金额、合法回退和资源门通过；不把参考条件分布上的少弃牌解释成所有现实对手下更优。

### B05：再加注、全下与自然可达历史

- 用户结果：候选面对3bet/4bet/5bet shove能区分真实价格和公开历史，不把相同牌型强度代理套到所有节点。
- 依赖/所有权：B03/B04、对应前缀D1；候选再加注分支与 `test_hu_pio_reraises.py`。先SB对3bet，再BB对4bet，再深层shove，逐片冻结。
- 主验收：既跑38个强制历史压力集，也从根由候选和固定对手自然行动生成牌谱；报告自身历史相容性与自然到达次数。对2.5→7.5→21→100的A2s/76s保留诊断，未到达不报告实战损失；不得将候选零到达等同零EV。仅实际全下call/fold在范围、rake、阻断固定且质量足够时可用独立精确权益/结算核验，非全下不能用裸权益替代续街EV。
- 停止：当前小片全部路径的账本、价格与覆盖通过；稀有分支资格不足则保留未评分/候选回退，不裁剪范围凑结果。

### B06：真正混频与复盘一致性

- 用户结果：同一私牌在独立新手可以按声明概率改变行动；同一请求重试/恢复返回相同行动，手后范围不会误认为固定花色组。
- 依赖/所有权：B03分布模块；候选 `sampler.py/runtime.py`、新适配器及 `test_hu_pio_mixing.py`。接口先冻结；产品复盘消费由B09负责人负责，不并写共享合同。
- 设计：抽样键含版本、Bot私有随机种子、独立match/hand/decision身份与公开状态摘要；排除对手私牌、未来牌、参考答案与评分诊断。评估各版本用独立策略随机流，牌序seed与Bot私有seed分离；允许审计者复现，不能把公开牌序seed当作对手可预测的实战秘密。同请求幂等，跨手独立；不从调用次序消费共享全局RNG，避免超时重试改变行动。先固定私有seed的会话保存/恢复合同；若新增持久化，由产品负责人补损坏/恢复门，不能重启后暗中换seed。
- 主验收：固定相同牌类/组合跨独立hand key至少10,000次，按预注册二项/多项容差检验，并校正多个牌类的重复检验；极小概率使用精确区间，不能要求每行动必出现。验证重试/进程重启/恢复一致、seed改变生效、花色置换在无花色相关信息的翻前分布一致。不要把固定hash比例与随机样本频率用同一门验收。
- 复盘合同：统计分布API与实际抽样API分开；在重建“决策前自身范围”时，不暴露实际随机抽样的内部值/手后私牌，沿公开动作使用策略概率积分隐藏随机性。若要复原已发生的具体行动，由授权私有上下文另行复现。现有 `review_ranges.py` 枚举确定性旧策略的方法不能直接照搬成新混频范围。
- 停止：抽样统计、幂等与范围语义通过即封版；B08独立比较固定分组臂与真正混频臂，随机本身不保证增益。

### 所有B02–B06共用：短时资源与观察隔离门

当前运行事实：worker接受 `budgetMs=1..1000`，设 `runtime.timeout_ms=2*budgetMs`；核心实际预算 `min(450ms, timeout_ms/2)`，一个预热线程、迟到任务隔离；产品父层在 `budgetMs+100ms` 截止并关闭进程。不能只看8例约亚毫秒返回宣称长时可靠。

新候选不得在决策期间访问HTTP、LLM、数据库、外部Solver或候选答案；表仅在包校验后预载。固定单线程策略计算与父层隔离；100BB候选包预设上限16MiB，worker进程树峰值RSS上限256MiB（与现有Solver 2GiB门无关）。若小范围实测显示环境基线超过限额，先记录并预注册新预算再比较，不事后替赢家放宽。

主矩阵：budget=10/50/100/450/1000ms，各版本同预算、CPU、线程、冷启动/预热条件；1ms只作故障压力，不作为策略强度主门。主强度预算500ms（核心450ms），另50ms短时层。正常预热10,000请求报告p50/p95/p99、最大父层墙钟、峰值RSS、超时/忙线程/非法行动/安全回退数；正常主层要求非法与身份泄漏0、非预期fallback 0、p99≤预算，预算外行动不得发布。冷启动按现有5秒就绪门单列，不能混入预热时延。

故障注入覆盖慢策略、永久阻塞、迟到响应、错误request/hand/revision/sequence、重复重试、坏包哈希和截断包；父层在deadline返回合法保底并拒绝旧响应，后续请求不受污染。1ms层允许显式超时保底但不能偷偷删掉这些手的输赢。进程必须只收到严格白名单请求；父进程先改变隐藏私牌/未来牌/答案而保持可见请求不变，输出分布和同键行动应一致；额外字段直接拒绝。断言不以随机相等偶然成立。

### B07：局部行动价值（D3未到则明确待执行）

- 用户结果：手后可说某个**给定固定解与当前节点**的行动价值差，保持未知；不把整手多个局部差相加。
- 依赖/所有权：对应策略版本、D3；Bot主负责人仅写lab `local_value.py` 与独立评估测试。产品评分接纳另由D线/产品负责人执行。
- 主验收：对精确动作菜单与同一范围，计算 `max_a Q(h,a) - Σ_a π_bot(a|h)Q(h,a)`，单位BB/当前决定，标清Q的后续策略与模型；均衡混合中的等价行动不按频率错配罚分。已核验参考策略的加权Q也可另作比较，不能把两个基准混称。动作离树则Q未知，除非另解同一完整菜单；局部重新求解必须固定双方条件范围/质量/预算，不能拿换树后的值无标签代替。
- 全下call/fold可用独立精确权益检查结算与EV原点；单一固定续街参考的Q不等于候选完整策略继续后的真实价值。低到达/零到达/无EV分别保留状态。
- 停止：已声明覆盖内的单位、原点、范围、质量和独立核验通过；D3缺失就保持待执行，不伪造0。该卡不阻断独立实战试验，但阻断局部损失声明。

### B08：完整强度、统计与负结果

- 用户结果：能审阅“新Bot相对冻结基线，在何种对手与预算下改善多少”的完整证据，包括失败/无结论。
- 依赖/所有权：B01及被冻结候选、工程/资源/观察门；Bot主负责人写lab评估与统计，独立审查者只读。D1未通过的实验必须标“手工假设候选”，不得称为已验证Pio策略。正式策略接纳还要求D2。
- 固定比较：B0发行五文件与原JSONL适配；C0仅尺度、C1首入、C2防守、C3再加注、C4混频的单因素/累积版本，各有独立SHA。主确认只比较预先选定的一个C*与B0；开发臂结果全部保留，不从同一保留集挑赢家。翻后策略字节/算法相同；翻前造成的范围与底池分布变化是完整收益的一部分，不能事后替换有利翻后。
- 对手池：①B0直接交锋；②独立实现且不读本批候选的完整HU对手I；③开池2/2.5/3BB、limp/iso、多尺度防守的风格对手S1；④另一种压力/紧度风格S2。I不得只是同一 `v2_policy` 换参数；必须有实际完整策略、版本/代码SHA、使用资格与独立性说明。S1/S2可确定性脚本，但只能证明对应风格表现。当前未固定独立强对手，属于强度声明的阻断依赖；不得临时用random/call冒充强对手，也不因此自动安装/联网找Bot。
- 规则：真实PokerKit0.7.8原生HU，100BB每手重置、SB0.5BB/BB1BB、无ante、无rake的**实验规则**，双方同栈；这是实验设定，不反证CFR元数据。每个deck完整预洗牌，原物理座位的私牌与未来牌固定，两次交换候选/对手座位，按钮安排平衡；C*与B0对每个独立对手使用同一组deck/按钮。策略随机流与牌序分离，各旋转独立记忆；旧V2虽seed无行为影响，也不能省略独立发牌seed。
- 资源公平：同一机器、Python/SDK、预热、单线程、包预载、500ms主预算与50ms短时层；交替运行版本次序，记录CPU负载。跨版本同一墙钟/决策上限；超时保底照常计收益，进程故障按预注册规则处理，不删掉失败手。自适应对手按固定长度块保持记忆，版本/旋转之间重置，统计按块聚类；无记忆主实验另标。
- 预注册试验：pilot为4个开发seed×250个配对deck/对手；仅检查驱动、估计方差与预算，不作强度通过。确认建议20个全新保留seed×2,000个配对deck/对手。每对手每版本80,000手；I/S1/S2三组共480,000手，另B0直接交锋80,000手，主层总560,000手；50ms层先预注册同规模或按独立功效预算固定较小规模，不能事后因结果扩大。实际样本数在pilot后、看保留集前冻结，最大不超过本建议上限，达不到精度则无结论。
- 指标与区间：收益BB/100与C*−B0增量为主；每个deck的两次座位旋转先合成一个配对量，多个动作不是独立样本。对I/S1/S2使用同deck的版本收益差；对B0直接交锋统计C*净收益（公平零假设0）。按seed/自适应块进行预注册分层聚类bootstrap，至少10,000重采样，给95%区间、样本/簇数和每seed结果；独立对手池I/S1/S2事前等权，不按各自自然到达手数重加权。多版本/多对手/两预算的次要结论使用同时区间或明确探索性，不在中途反复看显著性就停止。
- 通过定义：主层对I/S1/S2等权平均增量的95%区间下界>0，点估计至少+1BB/100；B0直接交锋净收益下界>0；各对手经多重比较控制的下界>-1BB/100（预注册退化容限）。短时层需工程门通过且平均增量下界>-1BB/100；若只主层通过，则声明只适用500ms。容限是本包决策阈值，不是通用扑克强度标准；若质量/业务需要调整，只能在保留集开启前重注册。
- 停止：固定样本/资源上限到达即出结果；CI跨0写无结论，显著负增益写退化，失败版本保留，不能回滚删除牌谱后再报赢家。改变候选、样本方案或看过保留结果后调参，必须用新的确认集。报告不宣称exploitability、通用GTO、赛事胜率或未测强对手优势。

### B09：源仓精确提交后才集成产品

- 依赖/所有权：源仓策略、清单、观测/资源、局部声明与完整评估封版；正式接纳需D2，局部EV声明需D3。源仓主负责人先验证并提交新版本，产品负责人再集成精确提交，不拉最新main覆盖。
- 用户闭环：选择新provider、开始100BB练习、回合/下一手、保存与重启恢复、手后同版本策略范围、旧发行仍可选择；UI/MCP走同一业务服务，旧报告固定来源不变。实验评估未过时可保留隔离研究包，不提高 `strengthVerified` 或自动替换默认Bot。
- 允许新provider注册、source enum、manifest/版本、必要候选文件与锁映射；旧五文件/适配保持独立。复盘概率分布按B06实现，不能把候选决策表自动挂成标准答案源；50/30/20BB明确不受此100BB新版本支持或单独资格，不静默套用。
- 主验收：`components:check`、真实新worker、100BB整手/同版本恢复、损坏/截断包拒绝、旧发行/旧报告恢复、UI/MCP一致及观察隔离。若新增持久状态补重启/损坏门；只用幂等无状态抽样也须验证恢复身份稳定。组件检查之外的实际门按变更范围运行一次，冻结后不补UI优化或新尺寸。
- 停止：所有身份/版本/恢复/观察断言通过后交付本地提交；部署、参赛、推送、安装、购买许可另行授权，不是本包完成条件。

## 7. 可运行命令与验收顺序

### 设计阶段已运行的只读核查（2026-11-30）

```powershell
# cwd E:/poker_coach；只读组件快照，无安装/打包
npm run components:check
# 只写本线隔离收据，python -B避免在冻结包旁写字节码
.venv-bot/Scripts/python.exe -B .data/reference-candidates/pio-pack3-20261130/bot-development-plan-v1/verify_plan_inputs.py --worker-probe
git diff --check -- docs/task-packs/hu-pio-bot-strength-2026-11-30.md
```

不要当前执行 `components:check -- --bot=../riverline-bot`：该选项要求源仓HEAD等于锁定提交，当前main与锁不同；本轮以 `git show <锁定提交>:<文件>` 核对锁字节，不切换共享分支。不要运行 `bot:setup`，它会pip安装并写本机包。

### B01/B02a已提供的CLI与后续拟建命令

`baseline`、`coverage`、`prices`已实现并验证；`<run-id>`替换为唯一新目录名。规格固定产品提交、驱动/核心/输入摘要和隔离输出根，runner拒绝已存在的运行目录。`prices`是合成公开历史下的逐组合覆盖诊断，不比较非首入条件频率。下面使用已有环境，不安装依赖。

```powershell
# cwd E:/riverline-bot-worktrees/hu-pio-b01-20261201
E:/riverline-bot/.venv/Scripts/python.exe -B -m lab.hu_pio_v1 baseline --spec lab/hu_pio_v1/specs/baseline.json --output E:/poker_coach/.data/reference-candidates/pio-pack3-20261130/bot-development-plan-v1/runs/<run-id>
E:/riverline-bot/.venv/Scripts/python.exe -B -m lab.hu_pio_v1 coverage --spec lab/hu_pio_v1/specs/baseline.json --output E:/poker_coach/.data/reference-candidates/pio-pack3-20261130/bot-development-plan-v1/runs/<run-id>
E:/riverline-bot/.venv/Scripts/python.exe -B -m lab.hu_pio_v1 prices --spec lab/hu_pio_v1/specs/prices.json --output E:/poker_coach/.data/reference-candidates/pio-pack3-20261130/bot-development-plan-v1/runs/<run-id>
```

后续 `resources`、`local-value`、`match`、`summarize` **尚未实现**，当前CLI直接拒绝这些子命令，未伪造占位通过。各卡实施时再提供相应spec和命令；`local-value`缺D3须明确blocked/missing，不补零；`match`缺真实候选/独立对手/预注册计划须拒绝确认模式；`summarize`只读原始运行、保留失败和缺失。

已有源仓针对性回归入口（B01本次执行结果见第9节；后续按受影响代码使用，不套用冻结行为断言到新候选）：

```powershell
# cwd E:/riverline-bot-worktrees/hu-pio-b01-20261201；换用唯一临时目录
E:/riverline-bot/.venv/Scripts/python.exe -B -m pytest -q --import-mode=importlib -p no:cacheprovider --basetemp E:/poker_coach/.data/reference-candidates/pio-pack3-20261130/bot-development-plan-v1/runs/<run-id>/pytest tests/test_v2_preflop_v222.py tests/test_v2_deadline.py tests/test_v2_raw_fallback.py tests/test_riverline_adapter_depth.py
```

新候选的各 `test_hu_pio_*.py` 在对应卡交付后加入小范围门；B09再运行产品相关 `tests/game/bot.test.ts`、`bot-review.test.ts`、`bot-review-input.test.ts` 与新provider的UI/MCP/恢复测试。先核实这些测试的写目录与环境开关并隔离后执行，不直接复用日常服务数据目录。

## 8. 设计阶段验收（2026-11-30）与依赖

| 检查 | 当前结果与边界 |
| --- | --- |
| 按AGENTS读取产品状态/计划、Bot状态/队列/来源，核查实际入口、打包/运行/旧评估器 | 已完成只读限定核查；没有把历史pytest视为当前策略验收 |
| 5份CFR原件SHA与字节数、5份导出JSON摘要、38节点数 | 本轮脚本通过；资格仍D0，不认证编码/EV/质量 |
| 三份五文件核心、4份锁定适配文件 | 5×3核心SHA通过；`git show`锁提交、当前源仓及产品4适配文件一致 |
| 真JSONL worker 8例独立session复查 | 8/8行动与既有审计一致、fallback空；含3BB下AA到7BB、Q2o/J3o/T4o fold、深层A2s/76s call；只证明这些给定历史行为，不是整手损失或长期时限门 |
| `npm run components:check` | 98个产品固定组件文件通过；未升级组件 |
| 文档链接/命令入口/空白与差异 | 8个本地链接、7个产品现有路径与13个源仓代码/命令路径存在；本文件无行尾空白，`git diff --check`通过（新文件另用逐行检查覆盖）；拟建CLI明确未执行 |
| 策略修改/完整回归/对战/局部EV/产品新provider旅程 | 本轮均未执行；不可写成通过 |
| 本地提交 | 无；仅本任务包工作区文件与Git忽略的隔离收据/脚本，不暂存或提交其他聊天文件 |

阻断依赖按范围区分：D1可读树证据阻断数据驱动策略接纳；D2质量与用途阻断正式策略来源；D3行动EV阻断局部损失声明；真实独立完整对手与B01驱动阻断完整强度结论。它们不阻断先完成覆盖诊断与评估入口。文件在Git忽略目录，接续/换机先检查本地存在和摘要，缺失则报告缺输入，不假定远程具备。

设计阶段选定B01作为首个执行增量，现已按第9节完成，B02a也按第10节完成。本轮在数据资格边界封版：参考表驱动的B02b尺度候选仍待D1，不能同时调范围、尺寸和混频。

## 9. B01执行与验收（2026-12-01）

用户已要求执行。本增量的行为闭环：从可执行CLI进入**产品现有BotRegistry**与冻结JSONL worker，使用**产品现有PokerKit0.7.8 helper**回放公开前缀并完成整手；结果固定provider、代码/输入身份、物理座位与实际回退状态。没有实现新策略、表导入、评分或强度统计。

### 实现与所有权

- 独立源仓工作树：`E:/riverline-bot-worktrees/hu-pio-b01-20261201`；分支 `codex/hu-pio-b01-20261201`；基于源仓 `f41cb6a54dcc3483d7e5079301be18f3966dd2a8`。
- 本地提交：`b5ee8edd9d91a2d421baca58993a5fa0ffd5eeb5`，仅8个新增文件、826行：`lab/hu_pio_v1/` 与 `tests/test_hu_pio_harness.py`；[使用说明](../../../riverline-bot-worktrees/hu-pio-b01-20261201/lab/hu_pio_v1/README.md)。源仓共享main未切换、未合并；产品组件锁未更新。
- Python驱动通过新JSONL桥调用产品 `BotRegistry -> HuWorker -> worker.py -> V2Runtime`，合法保底、迟到拒绝与身份验证继续由产品现有父层执行。规则调用独立既有Python环境，不复制下注/结算引擎，不用旧 `Engine` 胜率脚本。
- helper内部按钮固定在规则座位1；驱动同时映射牌序前四张的私牌、公开数组与actor到物理座位，覆盖物理按钮0/1。完整牌序只交规则权威；Bot观察从白名单重新构造并深拷贝，不传对手私牌、未来牌、参考频率或答案。保留产品服务的真实历史表示，不替Bot悄悄补写缺失call金额。
- 固定规格同时检查产品HEAD、6份规则/父层/合同/store/依赖锁摘要、三处核心字节和5份本批输入摘要；同提交下驱动脏改也拒绝。离线诊断使用既有干净 `verified-bot`，实时决策仍用产品安装包，两者五文件逐字节一致。
- 一名子Agent做限定只读审查，未改文件/执行重型检查，未发现座位、观察或结算阻断；其身份钉选建议已补齐。外层JSON进程的故障测试与产品父层原有故障测试分别记录，不混称为新增核心时限验证。

### 实际执行结果

环境：Windows PowerShell；现有Python3.14.3、chipzen-bot0.4.0、PokerKit0.7.8及产品既有Node/tsx；不安装依赖、不启动服务、无端口或数据库写入。运行目录均独占于本线 `bot-development-plan-v1/runs/`。以下三类证据不能互相替代：

| 门 | 命令/目录与结果 |
| --- | --- |
| 小范围新驱动测试 | 初次 `pytest ... tests/test_hu_pio_harness.py` 为17通过/1失败；原因见下，不隐去负结果 |
| 针对性回归 | 工作树中 `E:/riverline-bot/.venv/Scripts/python.exe -B -m pytest -q --import-mode=importlib -p no:cacheprovider --basetemp E:/poker_coach/.data/reference-candidates/pio-pack3-20261130/bot-development-plan-v1/runs/pytest-b01-final-20261201 tests/test_hu_pio_harness.py tests/test_v2_preflop_v222.py tests/test_v2_deadline.py tests/test_v2_raw_fallback.py tests/test_riverline_adapter_depth.py`：**26 passed，9.96秒**；含18项新驱动门与8项冻结策略/时限/原始保底/适配回归 |
| 审查后身份门 | 最后只修改规格/身份断言，使用 `--basetemp .../runs/pytest-b01-identity-20261201` 重跑 `tests/test_hu_pio_harness.py::test_package_tampering_and_output_reuse_fail_closed`：**1 passed，0.10秒**，含新驱动摘要漂移拒绝；未重跑不受影响的26项全集 |
| 产品既有真实边界 | 产品目录中 `$env:PYTHONDONTWRITEBYTECODE='1'` 后 `node --import tsx --test tests/game/bot.test.ts`：**4 passed，1.12秒**；实际silent/late/crash/malformed子进程、泄漏字段拒绝、stale/duplicate/非法响应保底、真实Python消费者及重启门通过；不是新增策略强度门 |
| 最终固定提交CLI | 按第7节baseline命令，输出 `.../runs/baseline-b01-b5ee8ed-20261201/`：**passed，0.858秒**；收据sourceCommit为 `b5ee8ed...`、工作树与产品驱动diff为空 |
| 组件与提交边界 | `npm run components:check`：**98文件通过**；源仓暂存差异审阅、`git diff --cached --check`通过，只有上述8文件；核心、适配、Solver和产品业务文件未入提交 |
| 文档与最终收据 | **11个本地链接、文档行尾空白检查、最终收据与已提交源码/spec摘要一致性通过**；最终源仓工作树干净、共享main仍为原提交 |

最终机器收据（本机资产：`../../.data/reference-candidates/pio-pack3-20261130/bot-development-plan-v1/runs/baseline-b01-b5ee8ed-20261201/receipt.json`）与覆盖诊断（本机资产：`../../.data/reference-candidates/pio-pack3-20261130/bot-development-plan-v1/runs/baseline-b01-b5ee8ed-20261201/coverage.json`）：

- **新执行**38前缀真实规则重放、103参考行动合法检查；8例真实worker与旧审计行动一致；改变隐藏对手牌/未来牌/父层合成答案后，观察字节内容与行动保持一致。
- **新执行**4个固定发牌seed×2副牌×2个按钮位置，共16手完整冻结Bot规则冒烟；40次真实决策，翻前/翻牌/转牌/河牌分别26/9/3/2次，provider均为冻结V2，fallback=0。牌序与样本为合成工程检查，收据不输出胜率、BB/100或强度区间。
- **复用**50,388次逐组合离线决策的旧固定审计；本轮未重新穷举，收据显式 `newlyEnumerated=false`，不声称新增50,388次实战样本。
- 3BB节点新诊断为 `VS_OPEN:D100:O300:3B0:4B0`、`offGrid=true`、账本consistent、离线AA原因为 `premium_price_aware_3bet`；真实worker仍raise到700筹码=7BB，参考菜单为900筹码=9BB。这证明覆盖/尺度不同，不能据此宣称应直接改成9BB或有特定EV损失。

开发失败保留于 `runs/coverage-b01-dev1/receipt.json` 与 `runs/pytest-b01-dev1/`：一是离线review严格拒绝安装包中的历史 `__pycache__`，修正为只读既有干净副本并核对与实时包一致，未删/改任何原包；二是输出边界测试误把允许根内的tmp目录当成“越界”，修正测试路径后通过。相关修复先跑受影响门，随后才跑一次上述集成门。没有用换策略、换Bot或放宽数据资格绕过失败。

截至B01封版：源仓工作树干净，提交保留在独立分支；产品仅本任务包发生本线文档更新，另一个Solver任务包保持原样，产品文档未提交。当时B02–B09、10,000请求资源矩阵、局部EV与完整强度均未执行。随后用户要求完成本轮验收，B02a的独立执行见下节。

## 10. B02a执行与本轮最终验收（2026-12-01）

### 固定范围与交付

本轮完成冻结Bot的价格/尺度诊断闭环，不改实时路由、范围、尺寸、混频、翻后策略或评分来源。另一条数据线仍为结构规范化与合同拒绝完成，S01–S03的原树语义、质量材料未到；本轮不重试Free、不替对方造数据资格、不使用未知EV。

源仓独立分支仍为 `codex/hu-pio-b01-20261201`，新增本地提交 **`d2485d0ca3f64f43f8d651bf801d1e0c0b1987fc`**，基于B01的 `b5ee8ed`。只修改/新增5个本线文件：`lab/hu_pio_v1/prices.py`、`specs/prices.json`、CLI入口/README与 `tests/test_hu_pio_prices.py`；466行新增、4行删除。共享Bot main仍是 `f41cb6a...`，没有合并、推送或产品组件升级。

`prices`规格固定51种公开历史，其中50合法、1个199筹码开池应被拒绝。合法部分包括首入、BB对limp、2/2.25/2.5/2.6/3BB及相邻一筹码开池、6–11BB 3bet走廊与网格邻值、2.2×4bet金额的±1/±2筹码、limp后2.5/3/4/5/6BB iso。所有合法前缀均经真实PokerKit重放，并枚举全部1326组合与两个物理按钮位置；每个物理场景另有AA/A5s/A2s/76s/Q2o/T4o六组私牌的真实worker对照。

实际路由以离线捕获冻结策略的真实函数调用为证据，`offGrid`单独保留，不能据此猜测路由。父层观察仍只传自身私牌和公开前缀；参考数据只投影五树分别标识的动作/精确raise-to菜单，概率不参与Bot决策或本轮比较。没有参考菜单的场景留空，不寻找最近尺寸补值；所有参考菜单保留 `menuSemanticsQualified=false`、`actionEV=null`。

这里的非首入1326组合计数是**强制给定公开历史的合法私牌覆盖**，不是各方沿历史条件化后的范围、自然到达率、真实对局样本或EV损失。既有审计的条件概率与联合阻断口径没有被改写或替换。两个按钮位置属于重复检查，不能把132,600次决定当作132,600个独立强度样本；去重后的公开历史/组合对为66,300个。

### 命令、代码版本与实际结果

运行环境与B01相同，独立本地目录、无服务/端口/数据库写入。主要命令在 `E:/riverline-bot-worktrees/hu-pio-b01-20261201` 执行：

| 门 | 实际证据与结果 |
| --- | --- |
| 初测 | `E:/riverline-bot/.venv/Scripts/python.exe -B -m pytest -q --import-mode=importlib -p no:cacheprovider --basetemp E:/poker_coach/.data/reference-candidates/pio-pack3-20261130/bot-development-plan-v1/runs/pytest-b02a-dev1 tests/test_hu_pio_prices.py`：**21 passed，1.41秒** |
| 冻结后的受影响集成门 | 同pytest入口，`--basetemp .../runs/pytest-b02a-final-20261201`，文件为 `test_hu_pio_harness.py`、`test_hu_pio_prices.py`、`test_v2_preflop_v222.py`、`test_v2_deadline.py`、`test_v2_raw_fallback.py`、`test_riverline_adapter_depth.py`：**47 passed，9.83秒**；此时尚未补入下面3项拒绝错误注入测试 |
| 审查后仅复验失效门 | `--basetemp .../runs/pytest-b02a-rejection-fix-20261201`，执行 `tests/test_hu_pio_prices.py::test_under_minimum_open_is_a_rule_rejection_in_both_physical_positions` 与 `::test_other_rule_failures_cannot_pass_the_under_minimum_price_gate`：**4 passed，0.71秒**；含3项新注入，未把47项全集写成修复后重跑 |
| 最终提交价格CLI | 第7节 `prices` 命令，输出 `.../runs/prices-b02a-d2485d0-20261201/`：**passed，5.935秒**；50个合法公开历史×2按钮×1326组合＝**132,600次新离线决定**，600例新真实worker对照；两例199筹码开池均因低于200最低金额而拒绝 |
| 最终提交B01兼容复验 | 第7节 `baseline` 命令，输出 `.../runs/baseline-b02a-d2485d0-20261201/`：**passed，0.794秒**；38前缀/103行动、8例worker及16手完整规则冒烟仍通过 |
| 固定组件/提交审阅 | `npm run components:check`：**98文件通过**；源仓暂存区精确5文件，`git diff --cached --check`通过；冻结 `submission/` 与适配 `adapters/` 无差异 |
| 文档与收据收尾 | **14个本地链接、文档行尾检查、最终两份收据与当前源码/spec/产品驱动摘要一致性通过**；本线任务包 `git diff --check`通过；源仓独立工作树干净 |

一名子Agent做限定只读审查，无并行实现或递归委派。审查发现初版负例分类会把任意 `remote_error:` 当作预期的最低加注拒绝；现已改为只接受PokerKit0.7.8对“199低于200”的确切错误，新增错误actor、版本错配和进程超时注入，三者都必须失败。初版实际运行收到的本来就是正确最低金额错误，但该验收逻辑缺口仍修复并重新验证，没有隐藏失败或换策略绕过。

最终价格收据（本机资产：`../../.data/reference-candidates/pio-pack3-20261130/bot-development-plan-v1/runs/prices-b02a-d2485d0-20261201/receipt.json`）、价格矩阵（本机资产：`../../.data/reference-candidates/pio-pack3-20261130/bot-development-plan-v1/runs/prices-b02a-d2485d0-20261201/price-matrix.json`）、当前提交的B01收据（本机资产：`../../.data/reference-candidates/pio-pack3-20261130/bot-development-plan-v1/runs/baseline-b02a-d2485d0-20261201/receipt.json`）固定源码、规格、核心、输入和产品驱动摘要。离线合法化fallback与worker fallback均为0，两个物理按钮的行动计数、路由、原因和菜单覆盖一致。尚未实现的资源/局部EV/对战子命令仍拒绝执行，不返回占位通过。

### 已定位的行为与后续单因素队列

以下每行均为一个按钮位置下1326组合的**覆盖计数**，不能外推为有到达权重的实战频率：

| 场景 | 当前冻结Bot行为 | 解释与处理 |
| --- | --- | --- |
| BB对2BB | 854 call、252 fold、220 raise到8BB；候选菜单3bet到7BB | 220组合动作类别相同但尺寸离树；不把220/1326写成策略损失 |
| BB对2.5BB | 同样854/252/220，raise到10BB；三份对应菜单分别7.5/7.5/10.5BB | 三树分开保存，均不可用10BB冒充精确匹配 |
| BB对2.60/2.61BB | 前者854 call/252 fold/220 raise10.4BB；后者802 call/272 fold/196 raise5.32BB/56 raise6.22BB | 一筹码触发简化分支→legacy切换，入价格路由研究队列；不是本轮策略修复 |
| BB对3BB | 694 call、380 fold、196 raise6BB、56 raise7BB；候选9BB | 合法、worker无fallback，但价格off-grid且走legacy；合法不等于精确覆盖 |
| SB对5.99/6BB及11/11.01BB 3bet | 5.99与11.01走边界保守分支：1272 fold/54 raise；6至11含7.5BB走连续分支：400 call/872 fold/54 raise | off-grid的6/7.5/11BB仍有显式连续路由；门槛跳变后续独立验证，不能仅扩大网格宣称解决 |
| BB对16.48/16.49BB 4bet，前序2.5→7.5BB | 前者legacy：1174 call/152 fold；后者简化4bet分支：70 call/1216 fold/28非全下raise/12全下 | 2.2×金额容差产生明显路由跳变，保留为B02b/B05候选假设；没有行动EV，不能称确定亏损 |
| BB对limp | 882 check、444 raise2.5BB；候选4BB | 网格标志false仍走legacy，另立iso尺寸小片，不把网格标志当作来源覆盖 |

`next-experiment-gates.json`明确下一步B02b参考驱动策略实验 `canRunStrategyExperiment=false`，要求D1来源/节点/菜单资格、固定单一处理臂与回退、相同私牌/公开前缀/预算及后续覆盖门；本轮没有选定、安装或默默启用新尺寸。

### 本轮停止条件与尚未通过的门

**本轮结论：B01＋B02a工程与只读覆盖诊断通过，范围冻结；不是Bot强度通过。** 当前工作树提交干净，源仓共享main和产品锁保持原版本，产品任务包留工作区未提交。运行期间共享产品目录出现其他聊天的 `runtime/game/auto-review.ts`、`runtime/game/bot-review-input.ts`、`src/modules/play/review.ts` 等修改与新增任务文件，本线未写、暂存或提交；本线六份固定驱动及核心身份检查仍通过。

正式数据驱动B02b/B03–B06仍待D1，正式策略来源仍待D2；局部EV待D3，完整强度还需独立完整对手与预注册比较。10,000请求资源矩阵、局部EV、完整对战、产品新provider、正式评分/标准题、部署与参赛均未执行。本轮不为继续推进而放宽这些门，也不把诊断牌谱、旧穷举或频率接近写成强度证明。

遵循[状态](../current-status.md)、[计划](../development-plan.md)、[执行规范](../execution-protocol.md)及[Git协作](../git-workflow.md)。后续状态/计划由其负责人只链接本包结果，本轮不越权改写。
