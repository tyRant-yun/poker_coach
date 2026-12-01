# Solver 上游审查与源桌 HU 接入任务包（2026-12-01）

状态：**上游静态审查与独立算例已完成；引擎/产品接入、数值质量和强度验收未执行**。研究基线为产品 `ed6f233ea9294ba4513dfe10933058a919566f8b`。后续主 Agent 的实现与检查以其独立验收记录为准，本文件不代报通过。

## 目标、所有权与主验收

按用户最新范围，本目标是原生 HU，以及六人 cash 桌不同原位置形成的 HU 底池；常规非赏金 MTT 分开支持 chipEV 与 ICM。**不要求三人以上同时求解，也不以选择六人内核作为前置任务。**“六人来源 HU”必须保留原桌位置、公开动作、筹码账本和范围依据，不能改名为原生 HU 翻前来源。

本审查 Agent 独占本文件和 `.artifacts/solver-upstream-research-20261201/`，不递归委派。产品合同、源仓实现、状态/计划、生成组件、提交与集成由主 Agent 独占。旧 Pio 原件/导出/审计、两个旧任务包、固定解、Bot 冻结发行保持只读。本轮没有安装、fork、推送、参赛、部署或运行第三方求解/训练程序。

主验收分三层：①源桌上下文映射与拒绝状态；②声明模型内数值正确性和质量；③产品 UI/MCP 同业务服务及旧数据恢复。工程跑通、数字下降、论文强度和产品完整性分别记账。

## 开源与论文核查

2026-12-01 通过已连接 GitHub 的只读 API 核对仓库、精确提交、源码树、文件和候选 releases；通过 web 检索论文及作者资料。精确提交对应的文件定位和哈希见[证据](../../.artifacts/solver-upstream-research-20261201/upstream-evidence.json)。默认分支信息是查询时观察值，不作后续自动升级依据。

