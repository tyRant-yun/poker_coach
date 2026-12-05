# Bot/3 合同交付（N01）

本目录是未注册的新 provider 合同，不会改变当前 Bot、会话或旧 bot/1、bot/2。唯一 TypeScript 来源是 [bot-v3.ts](../bot-v3.ts)；五份 JSON Schema 供 Python/Rust 等源仓消费，schema 检查之外必须移植下列语义门。[质量登记](release-gates.json)已经固定数值口径和目标，`productionEnabled=false`；强对手资格、正式样本和真实计算成本仍有缺口，不能宣称 N01 全部关闭或新版策略已经存在。

## 金额、公开状态与域

- 所有筹码都是实际整数，`raiseTo` 是本街累计投入；`call.amount` 是本次增加的有效跟注额。`pot` 包括当前下注、已扣除历史退款；每座位 `startingStacks = stacks + totalContributions`，所有贡献之和等于底池。`streetBets` 是本街尚在桌面上的投入，不是总贡献。
- `lastFullRaiseIncrement` 和 `raiseRights` 由固定规则引擎产生；前者不得小于当前名义 BB，短全下不重置它，后者保留每人的重开下注权。最小 raise-to 是最高下注加该增量，若自身不足则只能精确短全下。完整菜单仍由规则引擎拥有，schema 不替代完整历史重放、边池或合法性引擎。
- 公开动作原样保留实际尺寸，237 不映射为 200/250。历史 action、deal、refund 按时间顺序记录，不能带未来牌或对手私牌。起始强制盲注由规则/起始筹码确定，历史为强制盲注之后的事件；短盲注以真实贡献而非名义额记账。
- `nativeHuPrice` 是独立审计 helper，只接受原生 HU。跟注后任一方已全下时，双方本街投入差额属于未跟注退款，包括退给正在行动的大盲；可争夺底池是当前底池加有效 call 再减退款。六人剩两人仍是 sixmax 域，不能调用此 helper 假装没有弃牌相关性和边池。
- BB 换算始终为有理数 `chips × 1 / currentBigBlind`，不四舍五入到100BB。HU SNG 固定总筹码20000，每10手升盲，手10距下档0手、手11进入下一档且距下档9手；最高盲注封顶20000，level继续计数。
- `policy-coverage` 只声明模型域。`qualified` 必须有独立数值、强度、资源证书以及六人相关性声明；摘要是引用，不能自证真实性。实际可用性由信任目录/完整证书验证决定，不根据文件存在或非空 hash 放行。

## 输入身份与随机抽样

`publicStateSha256` 绑定完整 publicState；`decisionInputSha256` 绑定除了两份摘要之外的整个请求，包括自己的牌、完整合法菜单、随机参数和预算。UTF-8 JSON、无空白、对象键按 Unicode 码点升序、数组保序，省略 undefined；本合同中键名都是 ASCII。字符串使用 JSON.stringify 的转义规则，非ASCII直接UTF-8，不做Unicode归一化；Python消费时使用 `ensure_ascii=False`，不使用默认ASCII转义。数值使用 JSON 数值的最短表示，无 NaN/Infinity。摘要为 SHA256 小写十六进制。生成使用 `bindBotV3Request`，读取使用 `verifyBotV3Request`，回复交叉门也会重算。策略缓存键另按完整模型/范围/路径/精确金额生成，不能直接把包含时钟的请求摘要当可复用策略缓存键。

`sha256-counter/1` 的随机元组依次为 `[provider, policyReleaseSha256, sessionId, handId, sequence, seed, counter]`，按上述规范编码并 SHA256，取前7字节的大端整数右移3位，除以 `2^53`，得到 `[0,1)` 的双精度数。支持先按 fold/check/call/raise 排序，同类 raise 按整数 raiseTo 升序；概率和须在 `1±1e-9`，再用实际概率和归一化，按半开累积区间选择唯一动作。回复数组顺序不改变抽样结果；0概率动作不能被选中。固定向量：`tests/helpers/bot-v3-fixture.ts` 的请求得到 `0.777571737263016`。辅助函数和同向量测试供其他语言对照；这些合成输入的0摘要不是可用策略证书。

