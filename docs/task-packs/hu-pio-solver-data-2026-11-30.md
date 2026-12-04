# HU100BB Pio 研究数据：Solver/产品候选输入任务包

> 接续标记（2026-12-04）：本文保留原日期的任务/验收事实，后续修复和版本以[换环境接续入口](../handoff-2026-12-04.md)及[N01–N10设计](bot-vnext-equilibrium-design-2026-12-04.md)为准；本机资产未随Git分发。

批次日期：2026-11-30；收尾验收：2026-12-01。状态：**隔离规范化与适配拒绝闭环已完成；正式接纳/评分/求解未完成且有明确数据门。** 本文件是此工作线唯一任务与验收记录，不表示Bot强度提升。产品行为和正式策略库没有变化。

## 任务卡与所有权

| 字段 | 本增量 |
| --- | --- |
| 用户结果 | 本机研究人员可按五份原件身份读取候选频率、公开路径、精确金额和完整条件范围；未知语义/EV/质量可机器判别，不能误导入正式评分链 |
| 基线 | 产品`ed6f233ea9294ba4513dfe10933058a919566f8b`；组件锁Bot`452d624b56d149c0e402e38c5f10a42f678c849b`、Solver`20d3acc9a07c286993554c5cfdf56e6d4d9aa9ee` |
| 负责人 | 本聊天独占本文件与`.data/reference-candidates/pio-pack3-20261130/solver-preparation-v1/`；没有另派子Agent |
| 共享只读 | 原始CFR、manifest、既有导出和Bot审计、产品/源仓源码、固定策略/报告/原生解；同伴独占Bot任务包和`bot-development-plan-v1/` |
| 范围 | 源身份、五树分离、单位/牌类/组合/路径/范围映射、候选资格、机器缺口与现有合同拒绝验证 |
| 主验收 | 从原件/导出重建五份独立候选；字节/计数/账本/条件化对齐，产品导入和引擎输入明确拒绝；所有EV未知，正式库未写 |
| 停止条件 | 本地规范化/验收通过即冻结；可读Pio或供应方导出、收敛/EV/权利材料另按后续门重开，不启动大求解替代语义确认 |

本机Solver源仓只读HEAD为`285eebfd99a3ff4dc1e05a912d5192122684a298`，不等于产品固定提交。已按其AGENTS读取STATUS/DEVELOPMENT/VALIDATION/THIRD_PARTY；本轮不跨仓修改或更新锁。产品合同以当前固定快照实测为准。

## 原件资格与独立树

来源标签为PioSolver；无抽水由用户说明，元数据未核实；创作者、原解版本、用途依据和分发资格尚待材料。仅本地隔离保留。`.cfr`是来源存档，不是Riverline原生协议可直接读取的解；文件身份和结构通过不等于扑克语义正确。

| 文件 | SHA-256 | 决定/翻牌范围草稿 | 根菜单；BB对open的3bet |
| --- | --- | ---: | --- |
| `100bb_25x_Limp.cfr` | `2ee5511cefb6fd95023a569aaec25b8abc54095c3ecbf96238665dd6619f1e57` | 12 / 8 | 2.5BB、limp、fold；到7.5BB |
| `100bb_25x_ONLY_HU.cfr` | `f94f39f94bdc490f3b0890ca9cc6709fc011e3ee6933a81d8ff8694efc74879a` | 7 / 4 | 2.5BB、fold；到7.5BB |
| `100bb_2x_ONLY_HU.cfr` | `b1242e6358cbb88496209e97115ed8d9488a6bd6865b7e2a9d9ae7d755f5e4cf` | 7 / 4 | 2BB、fold；到7BB |
| `100bb_3x_ONLY_HU.cfr` | `75f55e0899b53c7ca156479b8dcd282ddacf9203a7996037596ec607dab66c8e` | 7 / 4 | 3BB、fold；到9BB |
| `HU_25x_100_SingleOpen.cfr` | `a6547423ddeec336b2d973956b1b0d6a3108fb742dda1cbcf5683eb827dea2b7` | 5 / 3 | 2.5BB、fold；到10.5BB |

