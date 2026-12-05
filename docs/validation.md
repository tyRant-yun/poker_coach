# 验证与证据

## 当前检查入口（2026-12-04）

本轮测试质量/旧版本清理与实际结果见[唯一验收记录](task-packs/test-quality-audit-2026-12-04.md)。下方历史批次的计数不能当作本机当前通过状态。测试没有证明完整GTO、Bot整体强度、真实LLM效果或付费Pio原解资格。

N01新增 `npm run bot:contract`（五份结构schema与TS来源一致）、`npm run test:bot-v3`（金额/身份/取消/质量域/抽样语义与独立规则/指标门）、`npm run benchmark:bot-v3-contract`（仅协议开销，不是数值核资源门）。实际本轮结果见[N01验收](task-packs/bot-vnext-n01-acceptance.md)。涉及Windows真实Bot子进程的回归需要允许 `taskkill /T` 的本地进程权限；受限环境无法收尾时不能把已打印用例当完整成功。

| 命令                                  | 检验内容与前提                                                                                                                                |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`                            | Vitest状态/持久化；包含旧IndexedDB和明确mock的教学合同，不是完整测试集                                                                        |
| `npm run test:game`                   | 真实PokerKit规则、公开观察、当前Bot与旧身份、范围/报告；Bot与规则环境须可用                                                                   |
| `npm run test:solver`                 | 固定原生Solver的合同/应用/数值/资源与恢复测试，按文件串行；独立benchmark的LP/BR门另列                                                         |
| `npm run test:mcp`                    | 实际stdio/HTTP合同、隔离工作区、作业、当前profile7与旧解恢复；按文件串行                                                                      |
| `npm run test:pio`                    | Pio格式/核算研究回归，使用合成CFR/模拟UPI及NumPy；不是实际Pio商业解数值认证。使用已有oracle环境或`RIVERLINE_PIO_PYTHON`指定解释器，不自动安装 |
| `npm run e2e`                         | 构建当前代码，13个当前产品/兼容Bot浏览器文件，含SNG及新Bot复盘；每文件新服务/新数据目录                                                       |
| `npm run e2e:compatibility`           | 10个保留旧UI/教学/合成工作台文件，明确不是原生Solver或真实LLM证明                                                                             |
| `npm run e2e:all`                     | 上述23文件全部执行；已发现但未分类的新spec会使入口失败，防止漏测                                                                              |
| `npm run typecheck` / `npm run build` | 类型/构建；Playwright公共配置和自定义结果reporter纳入检查                                                                                     |
| `npm run components:check`            | 固定源快照字节；不改变冻结协议身份来追随源仓最新提交                                                                                          |
| `npm run solver:contract`             | 从统一schema清单生成全部20份JSON；contract测试比对已提交JSON并检查未登记文件                                                                  |

`e2e:first-round`和`RIVERLINE_ALL_JOURNEYS=1`保留为新入口别名。单文件/多个指定文件使用：

```powershell
npm run e2e -- tests/journeys/sng.spec.ts tests/journeys/real-solver.spec.ts
node scripts/test-first-round.mjs --suite=all --list
```

本机Windows/npm11.12.1通过`npm run`传递含空格的`--grep`时观察到参数被加上`^`，导致零匹配并正确失败。复杂正则筛选先执行`npm run build`，再直接运行`node scripts/test-first-round.mjs tests/journeys/sng.spec.ts --grep "HU SNG"`；不要在runner中删除`^`，它本身是合法正则语法。

浏览器入口不复用5173/5174日常服务，数据与失败trace放在`.artifacts/test-runs/e2e-<run>/<file>/`。直接使用保留的单文件Playwright配置也强制隔离目录；数据/输出路径不能指向用户工作区。标准runner忽略外部共享数据路径，按文件独立创建；不要用原始证据库作为可写测试目录。

每次运行有`summary.json`及逐文件结果，记录实际测试通过/失败/跳过/重试不稳定和原因。无匹配、全跳过、缺结果或不稳定重试均非成功验收；按文件运行与`--grep`并用也不会把零执行当通过。

## 来源资产与兼容门

四档已核验翻前包由`RIVERLINE_REFERENCE_DIRECTORY`提供；既有H05全范围原生工作区/收据由`RIVERLINE_H05_DIRECTORY`提供。缺失时只跳过明确依赖原件的测试，并在结果中给出变量和原因。设置了路径但内容错误会失败，不会伪装为缺资产跳过；设置`RIVERLINE_REQUIRE_REFERENCES=1`时，缺来源直接失败。当前恢复环境缺原件，不能以合成fixture补齐这些资格门。

H05需要历史完整工作区的浏览器/MCP门会先复制关闭的`workspace`持久化数据到隔离目录；原件/不可变blob不写入。运行中的原工作区不可复制。此类宽范围fixture复制/恢复需要较长启动预算，不等于放宽模型质量断言。

默认版本测试跟随共享Bot选择器；旧0.1/0.4、旧schema/保存命名空间、冻结协议hash的恢复与损坏拒绝继续固定旧身份。牌张数、合法动作、筹码守恒等业务数量不是“过时断言”，不会机械删除。能力发现改查稳定ID、状态和限制，不拿目录长度代替能力正确性。

## 数值与历史证据

独立数值门见[基准入口](../benchmarks/solver/README.md)，包括枚举、LP/BR与资源测量；只在原生/策略变化或数值问题需要时扩大执行，本轮未改引擎/策略、未无条件重跑全部长基准。真实来源资产跳过、声明模型小范围通过、最大容量和整体强度应分开记录。

旧[H04](task-packs/hu-h04-initial-2026-11-27.md)、[H05](task-packs/hu-h05-initial-2026-11-27.md)和[复盘往返](task-packs/review-research-navigation-acceptance-2026-11-28.md)收据保留历史身份；[归档索引](archive/README.md)只作追溯。固定截图路径中的日期也不构成当前验收证明，当前结果以本轮命令、代码与独立run目录为准。

## 历史批次（仅追溯）

历史功能实测日期：2026-11-29。恢复后的本机基线与 HU 四档深度工程验收见[H01–H03 收据](task-packs/hu-h01-h03-acceptance-2026-11-27.md)。下表保留原有交付批次的历史数字，不与本轮新增测试混计。

H04阶段的历史回归：105状态、49规则/报告/Bot、9真实MCP（包含4份实际Solver包）、7浏览器旅程通过；构建/类型与66个固定组件文件一致。四深度数据与独立核验见[H04收据](task-packs/hu-h04-initial-2026-11-27.md)。这些工程/模型内门不证明完整全街或Bot强度。

| 范围           | 实际结果                                                                          | 来源                                                                                      |
| -------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 产品AF基线     | 105状态、20规则/报告/Bot、17 TS/CLI Solver、14 Rust、6真实MCP（86工具）、61浏览器 | `7e0f9af`；[AF交付](archive/2026-11-27/riverline-auto-feedback-delivery-2026-11-27.md)    |
| 三仓库接入     | 产品构建/类型、20规则/报告/Bot；新仓安装/旧ZIP/损坏拒绝                           | `f416438`；[拆仓记录](archive/2026-11-27/riverline-repository-organization-2026-11-27.md) |
| Bot独立基线    | 381 passed、2 skipped，固定核心验证                                               | `276cfe9`；Bot仓库历史验收                                                                |
| Solver独立基线 | 构建、14 Rust、12 schema，10河牌/6转牌/4翻牌数值门                                | `6569a01`；Solver仓库历史验收                                                             |

两项Bot跳过分别缺可选v1.2.3对照/v1.0工件，不宣称通过。工程测试不证明整体强度；小范围数值门不证明宽范围、多人或通用全局均衡。

H05 本轮：105 状态、77 规则/报告/Bot/原生应用、10 实际 MCP、8 桌面/移动端旅程通过；17 Rust/15 引擎 schema、71 组件门通过。四深度完整范围、100BB四类底池、同解/来源历史与兼容性已按初版模型验收，见 [H05 收据](task-packs/hu-h05-initial-2026-11-27.md)。
