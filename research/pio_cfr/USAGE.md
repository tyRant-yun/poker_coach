# 两包CFR的开发使用与剩余门

后续已交付[独立终态数值包](TERMINAL-ORACLE.md)：可以验收给定范围假设下的精确收益，并区分31个直接对照节点和其余精度问题；下文55项测试及全量恢复为前一轮证据，当前测试数以本轮任务记录为准。

当前结论：**可以用于读取/转换开发、公开动作树测试、候选频率和明确假设的范围研究；还不能作为已认证Bot策略、Solver标准答案或EV评分来源。** 已恢复文件中能定位的保存内容；没有凭空生成未保存的转牌/河牌策略。实现不改变Bot、Solver、产品接纳流程或组件锁。

## 恢复了什么

两包17份原件均通过严格顺序读取及SHA核对，共2705057节点、270个翻前决定、174个翻前出口、142739701个原始u16策略值、111125个缓存块（589407000个float32）。第二包全部18个非目录成员均有完整CRC证据，包含12个CFR和6个文本模板。780个公开翻前前缀通过PokerKit0.7.8回放；当前55项研究测试通过。

本机产物位于 `.data/reference-candidates/pio-usable-20261201/`：

| 产物 | 内容与状态 |
| --- | --- |
| `full-recovery-receipt.json` | 17源文件身份、逐文件输出路径、节点/整数/缓存计数；结构完整不等于策略合格 |
| `recovered/*/manifest.json` | 源hash、精确栈/单位、原始根范围、候选169次序、保存/缺失状态 |
| `recovered/*/nodes.jsonl.gz` | 全节点原始头字段、父子关系、精确源offset、策略/缓存/附加区边界；大数组由原件只读访问，未重复保存数GB数据 |
| `recovered/*/preflop-candidates.json` | 全270决定的原始u16、未经认证的候选频率和双方独立到达因子；没有裁剪或修改原值 |
| `recovered/*/representative-flops.json` | 原件实际代表翻牌数字、节点offset、候选标量；不外推未保存牌面 |
| `research-range-scenarios.jsonl.gz` | 174个研究场景：从每个出口取首个实际代表翻牌，展开完整1326组合因子并排除公牌冲突，保留联合可行质量与来源；不是原生可执行Solver spec |
| `all-numeric-receipt.json`、`numeric-probes/` | 17份数值假设实验、终态公式、溢出与阻断反例 |
| `all-rules-receipt.json`、`all-template-comparisons.json` | 当前780前缀规则证据；全部6模板均不完全匹配同名CFR |
| `oracle-request.json` | 最小同源独立验证请求和命令，未向任何人发送 |

原件需与恢复目录一并备份；源码Git提交不包含原件和上述大数据。恢复索引保留源绝对路径和hash，移动数据后需由调用者定位同hash原件，不能用同名文件代替。

## Python直接读取

核心与恢复接口使用标准库。`CfrReader`可迭代全部记录，并逐节点读取原始策略整数、四平面缓存和opaque附加字节；转牌/河牌决定未存数组时返回`None`，不返回虚构零频率。

```python
from research.pio_cfr.recovery import CfrReader

with CfrReader(source_path) as reader:
    settings = reader.metadata
    roots = reader.root_ranges()
    for record in reader.records():
        if record.header.board_count == 0 and record.header.kind in (0, 1):
            raw_actions = reader.raw_strategy(record)
        if record.cache_bytes:
            raw_cache = reader.raw_cache(record)  # 四平面原值；语义仍未命名
```

`candidate_strategy`只计算“action-major u16/65535、末行动补余”这一假设；溢出时返回`invalid-under-hypothesis`及列号，候选概率为`None`。`candidate_combo_ranges`展开双方各自到达因子，执行公牌阻断并计算兼容对手质量。非均匀根/祖先未知不补均匀；零联合到达明确不可用。因子不是双方独立的后验边际概率；计算联合质量必须考虑私牌互斥。

174场景可用于新研究模型的输入适配、范围/阻断/单位测试和候选策略实验。若用它们重新求解，结果属于“给定候选范围假设的新解”，不能称为恢复了Pio省略街策略。正式Bot更换策略、产品接纳或Solver标准评分仍需独立语义与质量门。

重新恢复一个原件（输出目录须不存在）：

```powershell
python -m research.pio_cfr recover '<原件.cfr>' --class-order-log '.data/reference-candidates/pio-pack3-20261130/upi-preflop-order.stdout.txt' --output '<新的恢复目录>'
```

## 理论和公开策略能验证到哪里