## 预算、回复与取消

- 档位500/2000/8000ms和512/1024/2048MiB目前是固定目标，不是已经完成的真实数值核性能。端到端预算包括排队/序列化/数值核/验证。发送 Unix 时钟只用于协议记录，父监督器自己的单调时钟负责截止，不能信任 worker 自报时间。
- 请求、结果、取消及回执都绑定 session/hand/request/revision/sequence/generation。generation 是父层取消或替换请求时递增的代际，进程重启不能重用旧提交身份。暂停回复不得携带动作；超预算只可返回暂停或截止前仍达标的同版本结果。唯一合法动作只能是单个非区间动作，不能把一个 raise 区间算作唯一选择。
- action 证据保留源、引擎、策略、树、范围、边界、价值模型、utility、覆盖/登记/证书摘要、origin、实际概率、随机计数器及资源用量。金额映射和预算由绑定的不可变请求重建；N06必须把请求与回复一起持久化，不能只存回复或无法找回的摘要。
- `validateBotV3Result` 检查输入、绑定、动作分布与抽样、质量域和预算一致性；它不验证证书真实性、不持有取消状态，也不提交行动。N06还必须检查信任目录、当前代际/撤销记录、规则当前状态、整进程树监督、只提交一次和搜索槽释放。`cancel-ack` 只是消息，不能因为收到它就提交之前结果；缺回执须终止/隔离子进程并记录失败。
- 暂停原因区分缺覆盖、离树、质量不足、预算/内存、损坏、未准备、取消和内部错误。不得自动 fold/check 或调用旧核心。旧 provider 与 bot/1/2 保留自己的兼容语义。

## 数值与试验预登记

工程准入数值由本项目选择，属于发布要求，不是扑克理论保证。HU口径固定为 `NashConv / 2 / 当前名义BB筹码`，总认证上界≤0.01BB/手；抽象/边界/组合误差预算包含在这个总量内且≤0.005BB。该换算与 [OpenSpiel 官方实现](https://github.com/google-deepmind/open_spiel/blob/master/open_spiel/python/algorithms/exploitability.py)一致。矩阵独立最佳响应测试防止漏除2或误用初始BB。没有完整声明域和严格组合证明时，经验误差、残差或局部解不满足此门；安全续算依据见 [DeepStack 作者论文](https://www.kevinwaugh.com/pdf/deepstack17.pdf)。

六人只接受预登记局部偏离域的上置信界≤0.02BB，并独立报告强对手实战/座位/多人结果；这不是通用多人均衡认证。不能把HU证书换个provider字段沿用。普通覆盖≥99.5%，各深度/街道及对抗离树各≥99%，暂停/失败都在分母。

强度主比较固定对当前0.5，目标效果1BB/100、95%区间下界>0；其他HU强对手非劣界−1BB/100，SNG目标胜率差2个百分点、非劣界−1个百分点。独立 scripted 风格对手不是强对手。尚缺HU及六人强对手的具体资格、许可、源码/策略摘要，不能据此创建正式运行。

pilot 与正式样本隔离；5个固定pilot seed先估计配对/簇级方差，正式功效目标90%。JSON里的正态近似只是初始样本下界，必须通过 seed/table 簇模拟和各层非劣功效复核后，冻结精确正式数量与所有候选/对手/规则/种子/制品摘要。pilot结果不进入正式收益，不看正式结果追加样本。资源、强度、覆盖和数值分别过门；硬件测量或schema通过不填充任何策略质量结果。

## 命令

```powershell
npm run bot:contract
npm run test:bot-v3
npm run benchmark:bot-v3-contract
```

只有修改 TypeScript 合同后才用 `node --import tsx scripts/bot-v3-contract.ts --write` 重新生成五份结构schema；缺少字段间约束的JSON Schema必须与语义测试/README共同消费。探针仅测合成合同校验与冷导入，完整输出位于 `.artifacts/bot-vnext-n01/host-probe.json`，不能据此宣布实时求解档位通过。