上述为候选树结构推断，尚待可读原树对照。两份2.5x单开池表的7.5BB和10.5BB 3bet及后续菜单分别保存，不合并、择优或平均。第三棵含limp树也独立保存。原始根/终态、split拓扑与偏移保留，不解读跳过的翻后payload或未知footer浮点。

## 中间制品和字段映射

本地目录：solver-preparation-v1（本机资产：`../../.data/reference-candidates/pio-pack3-20261130/solver-preparation-v1/README.md`）。Git忽略区数据不会随远程文档恢复；原件备份仍需独立管理，本轮未移动或另行外传。

独立schema为`riverline-unadmitted-frequency-candidate/1`，固定`admittedToProduct:false`与`solverNativeReadable:false`。五份JSON合计38决定、103行动，保留17,407牌类/行动及136,578组合/行动的等价索引视图；23份完整翻牌条件范围草稿内嵌在各树，均不可执行。没有伪造为`riverline-strategy/1–3`或任何原生schema。

| 来源字段/状态 | 研究字段与含义 | 正式合同边界 |
| --- | --- | --- |
| 原件名、哈希、导出哈希、原始块 | `source`、`byteEvidence`、`topology`固定来源与节点；同名不同哈希是不同候选 | 不能仅用深度/开池尺寸选源 |
| 源BB10/SB5/栈1000候选 | `units`声明乘10到产品centibb；187源筹码=1870centibb=18.7BB | 不能四舍五入或将raise-to当本次增投 |
| 公开路径/父子投入 | `publicPathCentibb`与`publicLedgerEvents`；call事件存增投、策略call不带金额 | PokerKit重放检查的是规则合法及内部账本，不替代原树语义确认 |
| 169类、当前全局顺序 | `classOrderCandidate`、`comboClassIndexCandidate`、1326标准组合；对子6/同花4/非同花12 | 旧版本顺序及花色对称未核验；组合展开不是独立证据 |
| 前(k−1)行动uint16 | 原整数、原始策略块哈希、除65535候选频率、末行动补余分开保存 | 编码与补余待UPI；禁止改频率、平滑或清除AA警报 |
| 两个全1根数组 | 保存原始数组和BB/BTN两个根因子；全1不依赖组合向量次序 | 非全1根会拒绝，不能推广猜测旧排序 |
| 祖先行动概率 | `rangeView.factorWeights`保留双方各自到达因子；用兼容对手质量计算当前总体行动频率 | 不回退非首入均匀平均，不把对手边际再次乘入因子；零联合到达拒绝 |
| 无行动EV/原点未知 | `actionEvBb:null`、`evStatus`和`source.evMetric`未知；footer仅未解释字节证据 | 不补0，连fold也不借产品沉没原点约定反推为已知值 |
| 未有质量/收敛证明 | `quality:unknown`和显式研究候选状态；到达估计只供诊断 | 规范化成功不生成`qualified`；罕见分支不因结构通过而可评分 |
| split且仍有筹码 | 完整范围、公开路径和筹码账本；`board:null/tree:null/executable:false` | 无真实公牌、树、语义质量和原生预检，不构造可发布Solver spec |

机器映射/缺口：gaps.json（本机资产：`../../.data/reference-candidates/pio-pack3-20261130/solver-preparation-v1/gaps.json`）。未知、离树、缺行、零到达、质量不足分别保留，均不返回0频率或0损失。条件范围是给定模型假设，不能称为真实对手范围或整手GTO。

## 现有协议：可用与拒绝

已检查产品[策略包](../../src/modules/play/strategy.ts)、[条件范围](../../src/modules/play/preflop-ranges.ts)、[策略服务](../../runtime/analysis/strategy-service.ts)、[翻牌交接](../../runtime/game/flop-review-input.ts)与引擎合同。

