# HU Bot B3 Q1：终局独立 oracle 验收

> 接续标记（2026-12-04）：本文保留原日期的任务/验收事实，后续修复和版本以[换环境接续入口](../handoff-2026-12-04.md)及[N01–N10设计](bot-vnext-equilibrium-design-2026-12-04.md)为准；本机资产未随Git分发。

2026-12-03。范围按共享 [B3任务卡](hu-bot-strength-b3-2026-12-03.md) 的Q1冻结；计划 `contracts/bot-strength/b3-plan.json` SHA256 `27a527606b6b2e0a4606974928e9ce51c19d00f4b600e01920764a6cdd7d7cf7`。本线独占此记录、隔离制品和源仓 `benchmarks/solver/hu_bot_b3/`。没有修改引擎、策略、产品业务/合同/锁/总状态或原始数据。

## 已完成行为

17个合成合法观察已冻结，交接状态 complete。15个河牌待跟例各完整枚举990个相容对手组合：9个在旧动作为 fold 时允许改 call，6个可输反例；另有无待跟、转牌2个不可用边界。包含公共皇家同花顺/最高四条和最高踢脚、自持坚果，以及公共顺子可被击败、四同花、对子牌面同花输葫芦等反例；正负各一例完整52张花色置换和一个 Hero BB 例。

独立 Python 七取五评估器逐组合计算胜平负，并与 PokerKit0.7.8交叉比较。最坏权益0/0.5/1与整数 `floor(minEquity*(P+C))-C` 决定下界；P为含对方下注的跟注前底池。正例下界100或1200centibb，负例−1000；未到河牌/无call保持 null 与不许可。转牌的1035组合只比较当前六张牌型，未计算或声明未来权益。

## 实际检查与证据

- Python3.14.3、PokerKit0.7.8、Node v24.15.0，复用现有环境；不安装、不编译 Rust、不跑大树。
- 实际命令：`& E:/poker_coach/.venv-rules/Scripts/python.exe benchmarks/solver/hu_bot_b3/terminal_oracle.py --product E:/poker_coach --output E:/poker_coach/.data/reference-candidates/hu-bot-b3-oracle-20261203/frozen-v2`，源工作树执行，exit0，约6秒。
- 16,875个完整对手组合与独立PokerKit牌型结果全部一致；11个固定牌型/顺子/踢脚边界通过。
- 17个真实规则状态重放、30个最坏对手见证的 call/fold 终局结算通过；结算收益差不低于下界。
- 17个严格产品 Bot/2 schema 输入通过；起始筹码/公共账本一致。完整原始皇家同花顺复现公开字段逐项一致，仅请求身份及seed不同。
- 独立重算交接、3个数据文件和6个依赖的 SHA 全部一致。正负花色置换完整牌堆与 expected 不变。
- 首次 frozen-v1：PokerKit CardsLike 不接受字符串列表，失败、未发布交接。修正为连接字符串后 frozen-v2 全门通过；失败目录保留，不覆盖证据。

唯一机器验收 receipt.json（本机资产：`../../.data/reference-candidates/hu-bot-b3-oracle-20261203/frozen-v2/receipt.json`）；交接 oracle-handoff.json（本机资产：`../../.data/reference-candidates/hu-bot-b3-oracle-20261203/oracle-handoff.json`）。主用例 cases.json（本机资产：`../../.data/reference-candidates/hu-bot-b3-oracle-20261203/frozen-v2/cases.json`） SHA256 `15ca1e8e690671bd825bcd89fe0674d64f6b8a40b7c714b8f4a7ee7de0901c80`；receipt SHA256 `076fbb8c179e6436a34cb9cc1e22f57896024639f6cb08058298566fc7dbafbe`。离线 proofs 与逐组合 CSV 也由 receipt 绑定。

## 消费边界与剩余工作

只传 `cases[*].input` 给 Bot；expected、proofRef、完整牌堆、对手牌及枚举证据均不能进入 Bot 请求。`overrideBaseFold` 是条件许可，不是所有正例旧Bot实际弃牌的断言。本线未调用 Bot，不改变原本 call/check/raise，不证明 call 优于 raise。

全部为合成合法回归状态，策略可达性和自然覆盖率未知，不能计入对局样本或宣称BB/100改善。没有重新认证CFR、重算98个转牌子游戏或执行S2。Bot保护实现、基线动作、时延/隐私/恢复、自然pilot与产品接纳仍由主线和Bot线独立验收。

源仓分支 `codex/hu-bot-b3-oracle-20261203`，基于 `5c674866f746005ee3000e0eaf5ab5f0989e17f3`，最终提交 `3309e9777829eec1c10a79e0c1e1e78209215cf8`（仅本线3个源文件）。暂存审阅、`git diff --cached --check`、记录链接检查通过，提交后源工作树干净。版本清单与原子资源释放见本线隔离目录 `release.json` / `compute-window.json`；产品未集成本线脚本，无需更新组件锁。
