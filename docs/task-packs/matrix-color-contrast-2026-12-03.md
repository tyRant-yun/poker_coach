# 研究矩阵色标与文字可读性修复

2026-12-03，产品基线2be2516。用户反馈多尺度策略矩阵颜色循环、不清晰。主Agent单独处理研究UI配色，不改策略、概率、Solver、报告/手牌或源包。

根因：ResultViews.actionColor对下注金额的log值做色相与明度取余，递增下注出现颜色反复；矩阵对所有混合背景统一白字，浅色部分文字对比不足。

行为：抽出共享action-colors.ts，按当前节点完整菜单的下注/加注金额排序，RGB三个通道从浅橙单调递减至深橙，不循环；相同金额保持同色，不受菜单原始顺序影响。Fold/Check/Call保留类别色。矩阵、范围分布、图例、组合明细、动作筛选和Hero EV图共用同一菜单。混合策略色段宽度保持原频率；牌名/数值使用高不透明度浅底深字，选中边框保留。色标明确说明按当前节点菜单排序。

验收：Windows、现有Node24/真实Solver。`npm run build`（含tsc）通过，Prettier及`git diff --check`通过；`npm run e2e:first-round -- tests/journeys/real-solver.spec.ts`5通过，23.5秒。已有真实多尺度求解旅程增加递增下注亮度严格下降、牌名文字色验证，保留组合频率与UI/MCP恢复断言；人工检查实际生成研究工作台截图，图例、矩阵及组合侧栏对应。日志`.artifacts/matrix-colors-*`，截图`.artifacts/workbench-postflop-20261129/screenshots/strategy-desktop.png`仅本机，不进Git。

新版dist已构建，5174现有服务直接提供新静态文件，刷新即可生效，无需重启后端或重算旧解。提交以本记录所在Git提交为准；保留原用户未提交来源研究文件。
