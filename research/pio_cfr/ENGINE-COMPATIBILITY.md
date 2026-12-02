# CFR引擎兼容：目标与当前证据

持续目标是使自有Solver能够打开原件并正确提供所需Pio读取行为：树、组合、策略、范围、价值以及省略续街的重建。当前没有达到该目标；不能把研究JSON包装为已兼容引擎。

任务与完整条件见[持续任务](../../docs/task-packs/pio-engine-compatibility-2026-12-01.md)。当前机器证据见[engine-compatibility-evidence.json](engine-compatibility-evidence.json)。

## 保存模式决定了需要重建

Pio官方说明小存档保留结构、省略后续详细策略，浏览时利用该线范围和保存价值重新求解；算法、精度和罕见/零到达分支的处理也属于重建行为，而非简单解压。[小存档重建](https://site.piosolver.com/docs/viewer/resolving_small_saves/)、[保存模式](https://site.piosolver.com/docs/viewer/saving_trees/)。这与原件中转河策略省略、只有未来模板的观察相容，尚不认证所有字节含义。

因此完整兼容需要独立的源查询后端，以及绑定原件/模型/配置的续街重建。原始存储值、独立推导值和重求解值要分别保留。不能换扩展名或伪造现有原生memo。

原生CFR读取入口已在Solver源仓及产品快照集成，17份来源通过结构、动作和候选范围对照。来源范围与未来模板已用于profile7重算两条转牌及两条翻牌截止缓存。完整记录及命令见[原生读取验收](../../docs/task-packs/pio-engine-compatibility-2026-12-01.md#原生打开与转牌重算)。当前重建仅覆盖已验证的过牌/全下续街菜单，抽水、一般多尺度续街、源频率及缓存语义仍有独立未决项。

## 实际Pio Free内存微树

没有加载、导出、保存CFR，也没有运行CFR求解。Free3.12.2.1/build0166ea58在允许示例`QsJh2h`成功构造5节点立即全下树：外部底池180、有效栈200，OOP全下，IP可call/fold。

- `show_win_evs`双方全下终态均为`380 -200 90`，验证`EV=580×equity−200`。
- 初始已投入改为`[100,100,0]`、仍用`b200/c`时，终态账本是`[200,200,0]`，收益三元组`200 -200 0`。下注到200是累计金额，不是再追加200；收益保留已经投入的全局原点。
- `[5,10,0]`同样得到终态`[200,200,0]`；非法根`[10,5,0]`在add_line时拒绝，因为翻后OOP先行动且其投入不能领先。这是输入拒绝，不是许可问题，未重试该非法输入。

独立精确枚举：`AsAd`对`KsKd`权益9/10，期望收益322；`7d7c`对`KsKd`权益83/990，期望收益−14986/99。实际Pio在IP call权重0.25/0.75时，AsAd返回322.003632/321.998413，最大观测误差0.003632筹码；7d7c最大误差约4.94e−5。没有把这些观测写成精确无误或放宽既有数值门。

范围缩放使matchups随之改变，EV基本保持条件量，但有实际漂移。零matchup行真实出现nan/inf/−inf。新增`parse_ev`按matchup逐行处理：零质量保留原token并返回未知；正质量上的非有限值拒绝。原策略向量有限性门不放松。

官方同样明确UPI返回全局EV，Viewer局部显示才会加回此前投入。[EV原点说明](https://site.piosolver.com/docs/faq/gto_concept/#what-are-two-numbers-returned-by-solver-command-calc_ev_pp)。微树只锚定公开接口，不能自动给旧磁盘四平面命名。

## 终态递推对旧缓存的锚定实验

固定旧`100bb_25x_Limp.cfr`第一个翻前split的79个代表翻牌，选AA/KK/QQ的所有相容组合，共1270个hero/board作业。每作业对1081个相容对手组合枚举990个转河runout，共**1,359,141,300次实际牌面比较**，耗时约85.67秒。重用固定上游未改动Hand评估器；另外用独立Python五张牌评估器核验3组完整990runout，结果一致。未外推为全部手牌算法独立认证。

对保存翻牌树逐分支递推，不使用策略最优性拟合：

- fold按原始累计投入计算净收益，退还赢家未跟注投入。
- call-all-in按上述精确权益计算净收益。
- 缓存叶暂表示为`a×stored+b`（另一玩家相反偏移），其前缀贡献分解为`T+aC+bS`。
- 自己行动概率乘一次；对手行动进入其范围因子，不再额外乘同一个概率；双方仍用完整阻断质量。

测试原件前缀缓存是否满足共同关系`prefix=k×ΣflopWeight×(T+aC+bS)`。6个玩家/牌类约束的最小二乘给出`k≈0.0004109000,a≈1.023249,b≈1.635816`，但仍有约−31.77至+14.82的前缀原单位残差。仅AA/KK拟合、QQ留出时，QQ残差约−16.93、−38.00。因此**没有把a/b当作恢复的单位和原点**，没有升级缓存资格。

这使下一步更明确：需要检验机会权重/阻断归一化、当前与平均策略/缓存版本关系等，而不是因为零和或一个拟合就发布EV。实际该旧源首组权重和为3069.7300；不同来源的权重和不同，不混用此前别组的98.97等数值。官方描述权重需归一化，聚合还受matchups影响；尚不能证明本块scalar就是完整机会核。[聚合说明](https://site.piosolver.com/docs/faq/gto_concept/#aggregation-report-how-is-total-average-in-runouts-aggregated-frequencies-analysis-over-multiple-files-calculated)。

## 引擎接入顺序

Solver源仓需新增来源打开/索引、稳定路径及动作查询、带语义的策略/范围/价值分页，以及必要续街计划/重建。每个字段区分源存储、独立推导与重建，附源SHA、单位/原点和质量状态。输入损坏、格式未知、策略省略、阻断、零质量、离树、模型不支持、资源不足分别返回。

先锚定数值合同，再完成一个真实来源分支在Solver源仓的打开到查询闭环；随后扩展全街树和缺街重建，最后按精确源提交集成产品。旧profile门、原生解和报告不改义。当前目标保持active，未写Solver源仓或更新组件锁。

已有枚举证据可只读重算拟合，不需要再运行13.59亿次枚举：

```powershell
$proof = '.data/reference-candidates/pio-independent-20261201/qualified-terminal-v1/proofs'
python -m research.pio_cfr.cache_anchor .data/reference-candidates/pio-engine-compatibility-20261201 --class-order-log "$proof/class-order.log" --hand-order-log "$proof/hand-order.log" --output .data/reference-candidates/pio-engine-compatibility-20261201/new-anchor-analysis.json
python -m unittest discover -s tests/pio_cfr -q
```
