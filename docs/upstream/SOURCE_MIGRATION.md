# 深度优化来源与迁移账本

基线 3f84f76；本轮新增方案为开发依据。迁移方式必须区分直接依赖、源码移植、机制适配及领域独立实现，不以目录/依赖存在等同验收。

| 能力 | 实际策略及证据位置 |
|---|---|
| Pi Durable/Pi AI/chord/pi-schema/Code Mode | 继续固定 1.7.0、MIT；直接使用已安装导出和类型，原生 Documents、Task、Signal、Hooks、Tool Search、QuickJS Code Mode，不新建编排运行时。Runtime具体证据见 runtime.md |
| Context、科研状态、资源卸载 | 原生 Documents/Sections/Transcript 为权威；科研Projection、预算和受控引用为领域适配。具体调用及来源区分见 runtime.md |
| OpenClaw Memory、Classic Pi Loader | 迁移/机制适配范围、固定来源和许可证以 memory-skills.md 为准；不能把新增FTS功能自动称作完整OpenClaw代码搬迁 |
| pi-subagents/Oh My Pi | Profile、上下文选择、输出与并发机制，底层依旧原生Child；具体源码核实和适配排除原因见 runtime.md |
| OpenClaw进程、Workspace、科研谱系 | 保留当前独立Worker/Registry；补充实际进程身份、预执行内容指纹、重投递、受控挂载和回执。具体来源与实现方式见 execution-scientific.md |
| 科研Skills | 只导入核实来源/许可证的实质内容和适用脚本，逐项记录于 skills/SOURCES.md 和 memory-skills.md；未取得的来源不列已迁移 |
| 原EvoPilot旧LangGraph源码 | 当前Git历史只有本地3个初始提交，无旧版实现可直接搬迁；TaskContract/科研状态及Ledger按本轮已知设计进行领域实现，不声称复制了未见源码 |

Deep Agents/Pydantic AI/xiaoO/DSH/GSD/OpenHands 为方案提供候选机制和边界。未实际取得并移入的源码不归为Source Porting；未引入这些项目的完整运行时。完整迁移证据、来源失败及许可约束必须保留在各职责文档，不以此表替代实际证据。

## 验证策略

遵从用户优先完成开发的要求：类型/生产构建、代表性Context/Memory/审批/计算与恢复回归；本轮不做重复全量Benchmark、消融或逐科研方法的复杂科学评估。Fixture/native工程验证与真实模型科研验证分别记录。不存在凭证或Linux实际运行条件的项目保持未实测。

## 核心 Harness 最终优化（2026-12-02）

本次方案基线为 `0962fbf`，延续上表历史证据，具体新增来源核查分别记录于 `core-context.md`、`core-memory.md`、`core-subagent.md`（随对应实现交付），不能以此前机制适配账本代替本次验收。Pi 系列继续固定实际安装的 1.7.0。

主线程核查了已安装包的 `harness/types.d.ts`、`harness/compaction.d.ts`、`codemode/codemode.d.ts` 及嵌入 TypeScript 源码的 source maps。原生 `GenerationTask.beforeRequest` 可修改单次请求消息投影；`CompactionTask.beforeCompact` 只能继续原生流程、拒绝压缩或替换完整 summary，没有追加 summary instructions/afterCompact hook。不得将自写简短 summary 冒充原生压缩，或把 SQLite checkpoint 称为长期记忆提取。

`tests/core-codemode-recovery.test.ts` 实际使用原生 Harness、QuickJS、持久化嵌套工具结果与 Job 信号等待，验证安全中断边界后的确定性重放复用。没有新增 Agent scheduler、替代 Compaction 引擎或 VM 内存快照。
