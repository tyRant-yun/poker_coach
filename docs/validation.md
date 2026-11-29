# 验证与证据

最后功能实测日期：2026-11-29。恢复后的本机基线与 HU 四档深度工程验收见[H01–H03 收据](task-packs/hu-h01-h03-acceptance-2026-11-27.md)。下表保留原有交付批次的历史数字，不与本轮新增测试混计。

H04阶段的历史回归：105状态、49规则/报告/Bot、9真实MCP（包含4份实际Solver包）、7浏览器旅程通过；构建/类型与66个固定组件文件一致。四深度数据与独立核验见[H04收据](task-packs/hu-h04-initial-2026-11-27.md)。这些工程/模型内门不证明完整全街或Bot强度。

| 范围           | 实际结果                                                                          | 来源                                                                                      |
| -------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 产品AF基线     | 105状态、20规则/报告/Bot、17 TS/CLI Solver、14 Rust、6真实MCP（86工具）、61浏览器 | `7e0f9af`；[AF交付](archive/2026-11-27/riverline-auto-feedback-delivery-2026-11-27.md)    |
| 三仓库接入     | 产品构建/类型、20规则/报告/Bot；新仓安装/旧ZIP/损坏拒绝                           | `f416438`；[拆仓记录](archive/2026-11-27/riverline-repository-organization-2026-11-27.md) |
| Bot独立基线    | 381 passed、2 skipped，固定核心验证                                               | `276cfe9`；Bot仓库历史验收                                                                |
| Solver独立基线 | 构建、14 Rust、12 schema，10河牌/6转牌/4翻牌数值门                                | `6569a01`；Solver仓库历史验收                                                             |

两项Bot跳过分别缺可选v1.2.3对照/v1.0工件，不宣称通过。工程测试不证明整体强度；小范围数值门不证明宽范围、多人或通用全局均衡。

H05 本轮：105 状态、77 规则/报告/Bot/原生应用、10 实际 MCP、8 桌面/移动端旅程通过；17 Rust/15 引擎 schema、71 组件门通过。四深度完整范围、100BB四类底池、同解/来源历史与兼容性已按初版模型验收，见 [H05 收据](task-packs/hu-h05-initial-2026-11-27.md)。

## 常用检查

2026-11-28 复盘研究往返的实现、桌面/窄屏、定向旧流程、MCP恢复、封存同步和跳过项统一记录在[本轮验收](task-packs/review-research-navigation-acceptance-2026-11-28.md)。该记录区分各次改动和复用证据，此处不重复合并测试数字。

六人Bot 0.2的源仓冻结、固定包、真实规则/MCP/桌面窄屏与HU兼容检查集中在[产品接入验收](task-packs/sixmax-bot-integration-2026-11-28.md)，不与此前强度或Solver批次混计。

Bot实际动作条件范围、河牌多尺度EV图与来源/研究隔离见[2026-11-29唯一验收](task-packs/bot-review-actions-2026-11-29.md)；标准参考旧解保留，其他街与多人限制按该记录说明。

产品：`npm run typecheck`、`npm run build`、`npm test`、`npm run test:game`、`npm run test:solver`、`npm run test:mcp`。浏览器：`npm run e2e:first-round`；整版设置 `RIVERLINE_ALL_JOURNEYS=1` 后执行同一命令。隔离测试目录与默认用户数据分开。

组件：`npm run components:check`；独立数值门见[基准入口](../benchmarks/solver/README.md)。证据JSON仍在 `solver/validation/`，例如[翻牌](solver/validation/af-flop-evidence-2026-11-27.json)、[容量](solver/validation/af-flop-capacity-2026-11-27.json)、[缓存](solver/validation/af-cache-evidence-2026-11-27.json)。

文档整理检查记录在[归档索引](archive/README.md)：链接、清单/原始来源、npm命令存在、组件一致性和Git差异。纯文档未重复运行应用、平台或模型测试。
