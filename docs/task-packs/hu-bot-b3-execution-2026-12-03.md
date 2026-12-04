# HU Bot B3 执行与唯一验收记录

> 接续标记（2026-12-04）：本文保留原日期的任务/验收事实，后续修复和版本以[换环境接续入口](../handoff-2026-12-04.md)及[N01–N10设计](bot-vnext-equilibrium-design-2026-12-04.md)为准；本机资产未随Git分发。

2026-12-03。负责人：Bot 独立聊天；主验收：本记录及下列封存收据。共享设计见 [B3 任务](hu-bot-strength-b3-2026-12-03.md)，固定计划见 [b3-plan.json](../../contracts/bot-strength/b3-plan.json)。本轮已完成 B3A、B3B 工程门及 B3B 固定 pilot，无待执行的阻断门；没有证明整体强度提高，不自动改变产品候选或默认。

## 用户行为与交付结论

用户可以拿到两份已有翻前场景的独立强度比较，以及独立 `hu-cfr-reference/0.2` 研究候选：在 HU100BB、零抽水河牌，原策略准备弃牌时，只有完整证明任意相容对手都不能获胜、且跟注下界至少多 1 centibb，才改为 call。旧包、五文件核心和翻前随机化保留原字节/身份。0.2 尚未接入产品。

| 阶段 | 状态 | 结果与限制 |
| --- | --- | --- |
| B3A：原 0.1 两场景比较 | 完成，8,000 实际手 | 新 NoRake 对两对手的区间均跨 0；不建议据此替换旧 Limp 默认 |
| B3B：确定性保护工程 | 通过 | 独立 oracle、真实 worker、概率/范围、故障与资源门通过；合法强制反例得到修复 |
| B3B：单因素 pilot | 完成，8,000 实际手 | 0 自然触发、0 行动分歧、收益差 0；没有整体收益改善证据 |

两阶段各一次正式 run，没有追加种子/样本、没有丢弃故障牌；总计 16,000 实际手。`strengthVerified=false`。有限固定对手不是强对手认证，频率/覆盖接近不算强度提高。

## 所有权、版本与并发

- 工作树 `E:/riverline-bot-worktrees/hu-strength-b3-20261203`，分支 `codex/hu-strength-b3-20261203`，基于 `243f3cb1b99813afba507a12f4484fdae69cd190`。源仓 main 保持 `f41cb6a54dcc3483d7e5079301be18f3966dd2a8`。
- B3A 工具/注册源码：`696b0b05731e4a9a3901cbbd3b84294b6a28765b`。
- 0.2 策略、打包器、工程门源码：`23d797d572069f86fca1c05b405d884312fa591d`。发行包 manifest 固定此提交。
- B3B 工具/注册源码：`4bfd5dee045984fa0c2d59274d8abea3a3c81091`；只新增公开复盘门及实验故障计数/停止检查，未改变已运行 B3A 或 0.2 策略。
- 最终交付提交 `fecc164` 新增封存结果验证器与说明；包策略仍固定 `23d797d`。最终工作树 clean。封存总索引为 delivery-v1.json（本机资产：`../../.data/reference-candidates/hu-bot-b3-execution-20261203/delivery-v1.json`），provenance-v1.json（本机资产：`../../.data/reference-candidates/hu-bot-b3-execution-20261203/provenance-v1.json`） 已逐项核对两注册共 16 项源码提交/规则摘要。
- 固定计划 SHA256：`27a527606b6b2e0a4606974928e9ce51c19d00f4b600e01920764a6cdd7d7cf7`。两次注册均包含规则 helper 实际 SHA `f1c3edd166eb87733058aa649570dc99e48adf642686df272e7bd0e9e6bc6d84`，不借用旧产品驱动 spec 冒称本轮通过。
- Q1 的 `compute-window.json` 为 busy 时仅编码和轻量检查；其 `releasedAt=2026-12-03T06:22:58.682311+00:00` 后才执行正式对局/时延。未修改窗口或占用 Solver 工作树，无产品共享服务、无子 Agent。
- 产品只写本文件及 `.data/reference-candidates/hu-bot-b3-execution-20261203/`。未暂存/提交共享产品文件、改 runtime/UI/组件锁/合同/总状态/计划，也未改 Solver、旧 B1/B2 或其他聊天文件。

## 固定输入与发行

复用 B1 两份真实不可变包和 B2 原对手，不重新导出 CFR，不修改原频率/尺寸/后续策略。旧证据入口为 [B1/B2 验收](hu-reference-bot-2026-12-02.md)，原包只读。

