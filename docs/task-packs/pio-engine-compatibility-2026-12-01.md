# CFR打开与引擎兼容：持续目标

目标保持：搞清楚两包CFR格式对应的具体内容，使我们的Solver能够打开、查询和运用它们，达到所需Pio引擎读取行为。现有局部数值证据不代替整包兼容验收。

## 完成条件

1. 固定17原件身份，能定位公开节点、金额、手牌/组合、全部已保存行动与策略，明确格式/保存模式。
2. 正确恢复范围、价值/动作价值及其单位、玩家、原点、归一化和质量信息；不能仅凭零和给缓存命名EV。
3. 明确未保存街道的表示与重建方式；重建所得与原存值区分，并检验其模型和精度，不伪装原始策略。
4. Solver源仓形成可用的打开/查询/必要重建接口，保持原生与旧合同兼容；产品集成按精确源提交与组件门进行。
5. 对所需UPI读取行为有真实命令/源数据/独立数值对照；未知、离树、零到达、质量不足及不支持明确返回，不补0。

## 当前增量与所有权

主Agent独占研究实现、数据生成、共享合同、集成、提交及状态；输出另用忽略目录。当前从存储翻牌树的fold/all-in终态和续街缓存构造单手牌价值递推，以固定上游评估器精确枚举终态，尝试锚定旧缓存量纲与原点；不得用策略最优性拟合出预期答案。

两名限定只读子Agent有独立职责，文件不重叠：

- `pio_format_semantics`：Pio官方UPI/保存文档与公开开发者答复的证据；查micro-save、续街重建、EV/MES/范围原点与权重；不写文件、不操作许可或重试已拒绝Free加载，不递归委派。
- `cfr_solver_contract`：只读Solver源仓当前接口与缺口，提出完整目标所需的打开/查询/重建合同及验证点；不修改源仓、组件锁或产品，不递归委派。

本轮不自行部署、推送、安装或改变引擎许可；保留原件、用户修改和已有封存包。研究真值与数据认证、原始值与重新求解分开。

## 验收与继续条件

对固定样本的完整动作/现金流递推做独立枚举，先验证最小终态，再检查原件中的全部相关分支；记录原字节、版本、输入和误差。结果不足则目标保持active，按下一条可区分证据继续；不以生成小包或接口能返回JSON宣称目标完成。

## 本次推进与验收

详见[引擎兼容研究](../../research/pio_cfr/ENGINE-COMPATIBILITY.md)，机器摘要/完整目标审计见[engine-compatibility-evidence.json](../../research/pio_cfr/engine-compatibility-evidence.json)。本地源码基线`d7689bd`；上一阶段改变了权威状态和数值证据，归类为progress。本次也为progress，不是等待或同一阻碍重述。

- 官方资料确认no_turns/no_rivers通过范围和存储价值重求解；没有公开字节规格可直接替代解码。来源链接及边界在研究说明中。
- 真实Free3.12.2.1/build0166ea58允许示例微树正常构建。没有调用go、load_tree、dump_tree或保存，没有改变许可。已知拒绝的原件加载不重试。
- 全下三元组、累计金额和全局收益原点有实际命令证据；对手范围缩放时EV近似保持、matchups缩放，但记录AsAd最大0.003632筹码误差，不把它当精确等式通过。
- 零质量EV行出现nan/inf/−inf，新增UPI EV解析按matchup质量保留未知和原token；正质量非有限值仍拒绝，策略向量旧门不改。
- 旧Limp79翻牌、AA/KK/QQ全部相容组合共1270作业；每作业1081个对手、每对990runouts，总1359141300次实际比较，约85.67秒。固定上游Hand未改；另用Python五张牌算法完整990枚举核对3组，一致。
- 终态递推分离物理现金流T、缓存贡献C和相反偏移S，不用最优策略假设拟合。共同仿射模型即使最小二乘仍有残差，AA/KK拟合后QQ留出不闭合；因此源缓存量纲/原点保持未知，不发布动作EV。
- 两名只读子Agent完成独立文档/协议和Solver合同审查。源仓HEAD285eebf干净、无CFR打开接口；现有bincode读者/3–5张board/profile7有限未来树不能冒充整棵Pio翻前解。