1. **当前可用**：离线候选频率/菜单覆盖、条件范围与阻断敏感性、金额与牌类适配研究。结果始终带未认证标签，不能作为标准答案或用户评分来源。
2. **当前拒绝**：候选JSON直接导入策略服务或原生输入；正式报告/标准题评分、正式条件范围handoff、自动替换Bot、将频率表加载为Riverline原生CFR。现有产品schema与六类引擎schema已实际拒绝本制品；没有创建数据库。
3. **频率与EV是独立门**：现有v1/v2可省行动EV；已接纳且语义/质量合格的纯频率包能输出`facts`及参考频率，不能算EV损失。本批仍未通过这些前置门。`accept()`的文本依据检查不等于独立审计，不能伪填元数据或靠20字符接纳文本升级资格。
4. **v3不可伪装**：其Leafnet近似模型、gap/漂移/残差及逐节点门有具体含义，不是任意商业数据容器。本批没有这些模型证据，不编造或复制旧包字段。
5. **范围数学不要求行动EV，但仍要求使用资格**：未来可以在明确假设的独立研究模型中研究给定候选范围；正式handoff仍须接纳、精确深度/前缀、同一固定来源和完整范围。不得从“没有EV”推导“补0后可用”，也不得从“范围算得出”推导“已认证”。

五个合成`As Kd Qc`公牌样本仅检查冲突排除与数量门：四树为1176×1176，SingleOpen为1176×1172；旧profile5的16组合门全部拒绝，profile7只在数量边界可容纳。**未运行**原生2GiB/600秒内存/时间预检、质量门或求解。未来须固定真实公牌、精确pot/剩余筹码、当前街显式树和未来街固定下注/过牌模型；不得剪范围凑旧16组合门，也不据此宣称通用全街/多人GTO。后续街应沿同一固定解读取，局部EV差不相加。

## 接入任务包与后续门

| 包/负责人 | 前置依赖 | 可审查交付与验收 | 当前状态 |
| --- | --- | --- | --- |
| S01 数据供应方/授权Pio操作人 | 具备合法读取本格式的引擎或供应方原始文本导出 | 记录原件/引擎哈希与版本、保存版本/metadata/健康、原始设置与用途依据；保留五树身份 | 外部能力/材料阻断 |
| S02 研究适配负责人 | S01 | 逐38节点/103子动作对照路径与顺序；全部169类的策略；确认分母/末行动/旧牌类与组合顺序、盲注/ante/rake/栈及金额；四个AA警报解释；新候选版本留旧版 | 待执行；禁止Free换封装重试 |
| S03 数据质量负责人 | S01–02与事先声明质量门 | 收敛指标定义/单位/阈值、求解设置与后续模型、逐节点低到达和质量状态；必要独立交叉核验，不将耗时预算结束视为合格 | 待材料，未认证 |
| S04 产品来源接纳负责人 | S01–03；EV评分另须EV材料 | 依契合的既有频率包或另行评审合同建新版本，UI/MCP同一服务导入与明确接纳；默认选择/固定哈希/历史报告隔离门；EV缺失只能facts | 未实施，不写正式库 |
| S05 产品范围/研究负责人 | S02–03；正式链还需S04 | 完整双方因子、真实board与公开path/筹码账本；固定profile/tree/未来模型与摘要，预先资源/质量门；保持1176/1128及旧profile原义 | 本轮仅23份不可执行草稿 |
| S06 Solver源仓负责人 | S05；仅有确切引擎缺口才变更 | 按源仓固定Rust1.85.1/上游/单线程与oracle/资源门验证、精确提交，再更新产品锁/快照与组件检查、产品恢复/旅程 | 本轮无算法/原生变更、无求解 |