| 身份 | manifest SHA256 |
| --- | --- |
| 0.1 old-limp | `355489f1bc25e5a75dfae643ea5cf3f1d18e621e557e02e5e733a75942ed9c5c` |
| 0.1 new-no-rake | `70a3cbd7880320da3a7cf2d3722efb0a45d99d0ef8669350213d4aaf03a5e711` |
| 独立 0.2 old-limp wrapper | `37e8d00f8a8ffdad359445a96852c57123bec1671b088abe055b119a29d4ecba` |

0.2 包：package-0.2-old-limp-v1（本机资产：`../../.data/reference-candidates/hu-bot-b3-execution-20261203/package-0.2-old-limp-v1/manifest.json`），bundle（本机资产：`../../.data/reference-candidates/hu-bot-b3-execution-20261203/package-0.2-old-limp-v1-bundle.json`）。其中 `base/` 是原 old-limp 包的完整逐字节副本，包含原 manifest/worker；独立核对通过。外层 provider 为 0.2，内层随机 family 固定 0.1，无全局常量替换。

对手固定为 `hu-v2.2.2-experimental` 和 `independent-structured-style/1`。注册前与旧 B2 inputHashes 逐项核对通过：style_worker SHA `a160cf74239f23c2c30d18a36c34951ef7f19cdfa2567adf823eca8269cd7367`、原 HU worker SHA `a242d4b960609ff68ef49ed7a9220f9d332cef571d7962c25d424ab688163661`；源清单/旧 pilot 和冻结核心也核对，不修改对手。

Q1 handoff（本机资产：`../../.data/reference-candidates/hu-bot-b3-oracle-20261203/oracle-handoff.json`） 的 cases SHA `15ca1e8e690671bd825bcd89fe0674d64f6b8a40b7c714b8f4a7ee7de0901c80`、receipt SHA `076fbb8c179e6436a34cb9cc1e22f57896024639f6cb08058298566fc7dbafbe` 均验证。只把每例严格 input 发给 worker；expected、完整牌堆和 proof 只用于离线验收，不传入候选。

上述数据位于 Git 忽略目录，仅本机存在；本记录和源码提交不代表远程已备份制品。

## B3A：两场景固定配对结果

预登记 B3A-registration-v1.json（本机资产：`../../.data/reference-candidates/hu-bot-b3-execution-20261203/B3A-registration-v1.json`），唯一运行 B3A-run-v1/receipt.json（本机资产：`../../.data/reference-candidates/hu-bot-b3-execution-20261203/B3A-run-v1/receipt.json`）。Cold=0.1 old-limp，Cnew=0.1 new-no-rake。5 seed：6120301/6120307/6120311/6120313/6120317，每 seed 每对手 200 配对，每臂两座位，1,000 配对/4,000 实际手/对手。运行耗时 53.88 秒。

独立统计单位为一副牌在双方物理座位轮转后的收益均值；同牌序/位置/对手公开状态随机流/100ms 预算，交替执行顺序。探索性 normal 配对 95% CI，不混并对手。

| 对手 | Cnew−Cold BB/100 | 95% 区间 | 配对数 |
| --- | ---: | --- | ---: |
| 冻结 HU | −13.0775 | [−39.7868, +13.6318] | 1,000 |
| 独立风格 | +12.0140 | [−18.6552, +42.6832] | 1,000 |

| seed | 冻结 HU ΔBB/100 | 独立风格 ΔBB/100 |
| --- | ---: | ---: |
| 6120301 | −22.8100 | +8.2525 |
| 6120307 | +12.3175 | −4.7375 |
| 6120311 | −43.2575 | −12.0200 |
| 6120313 | −21.5800 | +44.3850 |
| 6120317 | +9.9425 | +24.1900 |

每 seed 的完整区间保留在 receipt。计数按 armId＋场景＋包 SHA 分开，未按相同 provider 合并：

| 对手/臂 | 决策数 | 翻前命中 | 预期离树 | 翻后旧核心 |
| --- | ---: | ---: | ---: | ---: |
| 冻结 HU / Cold | 4,183 | 1,832 | 189 | 2,162 |
| 冻结 HU / Cnew | 4,360 | 1,950 | 91 | 2,319 |
| 独立风格 / Cold | 4,793 | 1,992 | 119 | 2,682 |
| 独立风格 / Cnew | 4,747 | 2,138 | 0 | 2,609 |

非法动作、崩溃、迟到保底或 coreFallback=0；离树/翻后明确计入收益。资源复用未变 B1 worker 证据，不新增或冒称本轮 A 独立 P99 测量。

## B3B：局部证明、隔离和资源

B3B-engineering-v1/receipt.json（本机资产：`../../.data/reference-candidates/hu-bot-b3-execution-20261203/B3B-engineering-v1/receipt.json`） 为 passed。