| 验证 | 当前证据 |
| --- | --- |
| `python -m unittest discover -s tests/pio_cfr -p test_cache_anchor.py -v` | 4项现金流递推/不重复对手权重/偏移/未知门通过 |
| `python -m unittest discover -s tests/pio_cfr -q` | 冻结实现后99项通过，含3项真实零质量EV行为回归 |
| 原生flop枚举helper | Rust1.85.1/MSVC，固定上游9d1509fe；输入全部检查5张不同已知牌，所有兼容对手均验证990runouts，全部1270行覆盖核对 |
| 只读 `python -m research.pio_cfr.cache_anchor ...` | 复用枚举原数据重新分析，6约束/秩3；拟合仅为诊断，源价值语义未通过认证 |
| Free微树 | 主Agent另行复现、保存完整原响应和transcript；独立枚举权益与每尺度误差明列。原始set_board空格语法错误修正；非法[10,5,0]根被拒绝并保存，不重复该非法输入 |
| 本地证据包 | `.data/reference-candidates/pio-engine-compatibility-20261201/evidence-v1/`，10份文件封存及SHA核对；不含原件、大树引擎二进制/许可或凭据 |

环境：Windows PowerShell、Python3.14.3、已有NumPy2.4.4；原生helper使用现有VS18 Insiders工具链、未安装依赖。源码、测试、小型收据提交本地；大枚举、日志、构建产物留忽略区。未改Solver源仓、产品组件锁、正式库或旧封存包，不推送/部署。

## 全目标审计与后续

目标保持active。当前结构/手牌/策略解释仍部分认证；范围/缓存价值没有全资格；省略街重建尚未实现；Solver源打开/查询后端和产品接入尚未实现；UPI仅终态微树和若干读取路径有实测，并非完整命令兼容。因此不标完成，也没有满足blocked条件。

下一条可区分实验仍可从现有原件和已枚举结果推进：检验代表机会核的阻断/权重归一化，以及缓存与当前/平均策略版本关系；不要重跑已保存的13.59亿次结果。数值合同闭合后，在Solver源仓实现真实来源打开到查询，再扩展缺街重建与集成门。不能把本轮诊断参数当成解码常数。

## 机会核与缓存版本增量

本次继续复用已封存1270作业。主Agent独占新增机会核实现、候选计划、数据和集成；先固定原scalar/均匀、按Hero可见牌归一化、按私牌对可见牌归一化，以及当前/最大响应缓存递推的可区分实验，不拟合任意牌面权重。

两名子Agent本次仍只读：`pio_format_semantics` 独立审查现金流/归一化公式、找语义错误；`cfr_solver_contract` 审查当前源存储是否已有可用的量化/版本或字段对应证据。不得写主实现或共享生成文件，不递归委派。主Agent保留全部原始结果和失败解释，目标保持完整，不改变旧包资格。

## 手牌与收益验收

2026-12-02。原件、完整结果和来源SHA均在本地。可查询数据包位于 `.data/reference-candidates/pio-engine-compatibility-20261201/kernel-v1/hand-decoding-evidence.zip`。版本与结果指纹见[验收收据](../../research/pio_cfr/hand-cashflow-acceptance.json)。

