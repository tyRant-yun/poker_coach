# 当前架构与组件边界

## 唯一业务权威

```mermaid
flowchart LR
  UI[练习 / 复盘 / 研究界面] --> Product[Node业务服务与权限]
  MCP[MCP客户端] --> Product
  Product --> Rules[PokerKit规则helper]
  Product --> Store[手牌 / journal / 固定制品]
  Product --> Bot[Bot有界JSONL适配器]
  Product --> Solver[固定Rust Solver进程]
```

产品拥有手牌事实、座位/金额映射、规则提交、工作区、作业发布、保存恢复和答案暴露。Bot只返回行动提议；Solver只处理给定规格的计算/查询。UI和MCP调用同一业务命令。

| 项目/目录                                       | 权威职责                                            |
| ----------------------------------------------- | --------------------------------------------------- |
| 产品 `src/modules/play`、`runtime/game`         | 练习/复盘、规则适配、Bot监督、原决定前缀和自动报告  |
| 产品 `src/modules/analysis`、`runtime/analysis` | 研究UI、规格/质量/作业/制品发布、来源与范围业务管理 |
| 产品 `runtime/engines`                          | 进程监管、身份/哈希验证与有界读取适配               |
| Bot `submission/hu_bot`、`adapters/riverline`   | 独立策略核心及产品/平台边界                         |
| Solver `engines/postflop`、引擎schema与基准     | 引擎薄适配、原生协议/计算/查询和独立数值门          |

## 固定组件快照

下一版架构提案见[全Bot/SNG设计](task-packs/bot-vnext-equilibrium-design-2026-12-04.md)：新provider拟增加可控计算与受约束续街、同策略概率证据及无旧启发式回退。它尚未实现，不改变本页当前业务所有权或旧provider合同；新协议/原生profile须在源仓验收后固定集成。

[组件锁](../components.lock.json)列出仓库、精确提交及逐文件映射/摘要。产品包含兼容快照，不自动追踪组件main；`npm run components:check`检测漂移。可加 `--bot=../riverline-bot --solver=../riverline-solver`核对本机源提交及内容。相关变更先在源仓开发，再集成产品。

业务服务没有拆成多个网络服务，也没有搬入第二套规则/数据库权威。`business.schema.json`属于产品；引擎输入/worker/节点schema属于Solver，详见[合同入口](../contracts/solver/README.md)。

## 必须保持的语义

取消操作绑定不可变 job ID：允许不晚于当前工作区的版本，避免后台进度更新使传输中的取消请求反复冲突。未来版本、其他写操作的精确 revision、工作区/权限和请求幂等校验仍保留；终态取消返回 `TOO_LATE`，不改写结果。

- Bot只接收自己私牌与当时公开前缀；未来公牌、其他玩家底牌和隐藏诊断不得进入决策。
- 金额使用声明单位的整数，区分raise-to总额、本次增投与沉没成本；HU BTN/SB与六人背景桌型不混用。
- 事实、手工假设、Bot估计、外部策略和真实解分别有来源。输入与结果固定版本，输入修改不改写旧解。
- 真实EV按当前节点原点解释；范围不匹配、原动作离树、路径不可达或质量不足不能补值。独立局部模型不构成整手损失。
- 计算/读取共享有界资源；取消、超预算、中断与完成分别记录。原生大树不进入快照或Agent上下文。
- 旧报告及引擎schema1–5保持原义；完整范围采用独立schema6，固定输入、原生memo和查询型号必须一致。

旧Python/Next项目按[采用分析](poker-agent-adoption.md)逐模块接入；未来解释器消费只读证据，比赛日志先转换/验证后导入。

## HU 条件范围闭环

已接纳且精确深度匹配的策略包 → 公开翻前路径条件化 → 规则重放的翻牌账本 → 完整范围预检与固定spec → 原生宽范围作业 → 同解公开行动/发牌路径 → 原Hero决定。范围只排除翻牌公牌；后续街不另造局部范围或独立求解。报告固定来源，显式升级创建新报告，历史按版本读取。

大原生制品以流式校验和文件页索引保存，64KiB分页；原生读器直接校验固定文件。首节点与Hero先显示，完整矩阵后台分页；过期路径停止继续取页。大型完整JSON备份有明确容量边界，不能将备份拒绝误报为制品不可读。
