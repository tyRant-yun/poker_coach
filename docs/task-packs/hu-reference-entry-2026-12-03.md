# HU候选Bot与场景入口 P1a

2026-12-03。本轮用户行为：在现有练习页选择HU100BB参考候选及两份独立场景，完成真实对局，并在下一手/重启/导出恢复后保留固定来源。复用Bot B1提交4f70442及现有真实包，不重跑B2或扩Solver树。研究/复练完整闭环另接续，不以频率伪造行动EV。

主负责人独占组件锁、候选Python快照、contracts/bot.ts、seating/domain、runtime/bots与game service、后端验收和总集成。限定UI交付只写PlayPage.tsx；各自不改对方文件。共享字段：game_create新增可选referenceScenario（old-limp/new-no-rake），仅新provider hu-cfr-reference/0.1使用；返回hand.session.reference保存scenarioId及manifest/blueprint/tree/source SHA，后续手牌沿用该固定身份。旧座位字段保持兼容。新provider只限HU100BB。

验收：两真实场景经产品BotRegistry/PokerKit完成对局；两物理按钮、未知诊断拒绝、回退原因、固定制品身份、下一手、重启、备份与损坏拒绝；原HU/六人路径受影响门通过。真实浏览器覆盖选择场景→完整一手→下一手/刷新保持选择，窄屏不溢出。无研究答案进入实时请求，policy元数据仅用于服务端核验和手后审计。已有独立策略/混频/强度证据直接复用。

预定集成源提交4f70442b31c416b618a4b37a223524f46be532b8；两包文件SHA及manifest固定在候选配置中，本地包留Git忽略目录。候选缺失/损坏时禁用，不自动换最新包。主流程默认Bot不变，不安装依赖、不推送、无平台对局。

## 实现与当前验收

已完成P1a：练习页“单挑→位置与对手→HU 范围参考 Bot”提供两个独立场景。选择候选自动切100BB，其他深度禁用；后端同样拒绝非HU100BB。场景变化开启新会话，下一手、重启和备份沿用固定包/蓝图/树/源身份。缺失/损坏场景不可选，不替换成其他包。

新组件huReferenceBot精确固定源提交`4f70442b31c416b618a4b37a223524f46be532b8`的11份Python/描述/schema文件，原HU五文件及旧Bot组件版本保持。线上worker仅从两份固定manifest包载入，核验ready与逐次回复的场景/树/源身份；不将policy/switchPoint诊断返回给实时牌桌。超时/进程关闭时终止该候选进程树，避免遗留冻结核心子进程。记录合法回退，默认对手保持原值。

| 本轮检查 | 结果 |
| --- | --- |
| `npm run typecheck`、`npm run build` | 通过，未引入或安装依赖 |
| `npm run components:check` | 117份固定组件文件通过；新11文件按源Git精确提交读取，不用含pilot工具的最新HEAD替代B1发行 |
| `node --import tsx --test tests/game/hu-reference.test.ts tests/game/bot.test.ts tests/game/sixmax-bot.test.ts` | 10项通过；两真实场景、双位置、真实worker/坏身份拒绝、确定性重发、损坏拒绝、完整手牌、下一手、重启与备份，以及旧HU/六人受影响门 |
| 复盘能力显式拒绝加固后 `node --import tsx --test tests/game/hu-reference.test.ts` | 3项受影响门复验通过，不重复旧Bot/六人门 |
| `node --no-sparkplug --no-maglev --no-turbofan node_modules/@playwright/test/cli.js test --config playwright.hu-reference.config.ts` | 1条真实浏览器旅程通过，含两场景、1440px/390px、完整对局、刷新、下一手及场景保留，无横向溢出 |
| 浏览器/运行目录 | 独占5191端口、`.data/validation/hu-reference-entry-20261203-r1`；截图/追踪在`.artifacts/hu-reference-entry-20261203/`，390px截图已目视核对，不占用户默认数据目录 |
| 差异与文档 | 组件来源/包身份固定，文档链接及`git diff --check`收尾检查；无推送、部署或安装 |

沿用已有B1混频/资源/隔离、B2固定样本对局证据，未重跑。B2对冻结基线有正向信号，但独立风格对手未证明改善，候选仍为`strengthVerified=false`。

浏览器行为门完成后，仅把预期翻后续接的提示改为用户可读文案，并补明确不可用的手后范围入口保护；前者构建通过，后者3项受影响测试通过。场景/行动/保存行为未变，沿用原旅程证据，未重复对局。

## 下一增量与限制

本轮是可实际练习的候选入口，**完整P1研究/复练闭环仍待接续**。新provider的手后范围/行动EV暂未接入，已在参考范围适配处明确返回unavailable，不把新provider交给旧HU/六人重建器，不展示虚构行动EV。下一步优先在完成后按固定场景显示参考频率/完整范围，再接研究与定向复练；要将对手模型称为“实际Bot范围”，必须消费匹配版本的bot-ranges且保持Hero模型独立。

生产包数据留本机忽略目录。其他机器缺包时显示未安装；可通过`RIVERLINE_HU_REFERENCE_DIRECTORY`指定包含old-limp/new-no-rake两个固定发行目录的根路径，不能借此加载不同哈希或合成包。当前没有推广任意来源上传、其他深度、S2一般未来树或整体GTO能力。
