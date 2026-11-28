# 运行与使用

## 环境与首次安装

本机验证环境为Node24、Python3.13（本轮环境）；真实Solver固定Rust1.85.1、单线程。Windows需要MSVC x64 C++工具和Windows SDK，脚本在固定引擎目录加载构建环境。无需LLM API Key。

在产品根目录执行：

```powershell
npm ci
npm run rules:setup
npm run solver:build
npm run build
npm start
```

打开[练习](http://127.0.0.1:5174/play)。页面和API由同一本机Node服务提供；不要直接双击HTML。已运行旧服务时先结束原终端中的服务，重新构建/启动后刷新。

## 可选HU Bot与组件版本

将 `riverline-bot` 克隆到产品旁边，按 `components.lock.json` 的Bot提交检出，再执行：

```powershell
npm run bot:setup -- ../riverline-bot
npm run components:check
```

安装器只接受固定五文件核心指纹，也会检测相邻Bot仓库；旧冻结ZIP路径仍兼容。升级按[组件流程](git-workflow.md)处理。产品已包含Solver快照，可直接构建。

六人0.2固定包已随产品附带，复用已有 `.venv-bot` Python，或设置 `RIVERLINE_BOT_PYTHON` 为已有Python3.12+可执行文件的绝对路径；六人无需额外第三方依赖。选择“6人桌”→展开“位置与对手”→“六人 Bot 0.2 · 实验候选”即可练习，保持100BB。运行环境或包校验失败时选项不可用。源仓升级按组件锁的 `sixmax` 项处理，能力与测试见[接入记录](task-packs/sixmax-bot-integration-2026-11-28.md)。

## 主流程

1. **练习 `/play`**：选择桌型/位置/对手/节奏，开始一手；需要时标记疑问。对手行动按公共表现帧播放，可跳过。
   HU可选择100/50/30/20BB起始筹码，每手重置；下一手保留深度。六人桌当前保持100BB。已有HU Bot在较低深度使用基础/边界策略，尚无这些深度的强度证明。
2. **结束报告**：自动展示结算、已评价/待算/未知决定和EV图；顶部“下一手”继续练习，“查看本手牌桌”展开结果牌桌。
3. **复盘 `/hands`**：筛选手牌并选择原决定，先看价格、覆盖、行动EV/频率与建议，再查看行动前牌桌。未覆盖不表示零损失。
4. **研究 `/solver/real`**：从已覆盖决定进入同一固定解，点行动/合法转牌或河牌查看后续；也可加载“翻牌三街研究”等预设再“开始分析”。先看Hero图，再展开矩阵与输入。
5. **研究往返**：常驻摘要区分原决策、原报告求解起点和当前目标；“回到原决策节点”恢复原解/路径/Hero，“回到求解起点”在当前解内导航，“返回复盘”恢复报告版本、决定、筛选和展开位置。修改范围形成独立假设，无匹配结果时不展示旧图表；可继续保存的假设。当前报告可以重新分析，历史版本保持只读；来源升级勾选“使用最新已接纳来源重新分析”会创建新报告。

翻前/翻牌未获自动评价时仍保留问题和事实，手工预设不等于原手已评分。翻前数据导入是报告内高级入口，普通练习无需先填写策略表。

旧 `/solver` 是合成示例工作台，`/learn`为历史教学模块，与真实研究的[能力边界](current-status.md)区分。

## 开发、数据与备份

`npm run dev`使用Vite5173＋Node5174；日常体验推荐构建后同端口模式。常用检查见[验证](validation.md)。

默认业务目录为 `.data/riverline-s1/local`，可用 `RIVERLINE_DATA`、`RIVERLINE_WORKSPACE`、`RIVERLINE_PORT` 选择隔离目录/工作区/端口。手牌与自动报告在 `hands.sqlite`，策略在 `strategies.sqlite`，研究使用业务journal与原生制品仓；旧教学/示例数据还使用浏览器IndexedDB。

Git备份不包含运行数据。策略库尚未纳入整手/研究导出，原始规范包与核验记录需另存；数据迁移须另行备份/干跑。大型原生结果采用文件分页；超出容量的完整JSON研究导出会明确拒绝，但不影响分页读取。请保留本机整个数据目录。恢复开发不重置工作区。

本机四档初版来源已安装。其他隔离工作区可设置 `RIVERLINE_REFERENCE_DIRECTORY` 后运行 `node --import tsx scripts/install-initial-references.ts 数据目录`，脚本使用统一业务接纳门并核对 H04 的四个固定哈希，不覆盖已有接纳记录。来源与宽范围实际验收见 [H05 收据](task-packs/hu-h05-initial-2026-11-27.md)。