EV材料必须明确玩家/符号、金额单位、原点与沉没投入，覆盖同节点全部行动并独立核对终态、call、fold账本；若合法转换到产品当前节点/沉没原点BB，要保存变换依据与源值。缺少时保持未知，不阻止独立完成S01–03的频率资格工作，但阻止EV评分。

沿用既有审计的四个AA弃牌警报：2x根0.3983%、2→7节点0.6424%、2→7→19→38节点1.2787%、2.5x_ONLY的2.5→7.5→18.7→39节点0.3784%。它们是解码/到达/质量复核线索，不自行判原解错误；65535/65536差异不足以解释最大警报。Free3.12.2.1不能load_tree/show_metadata/show_save_version/check_tree_health的已有探针证据复用，本轮没有购买/安装/改封装重试。

## 本轮唯一验收记录

环境：Windows PowerShell；Python3.14.3执行标准库处理，既有`.venv-rules`提供PokerKit0.7.8；Node v24.15.0，现有tsx依赖。工作目录`E:\poker_coach`，无服务/端口、无原生求解或组件更新。源码基线见任务卡，测试源文件哈希在收据中固定。

| 命令（根目录执行） | 实际结果 |
| --- | --- |
| `python -X utf8 .data/reference-candidates/pio-pack3-20261130/solver-preparation-v1/prepare_candidates.py` | 五原件SHA一致；原始uint16块与导出逐字节一致；38节点/103行动/17,407类行动/136,578组合行动；6/4/12映射、账本与概率和通过；114次独立阻断枚举通过 |
| 同脚本 `--verify` | 六个规范化产物在内存重新生成后逐字节一致；脚本/reader/原件/导出/产物哈希核对通过 |
| `python -X utf8 .data/reference-candidates/pio-pack3-20261130/solver-preparation-v1/verify_research.py` | PokerKit0.7.8重放38个前缀、103动作合法；既有审计条件频率103项、公共到达38项对齐（容差1e−10）；未重跑Bot穷举或对局 |
| `node --import tsx .data/reference-candidates/pio-pack3-20261130/solver-preparation-v1/verify_contracts.mjs` | 五候选产品schema及import在数据库访问前拒绝；引擎schema1/2、3/4共用schema、5、6、7共30次拒绝；质量门5次；阻断计算114项对齐；23草稿保持不可执行；五树各验证无效board/缺节点/缺行/零到达/离树拒绝；五合成公牌仅数量检查 |
| `python -X utf8 .data/reference-candidates/pio-pack3-20261130/solver-preparation-v1/seal_bundle.py --verify` | 本地交付字节清单核对；不表示来源认证 |
| 文档本地链接/命令存在性、`git diff --check` | 10个本地链接、8处脚本命令文件引用、JSON解析及文档尾空格检查通过；产品源码与锁未修改；无提交/推送 |
| `npm run components:check` | 当前产品快照98个固定组件文件摘要通过；未改锁或追踪源仓HEAD |

原始本轮检查收据分别为规范化（本机资产：`../../.data/reference-candidates/pio-pack3-20261130/solver-preparation-v1/normalization-receipt.json`）、规则与条件化（本机资产：`../../.data/reference-candidates/pio-pack3-20261130/solver-preparation-v1/research-verification.json`）、合同拒绝（本机资产：`../../.data/reference-candidates/pio-pack3-20261130/solver-preparation-v1/contract-verification.json`）。合同脚本首次在生成收据时遇到Windows文件URL路径错误，改为URL对象后仅重跑该门通过；没有产品代码变化。

未执行：可读Pio语义交叉核验、来源质量/收敛认证、EV导出/原点核验、正式包导入/接纳、原生资源预检/求解、产品浏览器旅程及Bot强度对局。本轮没有这些动作，不记录为通过。原件/旧导出/旧审计/正式数据库/固定解均未改；全工作区不切分支、不暂存或提交同伴文件。本文件工作区未提交，隔离脚本与约6.6MB候选JSON只保存在Git忽略区；数据处理完成不等于求解或接纳完成。