| 查询或检验 | 结果 |
| --- | --- |
| 从部分组合恢复整张表 | 741列的阻断指纹提供锚点。假定同一点数的四张牌连续编码，花色为编码模4。公共牌未用的两种花色互换时，合法私牌可对应到已知锚点。对剩余585列的全部候选逐一比较四个原始缓存槽，无需先命名其单位或读入UPI牌序。 |
| 跨来源复核 | 四槽按各牌面各槽的合法列平均绝对值缩放。11份非抽水标签来源、6份抽水标签来源分别按平均绝对差排候选。两组各自585列均有唯一首选，逐列一致，585个编码对互异。留出组最小第一、第二名分差0.06652，首选误差与次选之比最大0.003714。仅训练和留出文件独立，部分翻牌纹理重叠。 |
| 对花色误差的实测 | 对已知身份的可互换列做29458个合法对照，仅26个四槽完全相等。项目使用相似度和候选间距，保存每列结果。训练后才引入标准牌名，1326/1326与Free UPI组合顺序一致。不可见花色的原始编码命名仍依赖上述同点数排列假设。 |
| 严格留出新牌面 | 从6份留出文件中去掉训练见过的翻牌，按公共牌去重，每个只取第一次观察。剩余76种新牌面，其中20种用齐可见三种花色，无法构造相应交换。其余牌面的比较仍令585列各自唯一首选，全部与训练结果相同。 |
| 两份原件回读 | 新辨认的第1325列为原始对0、1，对应AsAh。旧源100BB在节点48250读到偏移50972、字节6f00、整数111。新无抽水100BB在节点42658读到偏移45380、字节7d47、整数18301。两份来源各自的公共行动路径和牌面见包中AsAh-traces.json。 |
| 条件收益 | 旧Limp首个翻前出口的79个翻牌，针对AA、KK、QQ、AKs、AKo的2408个合法牌面与私牌组合。固定IP在BB过牌后全下，使用BB翻前到达、BB过牌、BB面对全下跟注三个范围因素，排除公私牌冲突。每个合法对手990种转河，合计2577017520次比较。所有2408条保留精确分数和现金流原点。 |
| AsAd与AsAh同一节点 | 各投入43BB、剩余57BB、4s2s2d上BB过牌。AsAd全下时BB跟注37.1583%，被跟注权益62.1680%，全手牌净收益+36.0648BB，从当前决定的收益+79.0648BB。AsAh依次为36.4822%、60.4762%、+34.9566BB、+77.9566BB。零抽水和对手频率编码属于条件。过牌后槽1分别为491.81018、478.04553，单位未定，仍无法比较全下和过牌的EV。 |
| 代表翻牌与牌类聚合 | 新增1138个AKs/AKo枚举作业，复用1270个AA/KK/QQ作业。2种权重×3种归一化×3种递推×2种牌类聚合共36种。用AA/KK拟合，共同尺度外推到QQ/AKs/AKo。固定原标量、当前策略和物理现金流时，按组合加总的留出最大误差33.41，按组合平均为1154.67，单位均为前缀缓存原单位。每牌面按Hero归一化会使双方采用不同机会测度，仅作诊断。 |
| 缓存解释边界 | 以平面2/3为截止值、选择最佳响应、按原标量和组合加总时，六个留出值最大误差22.11。旧源79个翻牌的后两槽分别高于前两槽，各92904个正差、11850个阻断零差。翻前另有6个IP手牌类出现负差。仍无精确缓存递推或单位认证。 |

验收环境为Windows、Python 3.14.3、NumPy 2.4.4，原生摊牌枚举沿用前述固定Rust构建。新增已知答案门覆盖双方机会分母、最佳响应选项、手牌阻断、条件跟注权益、两个现金流原点和零质量。冻结后104个CFR测试通过。源身份、585个逐列排名及两份实际回读均逐项保留。Solver原生来源后端、完整翻前策略认证与省略街重建仍待完成。

### 复现

以下命令从产品仓根目录运行，输出文件名须尚未存在。

```powershell
$base = '.data/reference-candidates'
$proof = "$base/pio-independent-20261201/qualified-terminal-v1/proofs"
$root = "$base/pio-engine-compatibility-20261201"
$index = "$base/pio-usable-20261201/full-recovery-receipt.json"
python -m research.pio_cfr.suit_identity $index "$base/pio-hand-identity-20261201/qualified-v3" --hand-order-log "$proof/hand-order.log" --output "$root/new-suit-map.json"
python -m research.pio_cfr.hand_trace $index --table D:/piosolver/pf_tables.dat --class-order-log "$proof/class-order.log" --hand-order-log "$proof/hand-order.log" --column-map "$root/new-suit-map.json" --hand AsAh --output "$root/new-AsAh.json"
python -m research.pio_cfr.hand_cashflow $root --class-order-log "$proof/class-order.log" --hand-order-log "$proof/hand-order.log" --output "$root/new-cashflow.json"
python -m research.pio_cfr.chance_kernel $root --class-order-log "$proof/class-order.log" --hand-order-log "$proof/hand-order.log" --output "$root/new-kernels.json"
python -m unittest discover -s tests/pio_cfr -q
```