- 17 个 Q1 案例×两按钮=34 对照：合格正例完整枚举 990 对手组合；负例允许发现一个可输反例后提前否定。10 次实际 base-fold 改 call，其余 base 已 call/raise 或负/边界例保持原行为。9 个 oracle “允许改 call”不等于 9 个必改实例。
- 已知公共皇家同花顺反例由 fold 改 call，最坏权益 1/2、保证下界 +100 centibb；只证明 call 对 fold，未比较 raise。
- 真实 0.1/0.2 worker 非保护行动逐项一致 6,370 次：根全部 1,326 组合×双按钮，其余每公开前缀全部 169 类代表组合×双按钮。未触发保护时原 fallback 一致；五文件核心指纹不变。原 B1 全组合/混频门未变，直接引用。
- 重复决定与重启通过；额外 verification-v1.json（本机资产：`../../.data/reference-candidates/hu-bot-b3-execution-20261203/verification-v1.json`） 核对非保护翻前的重试/重启、内嵌 base 字节和 raw worker 对 expected 注入的拒绝。
- 迟到、崩溃、错误 provider、非法动作、过期 sequence、989 项伪完整证明、底层数据损坏均拒绝，污染进程销毁。expected/对手私牌/未来牌和六人请求拒绝；50/30/20BB 行动与 base 一致，保护不用。
- 在线只读预编译本地包；无 CFR/HTTP/DB/LLM/外部 Solver。严格 Bot/2 不接收对手私牌、答案或未来牌。费用由包规则限定零抽水，Bot/2 无费用字段，接入方不能放到费用未知牌局。

固定环境：Windows 11、Python 3.14.3、既有 SDK0.4.0、PokerKit0.7.8，无安装。300 个不同自身组合的公共皇家同花顺河牌，逐请求完整 990 项证明，统计为父进程 JSONL 往返 wall clock，预算 100ms：

| P50 | P95 | P99 | 最大 | 冷启动（重启） |
| ---: | ---: | ---: | ---: | ---: |
| 3.400ms | 3.617ms | 3.880ms | 4.462ms | 200.540ms |

额外三次非保护重启为 203.817/203.806/203.632ms。压力前后 worker RSS 为 33,333,248 / 33,353,728 bytes；LRU 达 128 项，保守计量 205,440 bytes，上限 128 项/262,144 bytes。缓存仅保存牌面/假设自身牌的终态证明，价格每次重算；没有提高预算、裁剪对手域或隐式 fallback。

公开复盘门 B3B-review-v3/receipt.json（本机资产：`../../.data/reference-candidates/hu-bot-b3-execution-20261203/B3B-review-v3/receipt.json`） 为 passed：真实 query worker 的完整 8 决定公共前缀中无真实私牌；线上/离线单点都改 call，响应 SB 有 399 个正权重 call 因子。强制对手皇家牌面大注在当前 Bot 下本来零到达，双方策略完整范围仍正确为 zero-reach；未把修复当作路径可达证明。明确报告证明故障时，范围 unavailable。source-prefix 仍仅为原蓝图，不伪装为实际 Bot 全街策略。

保留早期未通过证据：review-gate-attempts.json（本机资产：`../../.data/reference-candidates/hu-bot-b3-execution-20261203/review-gate-attempts.json`） 和 `B3B-review-v2/diagnostic.json`。最初 v1 命令断言失败且尚未创建输出目录，v2 增加诊断落盘；测试错误要求修复后完整范围必须 candidate。核查发现对手此前下注的策略概率为零，故只修正测试为“响应方因子变化、全局仍零到达”，未改策略或提高预算。只重跑该受影响复盘门到 v3。

## B3B：固定配对收益与自然触发

预登记 B3B-registration-v1.json（本机资产：`../../.data/reference-candidates/hu-bot-b3-execution-20261203/B3B-registration-v1.json`），唯一正式运行 B3B-run-v1/receipt.json（本机资产：`../../.data/reference-candidates/hu-bot-b3-execution-20261203/B3B-run-v1/receipt.json`）。C0=原 0.1 old-limp，C1=只加保护的 0.2 old-limp；没有合入 A 的场景变化。新 seed 6120323/6120329/6120331/6120337/6120341，数量/配对/预算与 A 相同。耗时 53.55 秒。

| 对手 | ΔBB/100 | 样本 normal 95% 区间 | 自然触发 | 首次行动分歧 | 河牌可输反例 |
| --- | ---: | --- | ---: | ---: | ---: |
| 冻结 HU | 0 | [0, 0] | 0 | 0 | 25 |
| 独立风格 | 0 | [0, 0] | 0 | 0 | 36 |

