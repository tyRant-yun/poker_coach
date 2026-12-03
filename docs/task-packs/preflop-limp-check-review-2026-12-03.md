# 翻前评价状态与 limp/check 范围筛选修复

2026-12-03，接续产品e23c37e。范围：报告摘要/时间线/建议、翻前逐步范围入口；主Agent单独交付。保留用户来源研究文档、旧报告/固定解和运行手牌。不改Bot策略、源包或Solver数值实现。

## 根因与行为

用户截图这手的翻前节点实际status=completed，已完成128组rollout、已有Call及多尺度Raise的EV与精确频率；配对差值区间包含0，因此按合同不写确定gapBb。摘要、时间线和建议仍将gapBb缺失等同于“没有评价”，错误显示“未评价/暂无EV比较”。修复后单列“模型已估计·差异未确定”，不计未知、不补零损失；翻前EV图移到范围之前。

原Bot范围只显示所选Hero决策之前对手已执行的动作。截图选中首个SB limp时，对手尚未行动，全1326先验正确；BB后续check实际保存到翻牌节点快照，翻前页没有完整行动线入口，且未提供Hero limp的策略假设范围。

新增报告preflopFlow，完成手牌后仅取翻前公开前缀、分别按两个行动方概率筛选，再按公开动作顺序展示。新增“翻前行动范围筛选”折叠入口，明确limp、check与加注；各步可打开13×13和具体组合小数累计权重。Bot是实际固定策略；Hero是采用同一策略的假设范围，不声称掌握用户真实范围。范围查询不使用Hero已知私牌或未来翻牌来筛选；看后续翻前步骤不会改写所选原决策EV。首个决策前的对手先验仍保留原义。无法重建时给原因，不用全范围/零范围冒充结果；筛选失败不阻断已可计算EV。

## 验收

环境Windows、现有Node24/PokerKit0.7.8/Bot0.4固定包；无安装/推送/外部状态变更。检查日志 `.artifacts/preflop-limp-check-*` 不进Git。

- `npm run build`通过，包含`tsc --noEmit`；Prettier与`git diff --check`通过。
- 受影响集成：`node --import tsx --test tests/game/auto-review.test.ts tests/game/sng.test.ts tests/game/preflop-rollout.test.ts tests/game/reference-integration.test.ts tests/game/strategy.test.ts tests/mcp/game.test.ts`：19通过、0失败/跳过，32.92秒。含新增双行动方limp/check小数范围与未来牌阻断隔离、BB面对limp的check EV及raise候选、估计完成/差异未确定与未知区分；既有SNG恢复/损坏拒绝、MCP备份与信息门沿用本次通过结果。
- `npx playwright test --config playwright.reference-repair.config.ts`：1通过，41.7秒；真实0.4 SNG完整对局、翻前EV/limp标签、模型未确定状态、双方范围入口/权重矩阵、翻牌多尺度、研究往返及窄屏。首轮仅测试locator同时匹配多个矩阵，改为选择当前展开矩阵后通过，未放宽业务断言。
- 本机默认数据不重置：重启5174后，分别给第52（截图limp/check）和53手生成新报告，旧版本各保留1份。第52手翻前128样本completed、差异未确定，flow实际含Hero limp假设范围和Bot check实际范围。两步各1326个正权重组合但权重不同，未阈值剪除低频组合。通过真实5174页面只读验证：翻前时间线为“已估计·差异未确定”，EV图可见，limp/check范围入口和矩阵可打开；截图`preflop-limp-check-user-hand.png`仅在本机、不入Git。健康ready。

运行观察：带用户新操作增量的本次启动仍消耗约56秒CPU恢复，快检查点空journal的启动证据不能替代该情况；作为非阻断性能问题入开发计划，不扩大本包为新的日志实现修改。

旧报告摘要/图表可直接修正；完整新翻前行动线需重新分析生成新报告，历史版本不改写。本机服务已重启、截图手牌报告已生成；本地提交以本记录所在Git提交为准。