当前可用理论门包括合法行动/账本、最小加注与全下、组合6/4/12计数、概率单纯形、公牌阻断、到达条件化、终态代数关系。它们可证伪解释，不能单独证明策略均衡或唯一确定牌序。没有取得同配置、同节点的公开独立逐手频率，故**该项未执行**，不把不同抽水/菜单的图表相似写成通过。

- 全部270翻前决定在当前u16假设下可形成非负概率，但仍有19处候选AA fold超过0.3%且本人到达因子非零；最大约3.015%。这些是复核警报，不能径直修改成0，也不能单凭此断言原解坏了。
- 全部16137600个翻牌阻断存储位置中5个非零，均来自旧SingleOpen。前k−1列和超过65535的197550列中，197549来自SingleOpen，另1列来自新150BB抽水文件（超1）。三行动各自普通就近取整的总误差至多1.5整数单位，不能解释SingleOpen最大超232；不会自动归一化。
- 直接按IEEE float16解释SingleOpen最小块会产生NaN、负值和大于1的值，否定了这一直接解释。官方`small_strats`描述的是策略存储数值模式，并未给出旧磁盘codec，不能将两者混同。
- 六份抽水原件27959个终态附加块均吻合先前4.33%/cap2.2候选扣减公式；这是代数一致，尚非EV用途/抽水单位的独立认证。
- 全部1025816个转牌/河牌决定在本profile中无策略payload；保留树和缓存不等于拥有该街策略。

## 社区调查与路径选择

[Pio托管页](https://piofiles.com/piocloud/)直接列出这两个同名Pack3包，并注明原服务已停止、按原样免费提供；没有重新下载远端两大包核对字节，故这只是来源家族佐证。

开发者在[2015年原答](https://forumserver.twoplustwo.com/167/poker-software/piosolver-postflop-equilibrium-solver-holdem-1516187/index14.html)描述深度优先树转储和省略后重建机制；在[2017年原答](https://forumserver.twoplustwo.com/167/poker-software/piosolver-postflop-equilibrium-solver-holdem-1516187/index85.html)说明格式会变化、未刻意混淆，建议通过UPI读取。这支持有限profile直接恢复，不能当全部版本的规格。

[开发者2018年答复](https://forumserver.twoplustwo.com/167/poker-software/piosolver-postflop-equilibrium-solver-holdem-1516187/index165.html)区分“Pro读取翻前存档”和“Edge进行翻前求解”，并明确micro包含翻前与翻牌。当前本机Free限制以实测为准；没有必要为验证频率先重算整个翻前树。

[官方Python通信示例](https://piosolver.com/docs/upi/solver_connection/)、[pyosolver](https://github.com/weston/pyosolver)、[Pious](https://github.com/bkushigian/Pious)和新查到的[piodatasolver](https://github.com/hkdai/piodatasolver/blob/main/main.go)均依赖真实引擎；未找到可核实的本格式独立解码库。模拟UPI服务只能输出我们已知或假设的数据，不能为自身解码提供独立证据。Pious公开二进制样本下载受到本机连接/超时及连接器非UTF8限制，未取得样本，不声称通过了它的验证。

## 已实现的真实UPI导出与同源对照

`upi.py`提供有超时/总时限/错误识别的只读通信；禁止一请求多行注入，进程退出或超时后不能继续误读旧响应。导出只访问翻前决定/范围/设置，不启动求解、重建或写树。`oracle.py`按同原件SHA、公开行动路径、子行动ID、原始账本、1326手策略和范围比较；不假设两端子行动排列相同。比较通过也不自动接纳来源或认证收敛。

```powershell
python -m research.pio_cfr upi-export '<原件.cfr>' --engine '<可读原件的Pio引擎.exe>' --output '<新的UPI导出.json>'
python -m research.pio_cfr compare-upi '<该原件的恢复目录>' '<新的UPI导出.json>' --output '<对照结果.json>'
```

通信/解析/比较测试使用标示为synthetic的fixture，不能认证频率。真实可读商业引擎的完整导出尚未执行。首次新适配器只检查`show_version`，它仅返回数字，导致额外一次Free加载拒绝；原响应保留。现已修正为识别启动banner并加回归，当前真实Free检查只发送定界符和版本命令，返回`unavailable-free-engine`，不再发送load_tree。

下一最小材料：同一SingleOpen四行动反例的真实children/strategy/范围和两个排序输出，外加2x根/AA警报节点；随后用工具批量核对全部270节点。频率确认可先完成，不必先拿行动EV。EV评分另需确认缓存/节点EV原点、质量和单位；省略街另需full存档或明示重建，不能用模拟数值代替。