每对手 1,000 配对、4,000 手；每个 seed 的 200 配对 Δ 均为 0。样本中没有行动变化，所以经验方差为零；[0,0] 不排除未见稀有状态的真实差异，不构成总体等效或整体强度证明。

| 对手/C1 | 决策 | 翻前命中 | 预期离树 | 翻后旧核心 | base 非fold | 非目标 fold | 可输反例 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 冻结 HU | 4,208 | 1,825 | 158 | 2,225 | 3,364 | 819 | 25 |
| 独立风格 | 4,651 | 1,990 | 86 | 2,575 | 4,158 | 457 | 36 |

C0 对应决策/覆盖完全一致。所有收益/动作都按公共随机输入定位首次分歧，只有完整证明的 fold→call 被许可；本轮没有分歧，未用强制 oracle 状态补样本。证明超时/异常、非法/迟到/进程故障为 0。未来街依然由旧核心处理，这次修复不能冒充解决全部旧翻后覆盖。

## 实际执行命令与原始证据

命令工作目录为独立 Bot 工作树，解释器 `E:/riverline-bot/.venv/Scripts/python.exe`；路径参数均为本机绝对路径。下例以 PowerShell 变量缩短重复路径，不改变原始完整注册。注册/输出文件采用 exclusive create，已封存运行不要覆盖或重跑。

```powershell
$py = 'E:/riverline-bot/.venv/Scripts/python.exe'
$runRoot = 'E:/poker_coach/.data/reference-candidates/hu-bot-b3-execution-20261203'
$oracle = 'E:/poker_coach/.data/reference-candidates/hu-bot-b3-oracle-20261203/oracle-handoff.json'
$window = 'E:/poker_coach/.data/reference-candidates/hu-bot-b3-oracle-20261203/compute-window.json'
& $py -B -m pytest tests/test_hu_cfr_guard.py tests/test_hu_strength_b3_experiment.py tests/test_hu_cfr_reference.py tests/test_hu_reference_pilot.py -q
# 40 passed in 4.09s（冻结后受影响测试）
& $py -B -m lab.hu_strength_b3.experiment run --spec "$runRoot/B3A-registration-v1.json" --output "$runRoot/B3A-run-v1"
# complete；8000手；53.88秒；仅执行一次
& $py -B -m lab.hu_strength_b3.accept_guard --bundle "$runRoot/package-0.2-old-limp-v1-bundle.json" --oracle $oracle --window $window --product E:/poker_coach --output "$runRoot/B3B-engineering-v1"
# passed；真实worker/故障/资源门
& $py -B -m lab.hu_strength_b3.review_gate --bundle "$runRoot/package-0.2-old-limp-v1-bundle.json" --oracle $oracle --window $window --product E:/poker_coach --output "$runRoot/B3B-review-v3"
# passed；只重跑此前失败的复盘断言
& $py -B -m lab.hu_strength_b3.experiment run --spec "$runRoot/B3B-registration-v1.json" --output "$runRoot/B3B-run-v1"
# complete；8000手；53.55秒；仅执行一次
& $py -B -m lab.hu_strength_b3.verify_results --root $runRoot --product E:/poker_coach --window $window
# passed；原始配对重新计算统计/种子/双座位，验证16000手，无新增对局
git diff --check
# 通过；提交前分别审阅源仓暂存区
```

两次注册保留完整源/包/规则/对手 SHA、seed、顺序与预算。每阶段 `opponent-1-pairs.json` / `opponent-2-pairs.json` 保存所有配对收益和两座位值；receipt 保存 per-seed、臂覆盖及 B 的全部首次分歧（空）。大日志仅在隔离数据目录，不提交 Git。轻量 `B3B-light-v1` 仅记 passed-light-only，未借它宣称工程或强度通过。

## 允许集成文件与后续边界

源仓新增 `hu_cfr_guard/*.py`、`lab/hu_strength_b3/{build_guard,guard_worker,accept_guard,review_gate,verify_results,experiment}.py`、对应测试和说明。生产接入只消费封版 0.2 包及新 provider 的严格父层合同；`lab` 对局/验证工具不是实时依赖。不得复制新策略进旧五文件核心、改旧 provider 身份、跨两场景套尺寸或把源参考当 Bot 全策略。

本轮没有执行阻碍或剩余必过门。下一步由产品主负责人决定是否单独注册 0.2 研究候选并验收产品规则限制/复盘元数据/故障隔离；这是新的接入增量，不自动更新组件锁/默认。当前建议保留 old-limp 默认和原 0.1 稳定候选。更强独立对手、实际可达翻后损失分层、公开前缀对手范围和一般离线 teacher 策略列后续，需新的预登记确认集；不延长本轮到显著。
