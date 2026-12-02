# Pio CFR 解码研究：已观察格式 profile 1

持续目标：[CFR引擎兼容与续街重建](ENGINE-COMPATIBILITY.md)。原生Solver已直接打开17份原件并通过全结构、逐组合动作和范围核对。两包各一条转牌与一条翻牌截止缓存的续街模型已用真实引擎重算，缓存的数值语义仍需继续验证。

手牌识别已从[阻断指纹证据链](HAND-IDENTITY.md)推进到[完整1326列对照](../../docs/task-packs/pio-engine-compatibility-2026-12-01.md#手牌与收益验收)及[深层缓存盘点](../../docs/task-packs/pio-engine-compatibility-2026-12-01.md#深层缓存与完整菜单盘点)。779列由阻断独立定位，其余547列保留花色相似度支持的映射。169映射、概率质量和缓存EV仍未整体认证。

最新频率研究：[本地约束核验](FREQUENCY-AUDIT.md)。17源翻前点值重验、18种固定解释和严格量化区间已完成；101个无抽水翻前缓存符合新的内部守恒假设。原始频率/牌序/缓存EV仍未认证。

最新独立进展：[可验收的边缘全下数值数据](TERMINAL-ORACLE.md)。38节点/6422行给定范围假设下的精确模型已具备验收证据；其中31节点/5239行同时通过Pio两尺度直接对照。原策略频率仍未整体认证。

当前已扩展到两包全部17份CFR，共2,705,057个节点、270个翻前决定和174个翻前出口；780个公开翻前路径通过独立规则回放。完整恢复接口、数据使用范围、Python UPI导出和独立对照见[开发使用说明](USAGE.md)，最新收据见[recovery-acceptance.json](recovery-acceptance.json)。下文保留首次9样本研究细节；旧[acceptance.json](acceptance.json)对应提交`1815591`的历史检查，不能当作当前工作树代码哈希。

读取不搜索疑似节点头来跨过未知区段。可复原声明profile的树、公开行动、累计投入、栈和原始数值区间。**策略概率、169类牌序、缓存EV和源解质量仍未认证，不能作为完整扑克策略解码器。**

任务与唯一验收记录见[任务包](../../docs/task-packs/pio-cfr-decoder-reconstruction-2026-12-01.md)。聚合证据见[acceptance.json](acceptance.json)。大文件、原始片段和详细收据保存在本机 `.data/reference-candidates/pio-format-20261201/`，不进入Git。旧原件和导出没有覆盖。

## 格式边界

Profile标识：`fe7954d5-hu-micro/1`。仅适用于本次样本呈现的布局，不把magic相同解释为所有Pio版本兼容。未知magic/字段布局报`unsupported`，损坏/结构矛盾报`invalid`，节点数超限报`resource-limit`，均给字节偏移；不静默跳过或返回空树。通过这些检查仍不能证明文件未受任意数值修改。

多字节整数/浮点均为小端；浮点为IEEE754 float32。字节0–7为ASCII `fe7954d5`；8–4095暂作为opaque前缀。已对照的两份新100BB样本此前缀除magic外均为零，不能据此推断全族永远无设置。4096为根记录。本profile中的通用头长72字节：

| 相对节点头偏移 | 类型/长度 | 目前解释和资格 |
| --- | --- | --- |
| +0 | u32 | 低8位：0 OOP决定、1 IP决定、2发牌/街道split、3终态、4根；高24位保留opaque。旧样本275个节点高位非零 |
| +4 | 5×u32 | 公牌数字槽，仅前boardCount个有效；要求0–51且不重复。花色/点数映射是内部证据支持的候选 |
| +24 | u32 | boardCount，观察到0/3/4/5 |
| +28/+30/+32 | 3×u16 | OOP累计投入、IP累计投入、dead贡献；公开状态/动作边强支持，翻前经独立规则回放 |
| +34 | u16 | 直接子节点数；按深度优先顺序序列化 |
| +36 | u32 | hands字段：观察到根/翻后1326、翻前决定169 |
| +40/+48/+56/+64 | 4×u64 | 地址形状的opaque值；仅观察到第三项是否非零与附加区存在相关。不当作文件偏移，不解引用 |

`kind`的行动方同时表示后续街位置。HU翻前由IP/SB先行动，OOP/BB最后行动；后续街由OOP先行动。累计投入不是当前街下注额。

根头后从4168起为两组各1326个float32范围，共10608字节；顺序/数值语义未由该文件的UPI树读取独立确认。14776处为未命名float32，14780处u32为有效初始栈，14784处为首个IP决定。有效栈从文件读取，禁止硬编码1000。观察到根盲注 `[10,5,0]`，所以源筹码10=1BB；87无抽水原件栈870=87BB，而其文本模板和87抽水文件头均为875=87.5BB。

## 记录长度和保存状态

以下均为72字节头之后的payload长度，`k=children`、`q2=opaque[2]`。按此表逐记录读取直至EOF；父子槽必须闭合，尾随数据、缺失子树和截断均失败。

| 节点 | 观察到的payload | 输出资格 |
| --- | --- | --- |
| 根 | 10616字节 | 两个范围、未命名float、u32栈 |
| 翻前决定 | `2×169×(k−1)` | 原始u16数组；概率/169次序未认证 |
| 翻牌决定 | `2×1326×(k−1)`；q2非零再加1332 | 原始u16数组；不得统一补余并发布为策略 |
| 转牌/河牌决定 | 0 | `strategy-omitted-in-this-profile`，绝不填0概率 |
| split | q2非零则21284，否则0 | 有块时：u32标记15、4×1326 float32、64字节opaque尾部；其他标记明确不支持 |
| 终态 | q2非零则12，否则0 | 三个原始float；存在下述代数关系，尚非行动EV |

翻牌附加1332字节中，前1328字节不明，末4字节float作为`scalarWeightCandidate`保留。新无抽水100BB的14个翻前出口各54块、标量和约98.97；新抽水100BB的10个出口各68块、和约3530.41；旧SingleOpen各165块、和约340.98。同文件出口列表和标量重复，但不能称为概率分布或完整22100种翻牌。前1328字节含大量非零值和地址形状片段，不能当作全零padding丢弃。

发牌边必须增加公牌且保留前缀/投入；决定边公牌不变、对方投入不变、本人投入不减、决定方轮转。加注须达到最小增量或全下；call须匹配，普通call关闭下注，初始SB补盲保留BB选择。规则动作仍为`call`，另标`actionRole=limp`。这些是声明的不变量检查；完整翻后合法性/树完备性不由其自动证明。

## 扑克复原和模板对照

`reconstruct_preflop`为首个决定赋路径`0`，子边使用`0.i...`，保留每个源offset、源节点索引、行动、角色、累计投入、底池、剩余栈、行动方和续接类型。Raise标签金额是累计加注到的源筹码数。零到达范围的存储行不能作为推荐；本轮模型不生成概率建议。

独立规则门使用项目既有PokerKit0.7.8 adapter，以固定测试牌序回放331个公开翻前前缀，覆盖9份样本；位置映射0=BB、1=SB，源筹码乘10匹配adapter盲注100/50。决定状态核对街道/actor/投入/栈/底池，split核对进入翻牌OOP行动，终态核对结束。未比较终态派彩或策略强度。牌序仅用于规则门，不是数据包牌序证据。

文本模板是外部对照资料，不是可信命令。解析保留每行、未知字段、路径和分段；翻后`#Pot`不能覆盖翻前根设置。实际比较结果均为**不完全匹配**：

| 模板/原件 | 结果 |
| --- | --- |
| 新无抽水100BB | 66个CFR动作路径对67个模板路径；模板多出limp后BB的Fold `0.3.2`。`0.2.0.1`的CFR pot160/剩余920，模板725/640；其余共同路径标签一致 |
| 新无抽水87BB | 栈870对875；39对49路径，19处共同路径标签不同，多处翻后配置不同 |
| 新无抽水200BB留出 | 根栈匹配，但66对75路径、25处共同路径标签不同，首个open30对模板35 |

例如100BB模板的725/640不满足本源前缀的累计投入账本，但这不能自动判定CFR损坏。模板可能对应不同配置或留有旧字段，不能为了获得一致而改动双方数据。抽水100BB未找到已证明同源的专用文本模板，未强行配对。

## 数值实验与反例

内部强支持的候选公牌编码为 `rawCard = 51 − index`，其中index按`23456789TJQKA × cdhs`排列。使用本机Free的`show_hand_order`1326次序，新两份100BB共1,764,000个阻断存储位置均为0；自然正向公牌或hand-major布局会出现大量阻断非零。旧前四份也支持该映射，但该证据**不能证明翻前169类次序**。

SingleOpen仍有5个阻断非零值；其197,549个有效组合列在action-major解释下前k−1个u16之和超过65535，最大超232。换分母65536仍有195,339列溢出；hand-major解释的溢出/阻断问题更多。不能靠换一个分母、裁剪、归一化或反转1326行宣告修复，也不能直接据此宣告源文件损坏。

最小反例：源节点offset48972，公牌候选3s3d3c，IP面对OOP累计390、IP累计250；4个行动的前3个存储值在候选2d2c列为`150,133,65322`，和65605。三条值的补余为负，2d2c不被该公牌阻断。8028字节原始记录和完整祖先公开投入链已单独保留在本机 `single-open-overflow.record.bin` / `.case.json`，片段不是可独立加载的CFR。

终态附加区出现新的、可以完整检验的代数关系。令`a=OOP累计投入,b=IP累计投入`：

- 旧SingleOpen的6771个带附加区终态全部等于 `[b,a,a]`。
- 新抽水100BB的3898个对应终态全部在1e−4容差内等于 `[b−d,a−d,a−d]`，其中翻前fold为`d=0`，其他为`d=min(2.2,2×min(a,b)×0.0433)`；最大误差约1.22e−5。
- 使用0.043会失败340次。例如投入25/50时原float为47.834999、22.834999、22.834999，扣减约2.165，区分了4.33%和文件名中的4.3%。

这是**该样本终态字段与rake-like扣减的一致关系**，不是对三个字段的收益用途、真实抽水上限单位或全族元数据的认证。2.2为源浮点单位，不能直接写成2.2BB；也不将该三元组当作胜/负/平局净收益。新无抽水100BB没有这类终态附加块，故其关系门为未测试，不写通过。

缓存原float可大于源栈；乘根footer未命名float后数量级可明显缩小，但不足以确认EV。根float倒数接近整数（例如SingleOpen700、新无抽水100为356、抽水100为660）是候选归一化线索；没有确认其为迭代数。四平面、64字节尾部、1332附加区、权重归一化/用途都保留未知。由于两棵100BB树菜单、代表翻牌和保存块也不同，不能将整文件差分归因为抽水。

## 复现

核心/模板/CLI只用Python标准库；数值probe使用本机已有NumPy2.4.4。规则门使用已有`.venv-rules`的PokerKit0.7.8，不安装依赖。

```powershell
python -m unittest discover -s tests/pio_cfr -v
python -m research.pio_cfr --help
$evidence = '.data/reference-candidates/pio-format-20261201'
python -m research.pio_cfr catalog 'C:/Users/Administrator/Downloads/Pack3_HU_Cash_200_87.zip' --output "$evidence/catalog/recheck.json"
python -m research.pio_cfr inspect "$evidence/raw/holdout-no-rake-200.cfr" --output "$evidence/recheck-200.json"
.venv-rules/Scripts/python.exe -m research.pio_cfr verify-rules "$evidence/recheck-200.json" --output "$evidence/recheck-200.rules.json"
python -m research.pio_cfr compare-template "$evidence/recheck-200.json" "$evidence/templates/HU_200bb.txt" --output "$evidence/recheck-200.template.json"
python -m research.pio_cfr probe-numerics '.data/reference-candidates/pio-pack3-20261130/raw/HU_25x_100_SingleOpen.cfr' --hand-order-log '.data/reference-candidates/pio-pack3-20261130/upi-supplement.stdout.txt' --output "$evidence/recheck-single-open.json"
```

`compare-template`存在差异时输出完整JSON并返回1，属于记录到的对照失败；`verify-rules`失败同样返回1。输入输出相同时拒绝覆盖。`catalog`只验证已完整读取的小文本CRC，CFR前缀/ZIP目录不算整包CRC通过；选取的4份完整新CFR已逐entry读完并校验CRC/hash，余下8份尚未逐体解析。

## 未闭合的资格门

| 门 | 当前状态 | 最小新增证据 |
| --- | --- | --- |
| 169类牌序/概率codec/末行动 | 待独立确认；旧AA fold警报未消除 | 能只读加载这些原件的引擎，或同源可信导出：原38节点中若干指定牌类的完整行动向量、排序、版本 |
| SingleOpen四行动反例 | 已定位并保存；原因未定 | 指定offset对应公开前缀、3s3d3c和2d2c的同源`show_node/children/strategy`或Viewer导出 |
| 缓存平面/终态用途/权重 | 有长度及代数证据；语义待证 | 同一文件同一节点的可信EV/范围/策略/保存选项、抽水设置；仅升级求解而无同源对照不够 |
| 转牌/河牌策略 | 当前profile未序列化 | 同源full保存或合适引擎的明示重建结果；重建应与原存值分开 |
| 完整格式族及策略质量 | 未完成，不能从9样本外推 | 更多版本/保存模式的区分样本、生成配置和独立收敛记录 |

本机Free3.12.2.1此前已明确拒绝这些树的加载/元数据读取，本轮没有反复重试，也未绕过许可。剩余问题需要独立同源材料，当前读取器自身复现不能替代该证据。