| 项目 / 精确提交 | 真实适用范围 | 许可与维护证据 | 本目标的选择 |
| --- | --- | --- | --- |
| [b-inary/postflop-solver](https://github.com/b-inary/postflop-solver/tree/9d1509fe5077d019825f833eed04b16d342dfda1) `9d1509fe5077d019825f833eed04b16d342dfda1` | 两名活跃玩家的 flop/turn/river 离散行动树；两份范围；可计入最多四名已弃牌玩家的 bunching；不是六人共同决策，也不含翻前整局求解 | [README](https://github.com/b-inary/postflop-solver/blob/9d1509fe5077d019825f833eed04b16d342dfda1/README.md)与 LICENSE：AGPL v3 或以后版本；作者自 2023-10 暂停开源开发。查询默认 head 仍为本精确提交 | **保留为现有 HU 基座**；先补源桌上下文和独立门，再决定是否在现有 Solver 源仓作限定补丁；没有新 fork 的必要 |
| [bupticybee/TexasSolver](https://github.com/bupticybee/TexasSolver/tree/00f4f16d1c11af53d3b32d04f27432616d50cdde) `00f4f16d1c11af53d3b32d04f27432616d50cdde` | HU hold'em/short-deck 翻后；源码明确拒绝玩家数不等于 2；两份范围和有效筹码 | LICENSE 为 AGPL v3；README 又要求部分代码/服务集成联系商业许可，存在待澄清的许可表述，不能只据仓库标签作集成决定 | **作为隔离数值交叉对照候选**；不替换已有引擎，不为 6-max 来源 HU 另 fork 一个重复内核 |
| [google-deepmind/open_spiel](https://github.com/google-deepmind/open_spiel/tree/4956843d7375e29a4c986425c66f897d7ac15340) `4956843d7375e29a4c986425c66f897d7ac15340` | 通用博弈/算法框架；Universal Poker 规则注册 2–10 人，支持 ACPC 配置；自带 subgame 私牌分配入口明确仅两人 | 主仓 Apache-2.0；Universal Poker 是可选 ACPC 依赖，[其 README](https://github.com/google-deepmind/open_spiel/blob/4956843d7375e29a4c986425c66f897d7ac15340/open_spiel/games/universal_poker/README.md)明确核心团队未广泛审查/测试；依赖许可仍应逐项核对 | **小博弈算法 oracle 候选**；不当作已训练扑克策略、MTT solver 或完整产品引擎，不 fork 整个框架 |
| [SihanLv/Pluribus](https://github.com/SihanLv/Pluribus/tree/69756690b858482c97775fb89b660686d871704c) `69756690b858482c97775fb89b660686d871704c` | 六人 100BB、每手重置、离散动作/桶抽象的研究复现；Python 与可选 Rust，蓝图+实时搜索 | 代码 Apache-2.0；论文/附录另属原作者。README 自报本地约 277GB 蓝图但未附公开模型；本次 tree/release 查询没有发布 checkpoint，releases 为空 | **只参考研究设计和验证阶梯**；本目标不需要六人内核，不 fork、不下载大模型，不承接其强度结论 |
| [MKovNEU/Poker-Solver-v3](https://github.com/MKovNEU/Poker-Solver-v3/tree/e4bdb3f43f0825a18335694610710761d84043f6) `e4bdb3f43f0825a18335694610710761d84043f6` | HU 翻后；前置 2–6 人等筹码翻前模型禁止形成多人 flop，使用 equity×realization/playability 叶子和独立对手近似 | API `license=null`；固定树未见 LICENSE/COPYING，releases 为空；没有据此取得复用许可 | **拒绝集成/fork 为本目标内核**；可核对公开设计线索，不能称成熟六人 solver，也不复制其代码 |

### b-inary 的具体能力与边界

固定源码 [CardConfig](https://github.com/b-inary/postflop-solver/blob/9d1509fe5077d019825f833eed04b16d342dfda1/src/card.rs#L37) 只有两份 `Range`；[树配置](https://github.com/b-inary/postflop-solver/blob/9d1509fe5077d019825f833eed04b16d342dfda1/src/action_tree.rs#L84)含初始底池、单一有效筹码、分街两侧下注菜单、`rake_rate/rake_cap`。它适合作为已声明 HU 子博弈的数值核心，不直接表达原桌全部筹码、多个边池资格、完整翻前或任意赛事效用。

[BunchingData](https://github.com/b-inary/postflop-solver/blob/9d1509fe5077d019825f833eed04b16d342dfda1/src/bunching.rs#L71)预计算：给定双方私牌和后续公共牌时，最多四名弃牌玩家还能持有哪些相容私牌及权重。它确实计入弃牌者之间与已知牌的互斥；这与让四名弃牌者继续行动不同。上游列出的四弃牌预计算额外内存约 3.42GB，再加结果表及求解树；因此**不能把当前产品 profile7 的 2GiB 预算视为已覆盖 bunching**，必须独立预检，不能删弃牌范围凑容量。

这里应区分“各席 own-action reach 因子”和“已经边际化的后验范围”。若来源保留各席沿同一公共路径的行为似然，并证明发牌先验及行为模型可以写成这些因子的乘积，再施加全局牌张互斥，则可由该表示恢复所声明模型的联合分布。直接把几份独立后验边际相乘，不能自动恢复任意联合后验；bunching 也不会自行补齐缺失的弃牌策略、策略相关性或历史。只有双方边际、缺失弃牌依据时，应显式记录 `folded-card-effects=not-modelled` 等同义状态，研究结果不得标作完整六人来源真解。这些是待定合同语义，不是本轮新增协议字段。

[终端结算](https://github.com/b-inary/postflop-solver/blob/9d1509fe5077d019825f833eed04b16d342dfda1/src/game/evaluation.rs#L22)使用 `min(pot × rake_rate, rake_cap)`，包括翻后 fold 终端。是否符合目标牌室的 no-flop-no-drop、cap 人数、舍入、未跟注退回、已扣/待扣和不同币值，要由适配器声明并核验，不能仅传入 5% 就声称牌室 rake 完整支持。[质量函数](https://github.com/b-inary/postflop-solver/blob/9d1509fe5077d019825f833eed04b16d342dfda1/src/utility.rs#L279)对无抽水与有抽水分别计算：有抽水使用双方 `BR−current` 增益均值。存在 pot-dependent rake 时，两席 utility 未必常和；支持该终端和算出该指标不自动得到 HU 零和 DCFR 收敛保证。

上游 README 的速度优于商业软件是作者自报；本次未重跑。已有单线程、范围/profile/质量门继续有效，上游多线程或完整下注树功能不能绕过 Riverline 的模型和资源门。源码中的 DCFR、压缩、同构与测试可以保留参考，不能据此宣称任意尺寸全街 GTO 或 Bot 整体强度。

### 交叉对照与排除依据

TexasSolver 的 [BestResponse.cpp](https://github.com/bupticybee/TexasSolver/blob/00f4f16d1c11af53d3b32d04f27432616d50cdde/src/solver/BestResponse.cpp#L344)有明确 HU 限制。其 [PR #233](https://github.com/bupticybee/TexasSolver/pull/233)在 2026-11-06 合并，修复 chance 归一化遗漏另一方两张私牌；当前 head 的 `possible_deals` 已减四张。PR 的枚举示例与商业对比仍是上游自报、非本次执行；尤其不能用旧 release 或 `console` 分支未经核对的二进制作 oracle。README 的 Pio 1.0/旧 TexasSolver 基准不证明当前版本或我们的范围适配通过。抽水、ICM、弃牌 bunching 及产品级持久化合同本次未核实为受支持。

OpenSpiel 的 [Universal Poker 注册](https://github.com/google-deepmind/open_spiel/blob/4956843d7375e29a4c986425c66f897d7ac15340/open_spiel/games/universal_poker/universal_poker.cc#L106)支持多人规则表示，但 [subgame 私牌分配](https://github.com/google-deepmind/open_spiel/blob/4956843d7375e29a4c986425c66f897d7ac15340/open_spiel/games/universal_poker/universal_poker.cc#L694)硬检两人。其 [exploitability.py](https://github.com/google-deepmind/open_spiel/blob/4956843d7375e29a4c986425c66f897d7ac15340/open_spiel/python/algorithms/exploitability.py#L120)仅将 `exploitability` 定义给两人常和博弈，并另给各席 BR 改进及 NashConv。适合用 Kuhn/Leduc、小型显式树验证算法和效用变换；完整扑克规模、任意联合范围、rake/ICM 扩展及实时预算都不能由“框架支持 n-player”推出。

SihanLv 不是原 Pluribus 作者代码。其 [paper-gaps §11](https://github.com/SihanLv/Pluribus/blob/69756690b858482c97775fb89b660686d871704c/docs/paper-gaps.md#L257)明确多人 vector showdown 对手彼此独立，自报三人河牌相对穷举平均误差 1.7% pot、最大 4.8%；本次未复测。Python [MC sampler](https://github.com/SihanLv/Pluribus/blob/69756690b858482c97775fb89b660686d871704c/pluribus/search/agent.py#L176)及 [Rust sampler](https://github.com/SihanLv/Pluribus/blob/69756690b858482c97775fb89b660686d871704c/rust/src/search.rs#L135)固定搜索者实际私牌；[vector 说明](https://github.com/SihanLv/Pluribus/blob/69756690b858482c97775fb89b660686d871704c/pluribus/search/solver_vector.py#L22)也承认这与全范围平衡搜索不同。其 [TODO](https://github.com/SihanLv/Pluribus/blob/69756690b858482c97775fb89b660686d871704c/docs/todo.md)尚有搜索优于蓝图未定、配置 500 搜索桶未实际使用等事项。源码与验证脚本可读，不等于模型和完整训练日志可得；日志重放与评牌正确性不证明对战强度。其每手等筹码重置、筹码收益与当前 MTT ICM 目标不同，没有核实赛事/抽水适配。

MKovNEU 的 [game.cpp:128](https://github.com/MKovNEU/Poker-Solver-v3/blob/e4bdb3f43f0825a18335694610710761d84043f6/src/preflop/game.cpp#L128)删去会使 flop 超过两人的 call，[:235](https://github.com/MKovNEU/Poker-Solver-v3/blob/e4bdb3f43f0825a18335694610710761d84043f6/src/preflop/game.cpp#L235)拒绝多人 flop；[solver.cpp](https://github.com/MKovNEU/Poker-Solver-v3/blob/e4bdb3f43f0825a18335694610710761d84043f6/src/preflop/solver.cpp#L149)使用启发式 realization 份额，[:195](https://github.com/MKovNEU/Poker-Solver-v3/blob/e4bdb3f43f0825a18335694610710761d84043f6/src/preflop/solver.cpp#L195)乘各独立对手相容质量；[:338](https://github.com/MKovNEU/Poker-Solver-v3/blob/e4bdb3f43f0825a18335694610710761d84043f6/src/preflop/solver.cpp#L338)名为 exploitability 的数值是该模型各席 BR 改进均值。几秒收敛、六人 smoke test、EV 和接近零，均不能解除菜单删除、模型偏差与许可缺口。即使最新目标仅要六人来源 HU，也不应先改变真实翻前行动树来强制形成 HU。

### 原论文、作者社交与收敛口径

Brown/Sandholm 的 [2019 Pluribus 原论文](https://noambrown.com/papers/19-Science-Superhuman.pdf)报告六人 NLHE 的职业选手对战、蓝图与实时搜索；明确多人算法没有继承两人零和的 Nash 收敛保证，并在材料声明中说明未公开原代码，只提供主要组件伪代码。该论文是原系统的实证证据，不能转移给同名复现。作者 [Reddit AMA](https://www.reddit.com/r/MachineLearning/comments/ceece3/ama_we_are_noam_brown_and_tuomas_sandholm/)可提供方差缩减和训练工具的线索；本轮不用第三方评论、截图、自称复现或星标数量作为接纳证据。

数学口径也不能反向夸大：对于**同一明确博弈**的精确各席 BR，NashConv 是单方偏离改进之和，仍能界定模型内 ε-Nash；“多人所以任何 NashConv 都无意义”不正确。缺少的是通用 CFR 的收敛保证、HU 的安全值/均衡可交换性质，以及近似 terminal/范围/抽象之外的保证。本目标虽只要求当前 HU，rake 或 ICM 仍可能使两名决策者的模型不再常和。局部河牌或被删菜单内的指标不得标为完整扑克 exploitability。

## 源桌 HU 适配核查

只读检查了基线 [bot-review-input.ts](../../runtime/game/bot-review-input.ts) 和 [seating.ts](../../src/modules/play/seating.ts)。现有 Bot 复盘已以 `active.filter(Boolean).length === 2` 为入口门，并按原桌位置标签顺序确定 OOP/IP；因此六人原桌剩两人不是全新玩法入口。当前配置主要是双方范围、底池和有效筹码：Hero 是公共牌相容均匀范围，对手来自传入 `weights`，`stack` 通过最小值归一；它是声明的决策局部模型，不自动含完整原桌历史联合分布、四弃牌来源、真实双方位置范围或赛事效用。

| 需保留的信息 | 本目标的解释与拒绝条件 | 最小独立验收 |
| --- | --- | --- |
| 原桌、座位与位置 | 明确原生 HU/原桌 6、原按钮/盲注、物理席位与规则席位、两名在池者及 OOP/IP。6-max 的 SB 与 BTN 是不同席，不能套 HU 的 BTN/SB | 全 15 个位置对 × 两种 Hero 身份 × 六次物理轮转；路径恢复后映射不变；坏/重复/缺位置明确拒绝 |
| 公开前缀与范围 | 同一来源深度、完整 action path、动作金额单位、各席 own-action reach 或边际后验语义、逐组合权重、双方及弃牌者牌张阻断；未知不回退成认证范围 | 用小范围穷举相容联合发牌，验证公共前缀更新；验证改 Hero/对手真实私牌或未来牌不影响未授权范围；六人来源不能命中 HU 专用翻前库 |
| 底池、dead money 与 EV 原点 | 按每席起始筹码、已投入、当前街投入、待跟、未跟注退回、有效筹码和各层资格建立账本；弃牌 dead money 可进入声明底池，不能重复扣除/加回 | 不等筹码、pending bet、sunk cost、fold/call/raise 的金额与收益相对同一原点；任一未解决边池资格拒绝聚合为单 pot |
| 谁仍有摊牌资格 | “仅两人还需行动”不足以定义 HU；另有第三人已全下仍有主池资格时不是本目标的两方子博弈 | active/all-in/eligible 的一致性门；第三名 eligible 即拒绝，不能因其不能行动而抹掉其手牌/权益 |
| 弃牌 bunching | 关闭、缺数据、声明近似、给定因子精确计入应可见区分；最多四弃牌并有资源预算 | 0/1/4 弃牌范围，小范围 brute-force；置换弃牌席结果不变；全范围内存预检；不足即未知/预算不足，不裁范围 |
| cash 抽水 | 说明 rate、cap、币值/舍入、计入时点及 fold 规则；零抽水和有抽水分开质量口径 | 0%/rate/cap、平分/弃牌、已扣与待扣；完整收益+house account守恒；不匹配规则明确拒绝 |
| 模型范围和持久化 | 保留来源/模型/引擎固定提交、全部上下文与未知资格；旧局部模型仍按原版本解释 | UI/MCP 同服务，journal/reload/旧报告恢复；更换候选不追改旧固定解；原桌上下文参与缓存/身份哈希 |

以上是适配门，**不要求为了满足这些门先实现三人以上均衡**。若仅有独立范围近似，可做标注研究；评分必须满足对应接纳合同。质量不足、离树、零到达、未知、容量不足和不支持状态不写零 EV。完整范围保留，旧 16/128/200 组合门与新 profile 的门均不放宽；本轮也不将未认证 Pio 翻前频率自动变成范围真值。

## MTT chipEV 与 ICM 核查

chipEV 结算和 ICM 奖金效用是不同目标。常规非赏金 MTT 的 ICM 至少需要全场剩余玩家筹码向量、完整相关 payout、当前手终态（含退回、各层结算、淘汰/并列规则）、效用单位与基准。原桌六席不等于全场只剩六人。缺少外桌筹码、超出所支持全场容量或 payout/淘汰语义未知时，保持不支持，不能截取六人或补均筹码。弃牌者的私牌/bunching 与其在赛事中的筹码/ICM equity 是两件事。

[Gilbert 2009](https://arxiv.org/abs/0911.3100)证明 ICM 下两人公平赌局可以增加未参与者的期望奖金权益，因此当前仅两人在池也不能默认双方 $EV 之和固定。[Ganzfried/Sandholm 2008 的三人 jam/fold 论文](https://www.cs.cmu.edu/~sandholm/www/3-player%20jam-fold.AAMAS08.pdf)把 ICM 用作初始化再迭代；该论文支持区分 ICM 近似和赛事动态价值，不能为我们要求新增三人 solver，也不证明任意 MTT 全街策略。

本次用 Python 标准库 `Fraction` 和三玩家全排列独立重算了一个说明性例子，不调用产品/Solver 实现：

| 项目 | 玩家 A | 玩家 B | 未参战玩家 C |
| --- | --- | --- | --- |
| 初始筹码 | 50 | 30 | 20 |
| payout（名次 1/2/3） | 50 | 30 | 0 |
| 初始 ICM equity | 985/28 | 105/4 | 130/7 |
| A/B 等概率转移 10 筹码后的平均 ICM equity | 35 | 103/4 | 77/4 |

两结果为 `[60,20,20]` 和 `[40,40,20]`，C 的平均 equity 增加 `19/28`，A/B 总和减少相同值；三人总权益始终为 80。见[精确算例记录](../../.artifacts/solver-upstream-research-20261201/icm-active-pair-review-example.json)。这证明**直接把 chipEV terminal 换成 ICM 后继续套原生 HU 零和保证不成立**；它不评价任何产品代码是否正确。

后续 ICM 门应独立包括：赢家全拿退化为比例 chipEV；相同筹码置换对称；所有权益和等于奖金池；小场全排列 oracle；极短/零筹码、多人同手淘汰与并列 payout；小数/大整数精度；跨桌向量与当前手终态映射；不支持抽样误差时不把估计当精确。现金金额、筹码和 $EV 不可混加；非线性效用不能事后对平均 chipEV 套 ICM 来替代对每个终态求效用再取期望。ICM 数值库通过只证明 utility 基座，不证明引擎已对该非线性目标完成策略求解。将来若支持该目标，须在同一明确效用博弈内独立检验策略与 BR 指标。

## 后续接入任务与独立验收门

| 包 | 负责人/交付边界 | 主验收 | 对后续的约束 |
| --- | --- | --- | --- |
| U0 上游来源冻结（本轮已完成静态部分） | 本审查 Agent：本文件与隔离证据目录 | 5 仓精确提交、34 文件 Git blob 匹配与 SHA-256、许可/未知、原论文链接、独立 ICM 反例 | 不替换组件、不执行第三方训练；没有运行过的上游测试继续标未执行 |
| U1 源桌 HU 上下文 | 主 Agent：产品 `runtime/game/bot-review-input.ts` 相邻业务合同/检查；具体文件随主线任务包冻结 | 15 位置对/轮转、原桌上下文、来源隔离、完整账本、明确拒绝；不改变原解读数 | 先在现有已支持子博弈内验收，不把三人内核列依赖 |
| U2 范围因子与 bunching 资格 | Solver 源仓独立增量；产品只承接明确模型结果 | 1–4 弃牌 factor 的穷举与阻断、花色/席位置换、概率质量、容量预检；验证当前 wrapper 是否实际接通该上游能力 | 缺弃牌数据时保持标注近似；对现有已验收模型不隐式启用 |
| U3 rake/金额/不等筹码 | Solver+产品分别拥有数值与账本映射 | 固定小型 flop/turn/river 树逐 terminal 独立枚举；2 人有效筹码归约须证明资格相同及无遗漏 guaranteed pot/退回；抽水逐规则验证 | 不能把所有 dead money 无条件并成 contested pot；raked 指标与零抽水分开 |
| U4 MTT utility 与策略资格 | 主 Agent 在 Solver 源仓独立工作；本审查不改其合同 | 全场 ICM oracle/精度/终态/淘汰、chipEV 独立；未知与容量门；之后再验策略目标适配 | utility 通过不改产品标识为“已支持 ICM 求解” |
| U5 上游数值交叉对照（按需） | 隔离源码/工具链，不改产品组件 | b-inary 声明 HU 小树与独立穷举；若用 Texas，先冻结已修归一化的提交、核许可与构建来源、显式统一 EV 原点/菜单/范围/rake；OpenSpiel 仅用可完全枚举的小博弈 | 两个程序一致不代替第三方独立 terminal/oracle；不为对照启动大范围长求解 |
| U6 固定源仓集成与产品验收 | 主 Agent：源仓提交后按精确提交更新组件锁和快照 | 受影响数值门一次、`npm run components:check`、UI/MCP/恢复/旧固定解回归；提交前暂存区审阅与 `git diff --check` | 数据/报告版本冻结；强度声明另用配对牌序、多 seed、席位轮转、置信区间和独立对照 |

没有为体现动作而 fork：已有 b-inary 精确上游正好覆盖目标的 HU 核心；缺口主要是源桌上下文、范围/弃牌因子的真实性、终态 utility 和工程验收。只有确定了上游缺失且不应留在适配层的数值变更，才在 `E:\riverline-solver` 按其 AGENTS 和固定工具链实施、验证、提交，再由主 Agent 集成；本审查不做跨仓写入。OpenSpiel 和两个六人候选没有提供更短且已认证的 ICM/HU 产品路径。

## 本轮实际验证与证据位置

### GitHub/API 与一手资料检查

已通过连接 GitHub GET 核对 5 仓精确提交；完整树响应均 `truncated=false`。34 份固定文件的 UTF-8 内容重建 Git blob SHA-1，与对应固定树匹配后生成 SHA-256。SihanLv 和 MKovNEU releases 查询均为空；本次仅能确认查询到的公开树/发布页未提供蓝图，不排除作者本地或其他未提供渠道。

系统 Python 首次直连 GitHub 的只读 GET 被环境以 `WinError 10061` 拒绝，已停止此路线，未重试代理/权限。之后对**已成功的连接 GitHub GET 内容**作离线哈希校验通过。证据中的 `transport=connected_github_GET_snapshot` 标明实际方式；直连失败不能写成上游服务不可用。临时完整源码响应包在校验后删除，只保留摘要/哈希/短定位。

### 精确 ICM 说明算例

`gather_upstream_evidence.py` 中独立三人排列/Fraction 说明算例通过，记录全三人奖金守恒与未参战者 equity 增加。它只用于验证审查推论，不是产品、终端库或赛事策略的验收。

### 文档与离线收据检查

可复现小型命令（Python 标准库，无需安装）：

```powershell
python E:\poker_coach\.artifacts\solver-upstream-research-20261201\gather_upstream_evidence.py --verify-existing
git -C E:\poker_coach diff --no-index --check -- NUL docs/task-packs/solver-upstream-research-2026-12-01.md
```

`--verify-existing` 只检查已保存收据的结构/固定提交/哈希字段及重新精确计算 ICM 算例，**不会重新向 GitHub 请求文件或复测其代码**。新文档对 `NUL` 的 `--no-index --check` 无输出、退出 1 表示有新文件差异，不是空白错误；本轮还独立检查了本地链接存在和尾随空白。重新核对上游内容时，先通过连接 GitHub 读取相同精确提交的 repo/commit/tree/file（不能跟随最新 head），再交给采集脚本的 `--connector-snapshot` 输入；一般有外网的环境也可直接运行无参数 GET 模式，但本机未验证该路线可用。不要因源码校验成功而写成其测试或强度通过。

机器记录见[验收收据](../../.artifacts/solver-upstream-research-20261201/review-verification.json)；脚本及哈希证据位于 [隔离目录](../../.artifacts/solver-upstream-research-20261201/README.md)。该目录处于 Git 忽略区域，不能假定远程有这些证据；本轮没有提交、改分支、更新组件锁或移动标签。本文也未修改其他 Agent 的文件。

### 未执行与未决

未执行任何第三方仓库 build/test、bunching 全范围资源测试、商业 Pio 对照、真实对战、产品浏览器验证或完整 MTT 求解。34 文件静态哈希门只证明所读源码的身份及审查可定位性。

仍需主线解决：全部源桌 HU 位置/轮转验收；独立范围近似的可见资格；完整下注/筹码账本与不能归约的边池拒绝；弃牌因子来源及 bunching 内存/数值门；牌室 rake 规则；全场 ICM 元数据与效用/策略分层；产品 wrapper 实际启用能力；受影响集成门。非阻断的三人以上 solver 研究留后续队列，既不宣称已实现，也不作为当前目标收尾的必需项。
