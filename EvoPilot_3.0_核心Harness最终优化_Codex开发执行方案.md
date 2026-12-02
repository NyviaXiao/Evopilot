# EvoPilot 3.0｜核心 Harness 最终优化开发执行方案


## 1. 任务、项目基线与开发目标

你作为主开发 Codex（优先使用 6.1 Sol 高，以实际可用模型为准），负责 EvoPilot 3.0 的核心 Harness 最终优化。项目仓库为 https://github.com/NyviaXiao/Evopilot.git 。此前静态源码审阅固定基线为 `0962fbfca4e12fa353d1402f4b9478df25694357`（简称 `0962fbf`），其前一版基线为 `3f84f76a05c5dfc183a44d0fe5cbbcd1f1697577`。审阅基线不代表你开始执行时的最新 HEAD；首先检查当前分支、HEAD、工作树、已完成的后续修改与未提交用户变更，基于实际代码开展增量优化，不要将代码重置到旧提交。

EvoPilot 的产品定位是 **Customized Population Genetics Research Agent Harness**：面向群体遗传学开放式科研问题，像成熟 Coding Agent 一样自主理解问题、发现专业知识、查阅文献、探索数据、编写代码、执行软件、检查结果、调整方案并完成科研交付。Pi Durable 提供统一的通用 Agent Runtime；EvoPilot 通过成熟开源能力迁移及科研领域扩展形成自己的 Harness。不是简单框架套壳，也不以固定 Research / Evidence / Review 流水线限制 Agent。

前两轮重构已经建立 Pi Durable、原生高级工具、科研业务服务、独立计算、Web 工作空间以及 Context、Memory、Subagent 的基础实现。本轮不是第三次整体架构重构。目标是使已存在的核心机制达到更成熟的工程状态，完成真实的运行闭环，修复已经识别的缺陷，并将架构基本定型。

**本轮重点为 Context Engineering、Memory System、Subagent System 三个系统，辅以必要 Runtime/Extension 组织、原生能力回归、科研业务协作和真实 Web 集成。** 不追求更多目录、类、抽象、功能数量或代码行数；也不能以最少代码为由将已经确定的成熟能力降级为占位接口、简单 CRUD 或字符串拼接。

本次基于历史源码静态审阅形成计划，尚未独立运行最新测试、真实 LLM、真实 Linux 科研服务器；执行时必须核对实际代码及验证条件，不把历史报告、规划目标或测试模型运行当作独立验收成果。上游具体 API、许可、依赖及源码入口需要按固定版本检查；不得假定上游 main 的所有新能力均已存在于当前依赖中。

## 2. 现有实现与本轮范围冻结

| 模块 | 审阅基线中的状态 | 本轮处理 |
|---|---|---|
| Pi Durable Kernel / Pi AI | 已真实接入，依赖 1.7.0 | 保留；核对原生接口，补必要回归 |
| Conversation / Checkpoint / Task / Parking / Signal | 已接入 | 保留，不开发第二套运行时 |
| Code Mode / Tool Search / Deferred Tools | 已真实接入 QuickJS 和原生 Tool Search | 保留，补重放及权限验证 |
| Documents / ResearchStateDoc | 已接入 | 可选科研工作笔记，不强制自动同步 |
| Capability / Skills Loader | 已有标准加载、项目级/全局发现及渐进式访问 | 本轮架构基本完成 |
| Software Discovery | 已有 inspect_environment 与 Shell | 不独立开发，不强制绑定 Skill 与软件依赖 |
| Context | 已有分层、预算、资源引用、结果卸载 | P0 深化，解决预算/裁剪/引用/生命周期缺口 |
| Memory | 已有 Markdown、FTS5、向量、RRF、索引及更新接口 | P0 修复检索和更新闭环；完善 Flush 和索引效率 |
| Subagent | 已有原生 Child、Profile、Fresh/Selective/Fork、并行和后台 | P0 补齐后台结果收取、Context Policy、权限和恢复 |
| Python / R / Shell / REPL | 原生 Coding Tools 与 Python Kernel | 保留，回归现有功能，不再扩展通用编程工具集 |
| Scientific Execution | Detached Worker、Job Registry、Receipt、Outbox、执行环境、审批和 Signal | 保留现有架构，修实际缺陷及接口联动 |
| Scientific Services | Dataset、Inspector、Artifact、Evidence、Provenance、Validator | 保留；补 Context/Subagent/自主编程/Web 所需协作 |
| Scientific Skills | 审阅时 12 个 Skill，部分有实际脚本 | **本轮视为架构基本完成**，领域内容扩充后置 |
| Runtime / Extensions | 已有原生扩展及生命周期 Hook，但 runtime.ts 职责集中 | 按真实职责拆分，不引入第二套插件运行时 |
| Web / Fastify / SSE | 已有真实工作空间及 Harness 面板 | 补本轮功能联动、事件与历史查询 |
| Benchmark | 工程测试及 opt-in live acceptance 入口 | 补代表性真实工程行为测试；真实科研验证按条件单独报告 |

不再要求：独立 Software Discovery System、Skill 与软件复杂依赖数据库、Capability Router Agent、独立 Research Task Engine、TaskContract 管理器、Research State 全量自动同步、第二套 Message/Session/Checkpoint/Compaction/Middleware/子任务调度系统、独立 Snapshot Storage、复杂虚拟文件系统、全自动记忆进化、知识图谱、Dreaming、独立 Memory Agent、独立向量数据库、完整 OpenClaw Gateway、完整 Oh My Pi Coding Agent、LangGraph、Temporal、SLURM、强制 Snakemake/Nextflow、微服务化及无必要消息中间件。

Skills 架构验收与科研领域内容验收分开。不能因为缺少全部科研软件及脚本而阻塞本轮 Harness 优化，也不能把仅有架构支持的科学方法称为已经真实实现和验证。当前实际存在的 Skill、脚本与参考资源保留，未迁入的内容列为后续扩展。不要伪造占位脚本或预计算结果来满足功能数量。

## 3. 最终架构与职责边界

```text
Application Layer
  React / Fastify / REST API / SSE
        |
Application Runtime
  Configuration / Runtime Assembly / Session Binding / Event Projection
        |
EvoPilot Customized Harness
  Context Engineering | Memory | Subagent
  Capability | optional Research State | Policy / Approval | Scientific Tools
        |
  Pi Native Extensions / Hooks / Wraps / Sections / Tasks
        |
Pi Durable Kernel (唯一 Agent Runtime)
  Agent Loop / Conversation / Model / Checkpoint / Replay / Compaction
  Code Mode / Tool Search / Documents / Child Conversation / Task / Signal
        |
Scientific Skills + Scientific Services
  SKILL.md / scripts / references / optional workflow
  Dataset / Evidence / Artifact / Receipt / Provenance / Validation
        |
Scientific Execution Backend
  Workspace / Execution Environment / Python REPL / Shell / Jobs
  独立科研进程 / GNU Parallel / Python / R / 科研软件
```

上图表示逻辑职责，不是强制调用顺序，不表示每个方框必须部署独立服务。Skills 提供模型可理解的知识及可选程序；Extensions 将能力接入原生 Runtime；Hook 在原生生命周期中介入；Wrap 包装工具或 Section；Middleware 是利用 Hook/Wrap 实现的处理逻辑，而不是独立引擎；Service 承担科研业务操作；Backend 执行真实程序并落实资源与安全边界。

Pi Durable 是 Agent Conversation、原生 Task、Checkpoint、Replay、Child Conversation 与 Compaction 的权威来源。Scientific Execution 只管理真实外部计算进程及科研环境，不重复实现 Agent 持久化。业务 Registry 记录 Job、Dataset、Artifact、Evidence 等真实事实；Memory 保存可复用经验；ResearchStateDoc 保存可选工作状态。不得为同一信息建立两份互相竞争的权威记录。

## 4. 源码核查与成熟开源能力迁移规则（Phase 0）

本轮集中研究已经确定的开源来源，不再无期限扫描大量框架。优先检查现有 `docs/upstream/SOURCE_MIGRATION.md`、`runtime.md`、`memory-skills.md`、`science.md`、`execution-scientific.md` 等记录，以及实际依赖的源码、类型、测试。补充记录，不要覆盖已有有效来源证明。

| 来源 | 本轮实际研究与采用方向 | 不采用内容及理由 |
|---|---|---|
| [Pi Durable](https://github.com/earendil-works/pi/tree/main/packages/durable) | 1.7.0 的 Generation/Compaction Hook、原生消息投影或 Section、Token/Usage、Task/Submission/Signal/Child、Code Mode/Tool Search、原生历史与恢复 | 不重写 Agent Loop、持久化、消息、压缩与调度 |
| [Oh My Pi](https://github.com/can1357/oh-my-pi) | Tool Result Pruning、过时文件读取裁剪、长 Turn 安全边界维护、资源引用、文件跟踪、缓存友好策略、Subagent Prompt/并发/结果组织 | 不迁移完整 Compaction/Session/Coding Agent；不引入无关 LSP 或语言 Kernel |
| [pi-condense](https://github.com/jjuraszek/pi-condense) | 历史工具输出裁剪、保留原始历史、按需读取 | 作为补充参考，不同时叠加第二套压缩组件 |
| [OpenClaw](https://github.com/openclaw/openclaw) | Memory Core 的查询处理、关键词放宽、候选排序、分块/向量复用、增量索引、Memory Flush、记忆作用域及更新 | 不迁入 Gateway、Dreaming、个人主动行为系统或全套独立 Agent |
| [pi-subagents](https://github.com/nicobailon/pi-subagents) | Fresh/Fork、Profile、上下文选择、后台委派、查询/等待/结果收取及产物交付 | 不迁入 Classic Pi 独立 Session 或子进程调度机制 |
| [Deep Agents](https://github.com/langchain-ai/deepagents) | Tool Result Offloading、按需读取、子任务上下文隔离、Middleware 处理边界；优先考虑其 TS 实现 | 不引入 LangChain/LangGraph Runtime |
| [xiaoO](https://gitcode.com/openeuler/xiaoO) | Runtime Factory、Session Binding、Backend 职责分离与组织 | 不移植完整 Rust Runtime |
| [DSH](https://github.com/deepseek-ai/deepseek-harness) | 配置驱动装配、Extension 生命周期、能力组织 | 不引入完整 Cordis 或第二套插件内核 |
| Classic Pi / Pydantic AI Harness | 保留已经采用的 Skills Loader/资源发现、Capability/按需工具组合思想 | 不再构建第二套 Code Mode、Tool Search、Session 或 Skill Router |
| 原 EvoPilot | 保留科研 ContextBuilder、PromptSpec、必要科研资源与 Receipt/Evidence/Ledger、评测设计 | 不恢复固定多 Agent Workflow 或强制 Research Task Engine |

此前采用或参考的 GSD、OpenHands、Codex、Claude Code、eve、bioSkills、ClawBio、BioMate-KB、Golden2002、原 Sprime-workflow 等来源继续保留在原迁移记录及现有实现中；本轮不要求再次全面研究或迁移这些项目。后续领域能力扩充不阻塞本轮。

对每一项新增迁移能力，更新 SOURCE_MIGRATION 或等价记录，明确：上游仓库与固定 commit/tag、实际源码路径、机制及依赖、许可证、可以直接复用的代码、需要适配的原生 API、明确排除的功能及原因、目标文件、具体调用链、测试证据。引用上游代码时保留必要许可和版权。上游入口变化、网络阻塞、许可不明、依赖耦合都应如实报告。不能假装直接移植源码，不能仅阅读 README 后写一个低配实现就宣称已迁移。

采用顺序：原生依赖 → 原生 Extension → 许可允许且适配成本合理的成熟源码移植 → 机制适配 → 科研领域必要自研。现有正确实现无需为了增加迁移比例而重写。非必要不修改 Pi 核心；若原生安全扩展点确实不足，明确必要性、候选 patch、影响的 replay/持久化语义及回归要求后再实施针对性修改，不默认升级或 fork 整个 Monorepo。锁定实际可用版本，验证真实导出接口及兼容性。

## 5. Context Engineering：本轮核心 P0

### 5.1 基线问题与目标

重点检查审阅时的 `agent/context.ts`、`agent/runtime.ts`、`agent/tool-results.ts` 及相关测试。基线中 `context.ts` 约第33–52行以 JSON 字符长度/4 估算 Token，按预算选择资源时 HOT 也可能直接被省略；`runtime.ts` 约166–225行的 ContextProjection 对 Artifact 等资源采用较粗略的优先级；约768–810行的资源解析尚缺完整 dataset/evidence 与模型侧统一入口；约893–904行的显式 compact 接口只做索引 sync/flush 后调用原生 compact，未证明自动压缩具备同等科研维护策略。行号是审阅定位，不是当前代码必须一致的约束。

目标不是重写 Pi 对话上下文，而是组合以下机制：

```text
Pi Native Messages / Tool Calls / Compaction Summary / Session / Fork
                           +
Research Context (Skills / Memory / Dataset / Evidence / Job / Artifact)
                           |
Context Sources + Context Policy + Resource Selection
                           |
Context Projection + Token Budget (HOT/WARM/RETRIEVED/COLD)
                           |
Native Prompt Sections + Active Tools + Native Messages
                           |
LLM / Tools
                           |
Offloading / Selective Pruning / Resource Tracking
                           |
按需 Native Compaction / Reset + 科研资源重新选择
```

### 5.2 Token Estimation 与 Budget（P0）

优先核查 Pi 1.7.0 已有模型窗口、估算、Usage 与 Generation 请求构造能力，在原生机制上实现预算；不为每个 Provider 自研 Tokenizer。当前字数/4 仅为粗略估算，对中文、JSON、科研术语可能偏差较大。若原生仅提供近似估算，明确估算限制、保守余量和使用实际 Usage 校准方式，不宣称精确 Token 数。

预算应包含真实的原生消息（含有效压缩摘要）、当前激活 Tool Schema、完整渲染 Prompt Sections（包括标题、分隔符、资源引用、omitted 信息等）、基础指令、必要模型输出/推理预留与 Provider 限制。避免同一内容重复扣除；不能只按原始资源文本长度算预算，再追加不受限制的说明。

```text
ResearchBudget = max(0,
    ModelWindow - NativeMessages - ActiveToolSchemas
    - BasePrompt - OutputReserve - OtherRequiredOverhead)
```

保留 HOT/WARM/RETRIEVED/COLD 分层，但仅作为科研资源的选择策略，不建立四套物理存储，也不接管原生消息历史：

| 层级 | 内容 | 策略 |
|---|---|---|
| HOT | 当前目标、有效的已确认科学约束、必要项目规则、当前任务相关活跃计算 | 保留必要紧凑表示；不静默丢失关键约束 |
| WARM | 相关近期决策、当前计算所需数据/产物引用 | 按任务相关性与预算选择 |
| RETRIEVED | 相关 Skill、Memory、Evidence | 按需发现、召回、披露 |
| COLD | 原始大型数据、历史日志、完整论文、旧产物 | 默认引用；由工具按需读取 |

预算不足先缩减低优先级资料，保留关键事实及引用；需要时利用原生 Compaction。若必须保留的内容仍无法容纳，明确容量不足，不伪造可用的上下文。科研约束应优先从实际对话、有效原生摘要及已有状态中取得，不强制复制全部内容到 ResearchStateDoc。

测试：中英文及复杂 Schema 的预算样例；渲染后预算包含额外开销；超小预算下关键约束不被静默删掉；激活 Deferred Tool 后预算变化；可用 Provider Usage 时记录估算偏差。测试结果区分估算值与实际 Usage。

### 5.3 Context Projection 与资源选择（P0）

在现有 ContextBuilder 上增加真实任务相关性。优先利用 Conversation/当前委派任务、当前项目、显式引用、计算依赖、已有元信息、相关记忆及轻量关键词匹配，不新增 Context Router Agent 或整套科研 RAG。Artifact、Job 等不能统一优先级并无差别注入；旧 PCA 结果不应挤占当前 BMM 拟合任务的预算。

| 科研任务示例 | 优先信息 |
|---|---|
| PCA | 群体结构 Skill、实际基因型数据、样本元数据、当前 Job |
| GMM/BMM | 当前候选片段统计、模型相关经验、拟合产物 |
| qpAdm | 群体标签、参考群体、方法证据及相关约束 |
| 独立审查 | 被委派的结果、方法、执行证据；避免无关父会话判断 |

项目级资源仍可共享，但共享不等于默认全量注入。Main Agent 与 Child Agent 共用 ContextBuilder，按本轮第7章的 Context Policy 选择允许且相关的信息。提供真实 selected/omitted 资源及原因以支持调试，不为纯展示生成虚构 Context 记录。

### 5.4 Resource Reference 闭环（P0）

在已有 `readResource()`、资源解析、Job/Dataset/Artifact/Evidence/Memory/Skills 服务基础上，补齐统一内部资源引用及模型读取入口。目标资源形态：

```text
skill://...
memory://...
dataset://...
artifact://...
evidence://...
job://...
tool-result://...
research-state://...
```

具体 URI 格式兼容当前有效标识，不要求迁移所有旧记录。资源引用是内部标识，不等于直接暴露宿主绝对路径。解析必须使用项目及实际资源身份、版本/必要 provenance、权限、有限分页或范围读取。对于大型二进制数据，返回描述/访问路径/实际可用统计工具，不强制文本化整个文件；对于日志、论文、表格及 offloaded result，可提供按需分段读取。

通过原生 Extension 注册可发现的模型工具（如 `read_resource`，或统一已有工具的读取协议）；不能只提供 Web API 而模型无法读取自己接收到的引用。模型侧、API 和 Subagent 使用同一解析机制与相应权限策略。

示例（仅说明接口语义，非要求硬编码字段）：

```json
{
  "resource": "artifact://pca-result",
  "format": "TSV",
  "rows": 1200,
  "preview": "sample_id, population, PC1, PC2...",
  "validation": "file_integrity_passed"
}
```

保留现有完整输出文件、版本及必要引用，不用固定字符截断丢弃原始结果。参考 Oh My Pi 资源引用及 Deep Agents 的 Offloading，复用已有科研 Registry，不自研通用虚拟文件系统。

测试：真实 Dataset/Evidence/Artifact/Job/Tool Result 引用解析，模型能够按需读取；无权项目/子任务资源被拒绝；分页范围正确；重启后引用仍有效；超长输出完整内容可重新取得。

### 5.5 Tool Result Pruning（P0）

区别四个机制：Offloading 将大型输出保存到外部资源；Pruning 裁剪已无必要的旧模型可见工具结果；Compaction 由 Pi 原生压缩较早历史；Reset 重建当前工作上下文。禁止将四者混为一个截断函数。

优先研究 Oh My Pi 的过时读取结果识别、工具结果裁剪、缓存及文件追踪策略，补充参考 pi-condense。先核对固定 Pi Durable 版本是否有安全的模型请求投影/消息变换/原生 Hook；在支持的安全边界接入，不直接破坏持久化 Transcript、工具调用与结果配对或 Code Mode Replay 日志。若 1.7.0 缺少适配接口，研究最小上游兼容方案或必要 patch，记录实际能力边界，不用假实现冒充已经完成。

| 历史结果 | 建议策略 |
|---|---|
| 同一文件多次读取且旧版本确已被替代 | 当前有效内容优先；旧内容保留历史及引用 |
| 相同 Job 的重复状态查询 | 保留最新有效状态及科研所需状态转换 |
| 重复环境检查 | 仅对确认仍有效的相同环境结果去重 |
| 大型数据输出 | 保留可追溯摘要与完整资源引用 |
| 已被解决的重复调试输出 | 在可判断安全时裁剪 |
| 不同输入/参数/文件版本的独立比较实验 | 不按 Tool 名称机械去重 |
| 未处理的工具结果、重要科学约束、用户确认、关键异常 | 保留 |

文件追踪优先利用 Workspace、原生工具记录、Job、Receipt 与 Artifact，不新建科研文件追踪数据库。必要时生成紧凑的有效文件/资源引用。裁剪仅改变下一次模型可见投影，不删除原始权威 Conversation 或科研数据。保留 Tool Call/Result 关联和合法模型消息结构；裁剪已提交的展示数据不能导致副作用重新执行。

验收必须检查真正发给模型的内容差异、原始历史仍可读取、必要旧版本比较结果不丢失、复合工具调用/重放不被破坏，以及长 Turn 内可在安全边界维护上下文。不能仅新增一个从未进入模型请求的 prune 函数。

### 5.6 Compaction / Reset 生命周期（P0；Memory Flush 增强 P1）

Pi Durable 已具备原生 Compaction，不重写 Compaction Engine，不再开发 Mid-turn Scheduler。核实 1.7.0 原生自动/手动压缩、Generation 过程中超限处理、CompactionTask.beforeCompact 等实际接口及 replay/事务语义。Oh My Pi 的中途维护和文件跟踪仅在原生存在明确缺口时迁移其策略。

最终流程：

```text
原生安全触发边界（自动 / 手动）
    -> 保留必要科研约束、相关资源引用、有效文件和未完成事项
    -> 必要时 Memory Flush（不是 SQLite flush；只保留真正值得长期保存的信息）
    -> Pi Native Compaction / Reset（原生摘要与历史）
    -> 下一次 ContextBuilder 按实际任务及 Context Policy 重建科研上下文
    -> Agent 继续操作真实数据、计算及产物
```

如原生摘要已充分保留某些信息，直接复用。科研业务事实继续由真实业务服务提供；不要复制全部原生历史或创建第二套 Snapshot Storage。保留可选 ResearchStateDoc 或按需生成的工作摘要即可。关键科研状态应来自确认和实际事件，而不是压缩时猜测事实。

自动与手动 Compaction 使用一致的必要维护策略；手动 UI 接口中的 `store.sync()/flush()` 不等于自动 Hook 已接线。Memory Flush 需要实际原生扩展点支持，可按需保存有价值信息，不要求每次调用额外 LLM；若会触发递归 Compaction、破坏持久化或无法在安全边界实现，应遵循原生支持方式并报告明确限制。所有写记忆操作遵守作用域和幂等/重放语义。

验证：制造较长上下文或使用原生测试阈值，真实触发自动及手动压缩；确认必要科学约束及资源引用仍可获取、任务能够继续、原始历史仍可查询；Reset 后重新选择上下文；检查原生 Hook 的实际调用记录。不得以单测调用自定义 compact 函数代替完整调用链。

### 5.7 Prompt Sections 与缓存稳定性（P1）

恢复清晰模块化 PromptSpec，但采用 Pi 原生 Sections，不引入另一套 Prompt Runtime。建议逻辑内容：Identity、Scientific Instructions、Project Rules/AGENTS.md、Available Capabilities、Current Research Context、Relevant Memory、Active Jobs、Dataset/Evidence/Artifact References。稳定身份及规则保持稳定，动态信息按实际变化和任务相关性更新；避免无意义时间戳、全量项目列表及每次重新拼接重复内容。

参考 Pi 与 Oh My Pi 的缓存友好组织方式，保留原生 Provider Cache 语义。缓存命中收益依赖实际 Provider 及 Usage，必须区分结构优化与实测收益，不虚报节约 Token 或命中率。

## 6. Memory System：检索修复与生命周期深化

### 6.1 保留基础架构，不重新开发 Memory Engine

当前 `agent/memory.ts` 已有真实 Markdown Store、分块、SQLite FTS5/trigram、BM25、可配置 Embedding、向量存储、Cosine Similarity、RRF、来源与行号、scope filter、增量索引基础、upsert/delete。保留现有正确实现。优先参考 OpenClaw Memory Core 中已经成熟的查询处理、记忆检索、索引同步及分块复用实现，不自行发明新的排序算法，不引入独立向量数据库。未配置 Embedding 时纯关键词检索必须完整可用。

```text
用户明确保存 / 有价值的科研经验 / 必要压缩前提取
    -> Memory Curation（筛选、去重、更新、来源）
    -> Markdown Memory Store（权威数据）
    -> Chunking + Incremental Index（派生数据）
    -> FTS5/BM25 + 可选 Embedding/Cosine
    -> Scope Filter + Lexical/Vector Ranking + RRF
    -> Main Agent / Subagent ContextBuilder 按策略召回
```

### 6.2 修复明确的关键词召回问题（P0）

基线 `agent/memory.ts` 约126–140行的 queryTerms() 将所有查询词/trigram 以 AND 拼接；长自然语言问题或中英文混合科研查询容易因非信息词或某个未匹配词导致零召回。ContextBuilder 又可能直接用完整用户问题检索，放大该问题。

参考 OpenClaw 的实际查询规范化、关键词处理和条件放宽机制，优先复用适合当前 SQLite/分词配置的实现。不要无条件把 AND 改成 OR，也不要为解决此问题默认增加一次 LLM Query Rewrite。先处理查询规范化、重复词、常见非信息词及适合中英文的术语处理；严格检索优先，召回不足时放宽至部分词匹配，结合 BM25 保留相关性排序。严格检索结果与放宽结果应明确排名及去重策略，不让放宽结果无意义地淹没高相关候选。查询条件、实际 SQLite FTS tokenizer 和输入长度必须相互兼容。对科研缩写、软件名称、群体名、中文术语特别检查，不将重要科学标识误当作停用词。

期望链路：Query Normalization -> Strict Lexical Retrieval -> 按有效候选数量放宽匹配 -> Lexical Ranking -> 可选 Vector Retrieval -> RRF。避免在没有向量模型时依赖语义检索掩盖关键词错误。

### 6.3 修复短词匹配后被错误过滤及候选合并（P0）

基线 `agent/memory.ts` 约379–434行：trigram 对短于三个字符的查询使用 LIKE；LIKE 候选不具有 FTS rank，而后续 keywordRanking 只接受有 rank 的行，且最终过滤 score > 0。默认纯关键词模式下，真实匹配的 LD、QC、K8、群体、渗入等短词可能完全被过滤。同时 `[...new Map(rows.map(...))]` 一类按后值覆盖去重的逻辑，可能使同一候选原有的 BM25 rank 被后加入的 LIKE 行覆盖。

修复要求：

- FTS 与 LIKE 均进入统一 Lexical Candidates；所有合格关键词候选获得合法的 lexical rank。
- FTS 候选使用实际 BM25 排名，短词候选根据匹配程度、命中次数或经核查的成熟轻量规则产生确定性排名；不要把不同量纲原始分数直接无依据相加。
- 按稳定 chunk ID 去重，合并来源及排名信息，不能覆盖有效 BM25 rank。
- 保留 RRF 或已有经过验证的融合方式；无向量时 lexical 排名独立生效；有向量时正确融合，不重复计数。
- 对空查询、通配符/引号等用户输入及项目/scope 限制在真实检索边界正确处理；不要将 LIKE 通配符误作用户输入的普通字符。
- 只在真实缺陷及必要边界添加代码，不重写整个 Memory Engine。

回归用例至少覆盖：`LD`、`QC`、`K8`、`群体`、`渗入`、`BMM 模型`、长句（例如“我们之前在柬埔寨群体中进行混合模型分析使用了什么方法”）、同一 chunk 同时命中 FTS/LIKE、严格查询无结果但放宽后有效、完全无关查询、作用域过滤、纯关键词及 Hybrid 模式。使用确定性小型记忆样本验证候选与排序，不能只检查 SQL 返回行数或最终非空。Hybrid 测试可使用明确标识的确定性 embedding fixture，真实 Provider 测试单独报告。

### 6.4 Memory Curation：让 Agent 能够管理记忆（P0）

Memory Curation 是筛选、提取、去重、更新、冲突处理及来源记录，不是把所有聊天记录持续追加到 MEMORY.md，也不是新建复杂 Memory Agent。当前底层已有 upsert/delete，模型主要使用 save_memory(content) 追加，优先暴露现有稳定 ID 及更新能力。

提供可实际调用的 search/get/save/update/delete 语义（名称沿用既有工具，或以统一 Action 组织，不要求机械新增五个工具）。通过现有 MemoryStore 实现：检索得到稳定 ID、scope、来源、必要行号和适用范围；新增记忆保留来源；更新明确对应的记忆；删除仅在授权范围内进行；重复操作可识别，不产生无意义重复条目。不要自动删除所有语义相似内容；不同实验的不同参数可能同时正确。用户明确纠正、特定实验参数更新与可复用经验，应根据适用项目/任务/时间处理，不把暂时科学假设写成全局事实。

例：某实验过去使用 score >= 150000，后来当前项目改为 160000。保留必要历史及实验范围，当前有效信息可以明确标记，不应让两条不加区分的记忆随机影响后续分析。实际 Job 参数、产物、证据及科研结论继续从 Registry/Report/Conversation 取得，记忆不能替代权威科研记录。

### 6.5 Scope Filter 与共享边界（P0 配合 Subagent；User/Session 扩展按需）

保留已有项目隔离及 SQL scope 条件（`WHERE c.scope IN (...)` 等）。不要重新设计复杂权限体系。初期 Project Memory 是主要来源；User Scope 只保存明确允许跨项目共享的信息；Session Scope 按需要使用。未实际支持的跨项目共享机制可以保留接口或延期，不假称已经完整实现 User Memory。不同项目的参数和研究经验默认不混入。

Subagent 的 Memory 读取必须服从自身 Profile/Context Policy。区分自动注入与工具可访问的范围：默认不自动注入不意味着绝对禁止检索；如任务要求盲审，应同时限制相关资源读取能力。Scope 限制不仅用于 ContextBuilder，也用于显式 Memory 工具和 Code Mode 嵌套调用。实际作用域由父级授权及服务边界决定，不能由模型任意扩大。

### 6.6 Memory Flush 与生命周期（P1）

参考 OpenClaw 的 Pre-compaction Memory Flush。明确区别：SQLite WAL checkpoint/flush/index sync 只是存储维护；Memory Flush 是识别并保存尚未登记、值得长期保留的信息。不能将前者冒充后者。

通过 Pi 固定版本实际支持的生命周期机制，在用户明确保存、重要可复用科研经验、需要保留的任务结束信息、必要压缩前进行记忆提取。优先使用模型已有记忆工具、原生安全扩展点和最小必要提示；只有确实需要时才进行额外模型提取，不要求每轮调用一个 LLM。自动及手动 Compaction 的必要协作参照第5.6节，避免递归触发、重复写入和无授权跨 scope 更新。保存失败应呈现真实状态，不吞异常，也不让派生记忆失败导致已经持久化的科学计算事实丢失。

验收：在明确有值得保存的测试场景中通过真实调用链形成记忆并在后续会话召回；无必要信息时不产生大量垃圾记忆；自动/手动生命周期行为可观察；项目事实与临时 Job 状态不会被批量复制到记忆中。

### 6.7 分块、索引与 Embedding 效率（P1）

当前基线的 `sync()` 遍历记忆文件，内容变化后 indexFile() 可能重算该文件全部分块向量，向量候选也可能全量扫描。现有小项目可运行，不需要为了规模而立即引入新数据库。优先检查 OpenClaw 的实际文件变更检测、分块哈希、Embedding cache/复用及增量索引源码，选择性迁移适合当前实现的逻辑。

要求：新增只处理新增内容；修改尽可能复用未变化 chunk 的向量与索引（行号/来源等变化需要正确更新）；删除同步移除对应索引；同内容和同 Provider/模型/版本/维度的有效向量可复用；模型发生变化必须正确失效，不能混用不兼容向量；未配置 Embedding 仍可独立运行关键词检索。考虑实际 API 调用及并发限制，不一次性无界请求所有分块。利用已有事务及 Markdown 权威文件，索引可重建。不要求实现独立分布式 Embedding Cache。

当前配置若只支持 OpenAI Provider，可在既有 Provider 接口上支持实际需要的兼容服务及配置，不强制本地模型、不强制使用 OpenAI、不为每个平台开发一套 Engine。凭证不得写入仓库、日志或 Prompt。

测试：计数型 fixture 验证重复查询或未变化分块不重新请求 embedding；局部修改、删除、模型切换、重新打开索引后行为正确；不伪造真实外部模型召回效果。

## 7. Subagent System：原生 Child 之上的动态委派闭环（P0）

### 7.1 保留原生运行底座与现有正确实现

现有 `agent/subagents.ts`、`agent/runtime.ts` 已有 YAML Profile、Foreground/Background、并行委派、Fresh/Selective/Fork、原生 Child Conversation、部分工作空间隔离、结构化输出及持久化父子关系。继续利用 Pi Durable 的 Child Conversation、Task、Submission、Parking/Signal、fork、history。不要迁入 Classic Pi 独立子会话 Runtime，不创建第二套 Scheduler/队列或子任务数据库。上层委派机制重点参考 pi-subagents 与 Oh My Pi，Deep Agents 作为隔离/结果投影的补充。

```text
Main Agent
    -> Delegation（Profile / Task / Context Policy / Capabilities / Workspace）
    -> Pi Native Child Conversation（Fresh / Selective / Fork）
    -> 独立推理与工具调用；前台、并行或后台运行
    -> 原生状态 / Submission / Signal / Result Collection
    -> 精简结构化结果 + Evidence / Artifact References
    -> Main Agent 综合、继续分析
```

### 7.2 补齐后台任务查询、等待、结果及取消（P0）

基线 `agent/runtime.ts` 约623–624行只对 foreground 配置 owner Task 的 notify；约661–683行的模型侧 Subagent Extension 主要提供委派工具。应用/API 可以查询不等于主 Agent 能够主动收取后台结果。检查当前是否已经修复，否则补齐以下真实操作：

| 操作 | 功能 |
|---|---|
| launch / delegate | 按 Profile 及授权创建、提交子任务，返回稳定子任务身份 |
| list | 查询当前父会话有权访问的子任务及状态 |
| get | 获取指定任务状态、完成结果及相关引用 |
| wait | 等待一个或必要多个子任务；利用 Pi 原生停车及 Signal |
| cancel | 通过原生可用机制取消授权子任务并查询真实终态 |

可组织成一个带 Action 的原生 Tool 或沿用多个现有 Tool。模型应能发现并调用这些操作，不只新增 Web/API。后台 launch 返回后，父 Agent 可继续独立工作；需要结果时使用 wait；已完成的任务应立即返回持久化结果，不丢失完成先于等待的事件；中断后仍可关联既有子任务。Foreground 可沿用原生任务归属/等待；Background 不应要求父 Task 始终活跃。不要靠 LLM 高频轮询，不承诺原生不支持的主动唤醒机制，不重建调度器。取消的实际语义（子会话、提交、运行中任务、独立科研 Job）应明确，不把取消 Child Conversation 等同于任意外部科研进程已终止。

### 7.3 Context Isolation：共用 ContextBuilder，按子会话策略投影（P0）

当前会话创建阶段已有 `selectSubagentResearchState(...)`，但所有 Child 可能仍装配通用 `contextExtension`，后续模型请求重新加载整个项目的 Memory、Skill、Job、Artifact 等。因此会话历史隔离不代表自动科研信息隔离。不要只在创建时选择几个字段，必须使每次 Context Projection 及恢复后都遵守对应子会话策略。

采用以下三种历史/初始信息模式：

| 信息 | Fresh | Selective | Fork |
|---|---|---|---|
| 父会话历史 | 不继承 | 不直接继承 | 原生指定节点的分支 |
| 委派任务、Profile、必要安全/项目规则 | 注入 | 注入 | 注入 |
| 科研目标及假设 | 仅显式任务提供内容；盲审不带父结论 | 选取与任务相关的目标、约束 | 随合法历史及相关状态继承 |
| Memory | 默认不自动注入；按授权主动读取 | 按任务及允许 scope 召回 | 相关记忆，仍受 Profile 限制 |
| Dataset / Evidence / Artifact / Job | 明确必要引用 | 选择性资源引用 | 相关资源引用 |
| Tools / Workspace | Profile 与父级授权决定 | 同左 | 同左，不因 Fork 自动扩大权限 |
| 后续对话 | 独立 | 独立 | 独立分支 |

参照 pi-subagents 的 Fresh/Fork/profile/工具选择与 Oh My Pi 的子任务 Prompt 装配。现有 ContextBuilder 增加明确 Context Policy 入参，按真实 conversation ID 和持久化父子关系读取，不仅通过 Project ID 或工作目录推断。示意接口（可适配现有类型，不强制新增单独引擎）：

```typescript
interface ContextPolicy {
  history: 'fresh' | 'selective' | 'fork';
  memory: 'none' | 'relevant' | 'project';
  resourceRefs: string[];
  allowedCapabilities: string[];
  // 实际 Workspace 与读写权限可沿用现有策略字段
}
```

Context Policy 应随子会话可靠持久化（优先原生 Document/已有 SubagentsDoc 及会话配置），恢复后继续生效。`contextProjectionForConversation()` 或实际等价入口应获取有效策略并应用；Main Agent 不受无关子任务的限制，Child 不自动吸入项目全量历史和状态。Context Policy 和 Resource Resolver/Memory Scope 使用统一共享契约。

初始 Profile 继续支持 Literature（Fresh、按需资源、文献工具）、Analysis（Selective、相关记忆、授权分析目录）、Reviewer（Fresh/Selective、必要证据及默认少量记忆、只读能力）。Debugger 仅为未来可扩展示例，不要求新增固定 Agent。Profile 不硬编码固定三阶段 Workflow，仍由主 Agent 自主决定是否委派。

注意：Fresh 并非无任何上下文；必要项目规则、科学任务、权限与安全约束依然有效。Fork 不意味着应复制父 Agent 的全部资源授权。Context Isolation 属于信息选择，真正安全隔离由工具注册、资源服务和执行环境保证。

### 7.4 Tool 权限、Workspace 与模型预算（P0；必要模型预算增强 P1）

复用现有 Profile、原生注册机制与 Execution Environment。Child 只装配父级授权允许的能力，Tool Search 不披露无权工具，Code Mode 的嵌套调用也不能绕过同一权限；未经授权的 Memory、Resource Reader、Dataset、Artifact、Job、文件访问等不能通过另一接口绕过。Reviewer 只读时不能使用 Bash/REPL/间接工具写入；如实际后端不能提供强隔离，应如实限定模式，不承诺安全沙箱。

子任务根据实际任务使用共享只读输入、独立可写输出目录或明确授权共享目录，避免多个子任务覆写同名科研脚本与产物。保留科研谱系中的子会话、父会话、Job、Artifact 等关联。Context Policy 不等于文件系统 ACL；权限落实在实际服务与 Backend 边界。

保留现有并发限制，核对 foreground/background/parallel 统一遵守配额，检查递归深度（如果允许嵌套委派）。优先采用原生模型轮次、Token、Usage、任务取消等可用机制落实必要预算；不建立独立成本计费系统，不假装仅有配置字段就完成实际限制。不要使用大量 LLM 子 Agent 代替 GNU Parallel 的 CPU 并行。

### 7.5 结构化结果与资源交付（P0）

保留当前 Profile 的输出定义，参考 OMP 的 structured subagent/result projection。需要验证必要字段实际类型，不只检查 JSON 存在某个字段；对声明的证据、产物和资源 ID 核对其存在性、项目归属及访问权限。例：

```json
{
  "findings": [],
  "evidence_refs": [],
  "artifact_refs": [],
  "methodological_issues": [],
  "recommendations": []
}
```

不强制所有 Profile 都输出完全相同字段。主 Agent 默认接收紧凑结论、必要方法和引用，不把整个子会话 Transcript 塞进父上下文；需要详细信息时经原生历史/资源工具按需获取。不得把子 Agent 文本宣称的结果当成已经验证的科学事实。

### 7.6 持久化绑定、Fork 及恢复（P0）

重点审查现有 `runtime.ts` 的 `contextFor()`、`projectsByWorkspace`、`watchConversation()`、Child/Fork 创建及持久化关联。基线约460–470行存在根据 workspace 查找 project/session 的回退映射；同一项目多个 Session 共享 Workspace 时可能发生错误绑定。基线约588–629行先创建/登记 Child，再进行 Fork/更新关系，需要核对中断窗口、重复请求、已创建但未关联 Child、配置未恢复等问题。不要假定所有这些问题在最新 HEAD 仍存在，先验证实际实现。

要求通过原生 conversation ID、父子关系、稳定 request/submission ID 和真实持久化绑定恢复；不是依靠临时 Map 或目录作为唯一 Session 身份。保证重复请求不会无必要地产生额外 Child/Fork，恢复后可查询既有后台任务及其结果；核对并发状态和事件。优先用原生事务、Document、Submission 与已有 Registry，避免自研第二套任务管理。

验收：同一项目两 Session 的父子身份正确；Fresh/Selective/Fork 的实际模型请求不同；背景任务启动、父 Agent 继续工作、查询、完成先于等待、持久化等待、结果收取、取消及重启恢复；并行限制生效；无权限 Tool/Search/Code Mode/资源访问被拒绝；Fork 重复提交不产生无意义孤儿；结构化结果引用真实可查。测试使用原生 Harness 的实际执行及可控 fixture，不只测试 ContextPolicy 对象字段。

## 8. Application Runtime、Extension、Hook、Middleware 工程组织

基线 `agent/runtime.ts` 接近千行，已有多个原生 Extension 但装配、会话、上下文、Memory、资源读取、子任务、审批及事件相对集中。参考 xiaoO/DSH 的职责组织，在不改变已正确运行机制的前提下分离真实职责。避免大规模机械搬目录或过早抽象。建议结构（按实际代码调整）：

```text
agent/
  runtime.ts             # 原生 Harness 装配、启动/关闭
  configuration.ts      # 必要配置解析及装配
  session-binding.ts    # 持久化会话关联及查询
  extensions/
    context.ts
    memory.ts
    capability.ts
    subagent.ts
    execution.ts
    scientific.ts
    literature.ts
    policy.ts
    telemetry.ts
  context.ts             # 现有 ContextBuilder 业务逻辑
  memory.ts              # 现有 MemoryStore
  subagents.ts           # 委派/Profile/结果业务逻辑
  skills.ts
  tool-results.ts
  python-repl.ts
```

不要求全部文件存在；保留已有目录命名及合理模块。重点将 `afterTool` 的结果处理/Offloading 与审批 Policy 职责分离，将模型侧 Context/Memory/Subagent 注册逻辑与实际服务实现区分。不要新增只转发一次调用的 Manager、Factory 或 Adapter。只在确实需要装配差异时使用 Factory，Runtime Factory 负责原生能力组装，不构建新 Agent Loop。

| 生命周期 | 责任模块 / 原生接入方式 |
|---|---|
| 初始化 | 配置与 Extension Assembly；原生注册 Tools/Sections/Hooks/Wraps |
| 模型请求准备 | ContextBuilder / Context Section / 原生安全投影 |
| 能力发现 | 原生 Tool Search / Capability / Skill Loader |
| 工具前 | Policy/Approval，必要科研操作授权与资源约束 |
| 工具执行 | 原生 Tools 或 Scientific Services/Backend |
| 工具后 | Receipt、真实产物登记、结果卸载 |
| 上下文维护 | Context Pruning、资源引用、必要预算检查 |
| Compaction 前 | 原生 Hook、科研信息保留、按需 Memory Flush |
| 科研任务完成 | 按需 Memory Curation，不复制真实业务状态 |
| Child 执行 | Subagent Extension / 原生 Child/Task |
| 全过程 | 原生 Usage/事件及应用 Event Projection |

所有 Hook/Wrap/Section 具体签名以固定版本实际导出为准。使用原生 `defineExtension` 等接口，不重新设计独立 Middleware/Extension Runtime。普通读取不必走全部科研 Receipt 流程；真实外部计算操作必须经过实际业务与安全边界。审批继续利用原生停车/Signal，不阻塞内存线程等待用户无限确认。

## 9. 其他模块的最终处理（范围控制及必要协作）

### 9.1 Capability 与 Software Discovery

保留原生 Tool Search、Deferred Tools、Code Mode、Skills Loader、项目级及全局发现和渐进式访问。无需独立 Software Discovery System、软件依赖库、Capability Router 或每个 Skill 的 Manifest/Adapter。需要某种科研软件时，Agent 按需使用 Skill、现有 inspect_environment 或 Shell（例如 `command -v plink2`、`plink2 --version`）检查真实执行环境，而不是提前扫描所有软件。Docker/宿主执行环境须明确区分，不能用宿主安装情况代替实际容器或 Conda 环境。只修必要缺陷，不扩展该模块范围。

### 9.2 Research State

保留原生 `ResearchStateDoc`（基线 `agent/context.ts` 约69–94行）和已有 API。定位为可选工作状态/计划/当前目标及持续有效约束；必要时提供简单更新工具，但不是 P0 必须项。不引入独立 Research Task Engine、TaskContract Manager、任务状态机或全量同步机制。用户确认的信息保留在原生对话及摘要中，实际参数在 Tool Call/ExecutionSpec，代码在 Workspace，执行事实在 Job/Receipt，结果在 Artifact/Report，长期经验在 Memory。ResearchStateDoc 可保存紧凑摘要和引用，但不复制各权威存储，不要求每次对话更新。跨 Session 的共享仍由已有项目级资源及原生会话机制处理。

### 9.3 Scientific Skills

本轮按架构基本通过：保留现有12个 Skill（以实际最新仓库为准）、标准 SKILL.md、全局/项目资源发现、渐进式加载、脚本、参考资料及自主编程入口。保留知识型、可执行型和可选 Workflow 型 Skill 的统一加载方式；不强制三套 Runtime，也不要求每个 Skill 配套完整程序。

此前讨论的 bioSkills、ClawBio、BioMate-KB、Golden2002、原 EvoPilot 与 Sprime-workflow 专业代码和知识仍是后续扩展来源。部分开源项目带完整程序，部分主要提供专业知识或示例，未核实的来源不得猜测。当前暂不强制迁入全部成熟脚本、安装所有软件、逐项实跑或做复杂科学验证。没有真实程序的 Skill 可作为知识指导，不编造代码存在。只确保现有 Loader、资源访问及运行能力不回归。

### 9.4 Coding Tools

保留 Pi 原生 Read/Write/Edit/Bash、Python/R/Shell、当前 OMP 风格 Python REPL、Code Mode 和后台 Job。真实科研编程仍是模型读数据/Skills、生成脚本、运行、检查结果、修改及保存产物；不局限现有 Tool 或固定 Workflow。REPL 的内存不会由 Pi Checkpoint 自动恢复，正式结果需保存可复现脚本与产物。Docker 内持久 REPL 若尚不支持，明确限制，不强制本轮开发所有运行模式。无需 LSP、复杂索引、额外语言 Kernel 或通用 Git 自动化工具。

### 9.5 Scientific Execution

保留现有 Detached Worker、Job Registry、Receipt、Transactional Outbox、幂等执行身份、Signal、Execution Environment、审批及 Docker 实际代码路径。Pi 是唯一 Agent 持久化 Runtime；独立科研进程由现有 Backend 管理，GNU Parallel/科研软件原生 checkpoint 处理计算批次或程序内部恢复。不是第二套 Agent 调度器。

当前不强制迁入 systemd、不引入 Temporal、SLURM 或集群调度。现有单大型 CPU 服务器、Python/R/Bash、多线程及 GNU Parallel 约束保持不变。Snakemake/Nextflow 可供特定科研流程选择，不作为全局架构。保留原有运行身份及审批、输入/输出、日志、Receipt/Outbox/Signal 的必要可靠性。只修已经验证的实际缺陷及与本轮模块联动相关的问题。

Trusted Dedicated 依赖专用可信账户及实际 OS 权限，不能称为强沙箱；Docker 路径需要真实 Linux 环境验证；独立进程不必然能在主机重启后恢复内存；原生 Bash、REPL、Code Mode 和 Subagent 仍须遵守实际授权及资源限制。运行在未核实的共享服务器时，不擅自修改账户、数据权限或系统配置。不把脱离父进程等同于 systemd 级服务监督或断电恢复。

### 9.6 Scientific Foundation、Policy 与科研协作

保留 Dataset、Inspector、Artifact、Evidence、Receipt、Provenance、Validation、HITL/Approval 及业务 SQLite。必要优化以 Context/Subagent/自主编程/Web 协作为中心：

- Context 可根据真实科研资源及版本选择引用；Evidence/Dataset Resolver 完成闭环。
- 子 Agent 能交付存在且可访问的 Artifact/Evidence，引入的资源权限统一。
- 普通 Bash/REPL 生成的科研结果可通过已有登记入口关联必要执行事实与产物；不要为了登记每次普通读取而增加复杂 Ledger。
- 真实运行结果、退出状态、科学结论区分；文件完整性通过不代表科学推断正确。
- 原有计算前输入、代码、环境身份及审批后核对、产物哈希和复用资格保留；不将大文件重复哈希效率问题扩大为通用缓存平台，按实测缺口处理。
- Web 显示真实结果和来源；任务授权与 Tool/Backend/资源读取的实际边界一致。

不重建数据库、不整体重构 Dataset 或 Artifact，不新增独立科研任务调度框架。仍使用现有 React/TypeScript/Vite、Fastify/REST/SSE、Pi SQLite、业务 SQLite、Markdown+SQLite Memory Index、Linux Filesystem、Conda/Mamba 等实际已有基础设施。

## 10. 前后端及事件真实集成（P0 核心联动，P1 展示增强）

保留现有前端及可访问工作空间，不从头设计新 UI，不因为后端调整长期失去前端展示。普通科研用户看到任务过程、结果、图表与必要确认；开发者可以打开 Harness Panel/Developer Console 查看上下文、工具、子 Agent 等内部工程信息，不将全部技术事件堆积在主聊天区。

| 功能 | 目标 |
|---|---|
| Context Panel | 展示实际 Token 估算/Usage 的区别、选择/省略资源、裁剪及压缩记录 |
| Memory Panel | 实际检索、来源及适用 scope、更新、删除；无 embedding 时显示真实状态 |
| Subagent Panel | 真实 Profile、子任务、Context Mode、后台运行状态、查询及取消/必要等待 |
| Tool Trace | 实际工具、嵌套 Code Mode 结果及必要回执 |
| Resource Viewer | 读取实际 offloaded results、Dataset/Evidence/Artifact/Job 引用及分页 |
| Session | 原生历史及分页、恢复、正确 project/conversation/child 关联 |
| Artifacts / Evidence | 真实结果、证据、来源及必要科研谱系 |

延续现有 Fastify API、SSE、原生 Watch/事件及业务事件投影。Conversation 原始历史以 Pi 为权威；业务事件是可查询投影。核对原生 Entry ID 去重、历史分页、增量输出与持久记录边界、断线重连及补读。避免把临时内存去重或 workspace 映射当成可靠持久化身份。已有正确实现复用，确有缺口才修复。前端刷新/关闭不会导致后台计算或 Agent 状态凭空丢失；具体可恢复行为按原生和实际服务器环境验证。

新增事件沿用项目命名及契约，不强制重命名所有旧事件。应能观测 Context 选择/裁剪/Compaction、Memory 召回/更新/必要 Flush、Subagent 生命周期/结果、Code Mode Nested Tool、审批、Job/Artifact 关联。事件应来自真实执行，不能只由前端模拟。不得泄露凭证、无权项目文件内容、过多私密 Memory 或完整巨型日志。开发时可用明确标识的 fixture 测试，最终不将 fixture/mocks 当真实功能展示。

## 11. 原生高级能力回归与代表性测试

不再大量开发新的 Pi Durable 功能。保留 `@earendil-works/pi-durable`、`pi-ai`、`pi-schema`、`pi-codemode`、`chord` 等现有版本锁定及真实使用，按实际安装依赖核对 API。若必须升级，记录原因并运行必要回归，不因追新整体换框架。

### 11.1 Code Mode 重放（P0）

基线已有真实 QuickJS/CodemodeSandbox、createCodemodeExtension 与 Native Tool Search。补充一个可控的真实原生 Harness 集成测试：Code Mode 进行至少多个嵌套 Tool Calls，在前一部分工具结果已持久化、后续调用尚未完成的安全可控边界中断并恢复；检查已提交的嵌套工具结果在原生确定性重放中被复用，而不是再次执行外部副作用。用可记录计数/操作 ID 的 fixture 取得证据。未提交、不可重放或外部状态不确定的操作遵守实际 Replay Policy 和幂等契约，不承诺任意命令 exactly-once 或恢复 QuickJS VM 内存。不以重复调用两个普通函数代替 Code Mode 恢复测试。

### 11.2 工程验收与真实科研验证分离

复用实际项目 test/typecheck/build/lint 等脚本（先看 package.json，不编造命令），新增必要的单元及集成测试。原生测试模型或 deterministic fixture 可用于复现上下文、工具权限、Code Mode、子会话、持久化及检索行为，清楚标注其性质；不要将其称为真实 LLM 自主科研能力。保留 `benchmarks/live.ts` 或实际 opt-in live-provider 入口和已有 fixture，真实模型凭证及科研环境可用时完成少量代表性任务；不可用时如实列出条件、命令、未运行项和阻塞，不伪造科学结果、Token、性能或测试通过记录。

无需大规模消融、复杂科学评测、安装所有科研工具或极端故障实验。可以使用明确标识的小型合成或公开数据，检查真实代码生成/执行、结果访问、子任务和记忆恢复的核心链路。真实 Linux/Docker/GNU Parallel 环境、真实模型服务与科学方法正确性仍是实际交付的独立验证条件，不要求因外部条件缺失而停止本轮所有工程开发。

## 12. 本轮优先级与实施阶段

P0 是本轮必须优先完成的核心机制或已经识别的具体缺陷；P1 是本轮目标中的进一步增强，不能悄悄删掉，若有真实阻塞需明确标记并保留后续完成路径。已有正确功能不计作新增成果，不重新实现。

| 优先级 | 任务 | 主要依赖 |
|---|---|---|
| P0 | 固定源码版本、实际 API、共享契约、迁移记录 | 当前 HEAD / 上游源码 |
| P0 | Context Token Budget、HOT 保护、相关资源选择 | 原生消息/Tool/Section、Memory Scope |
| P0 | Pruning 与完整 Resource Reference | 原生安全投影、现有资源服务 |
| P0 | 自动/手动 Compaction 必要协作 | Pi 原生 Hook/Compaction |
| P0 | Memory AND/短词/去重排名修复及 Agent 更新 | 现有 MemoryStore / OpenClaw |
| P0 | Subagent 后台查询/等待/取消/结果收取 | 原生 Child/Submission/Signal |
| P0 | Context Policy、工具和 Workspace 权限、持久化绑定 | 共享 Context/Memory/Resource 契约 |
| P0 | Code Mode 恢复、原生生命周期、核心 Web 联动及回归 | 集成后的代码 |
| P1 | Prompt Section 与缓存稳定性 | Context |
| P1 | Memory Flush 与未变化分块/向量复用 | Memory + Compaction Hook |
| P1 | 子 Agent 必要原生预算增强及展示细化 | 原生 Usage/限制机制 |
| 按需 | ResearchStateDoc 简单更新、Provider 配置、科研服务实际协作缺口 | 已有能力，不新增 Engine |
| 后续独立 | 专业 Skill 内容补全、所有软件安装、复杂科学验证 | 真实科研环境、领域研究 |

Phase 0：快速完成实际 HEAD 核查、源码/依赖/许可分析、SOURCE_MIGRATION 更新和共享接口定义。能够确定的明确缺陷立即修复，不无期限调研。冻结 Research State、Software Discovery、Skills 本轮范围。

Phase 1：Context、Memory、Subagent 三核心模块并行开发。先统一 ContextPolicy、MemoryScope、ResourceReference、Conversation/Task/Job 身份关联、事件结构与共享测试契约，防止各线程各自造一套接口。分别落实第5、6、7章全部目标。

Phase 2：Runtime/Extensions 组织、原生 Hook/Wrap 接线、Core Services 协作和 Web/API/SSE 持续集成。代码可以分阶段合并，前端保持可运行，不等全部模块完成后才集成。

Phase 3：基础验收、真实 Diff 审核、集成测试及缺陷迭代。区分已完成、未验证、阻塞、明确不在本轮范围；测试通过前持续修复可处理的缺陷。真实外部条件不可用时单独记录，不用假成功结束。

## 13. 主 Codex 与多编码线程协作要求

主开发优先使用 Codex 6.1 Sol 高，按实际产品支持创建独立编码线程，优先 4 个 6 Luna 极高。模型、可创建线程及并发数量以真实 Codex 环境为准；不可用则记录实际情况并按可用线程合理调整。不要假称启动了未真正创建的线程，也不要因为实际并发低而降低功能验收标准。

| 线程 | 负责内容 | 核心输出 |
|---|---|---|
| Luna 1 | Context Engineering、OMP/pi-condense Pruning、Token Budget、Resource Reference、Compaction、Prompt | 实际上游迁移记录、Context 调用链、回归证据 |
| Luna 2 | Memory Retrieval、短词与 AND 修复、Curation、Scope、Flush、索引/向量复用 | 检索/索引真实测试、Memory 工具及生命周期 |
| Luna 3 | Subagent 后台协作、Context Policy、原生 Child/Signal、权限、持久化绑定与恢复 | 实际委派及收取链路、隔离/恢复验证 |
| Luna 4 | Runtime/Extension 职责整理、前后端联动、真实事件、API/SSE、集成测试 | 可运行产品界面、真实测试及事件证据 |
| 主开发 Sol | 源码选型及取舍、共享接口、任务动态分配、代码审核、持续集成、Code Mode 恢复与整体交付 | 真正审阅 Diff、解决阻塞、整体验收和最终报告 |

为每个线程提供本完整方案、负责范围、现有代码路径、上游来源、共享接口和明确验收标准。每个线程都要进行必要的具体源码研究、代码修改、数据/测试 fixture 收集和实际测试，而非仅给出分析报告。可根据工作量动态重新分配任务，避免一个线程负责过多串行工作或主线程成为瓶颈。

在现有项目中开发，不要求另建独立项目工作目录。多线程协作可采用 Git Worktree/分支隔离，前提是实际可行且不破坏现有用户工作。确定共享契约及文件所有权，避免不同线程同时覆盖 runtime.ts、ContextPolicy、MemoryStore、事件接口等共享文件；主线程协调依赖与合并顺序。未经授权不清理用户未提交修改、不重置旧版本、不强推、不删除用户数据；不自行将只读审阅任务扩展为远端发布。若主线程已经具有正常项目 Git 提交工作流，按用户授予的权限执行，不伪造提交或推送记录。

### 13.1 主开发必须真正审核而非只转发任务

主开发对每个子线程的真实 Git Diff、修改源码、测试命令及实际输出进行审查。不能仅凭子线程“已完成”文字就合并或结束。检查：

- 是否有实际固定上游源码证据，所称源码移植与机制重实现是否准确；许可证、版本和适配原因是否记录。
- 是否在 Pi 原生生命周期与真正模型请求、Tool Call、Submission 中调用，而非独立未使用模块。
- Context Pruning 是否保留权威历史、Tool/Result 配对、关键科学信息及 replay 语义；预算与真实渲染一致。
- Memory 是否真正修复纯关键词短词和长句召回、合并排序；是否维持 scope 与向量模型一致性。
- Subagent 的 Context Policy 是否真实应用于每次请求，后台结果是否能被父 Agent 获取，权限与会话绑定是否真正生效。
- 是否破坏已有 Pi 原生机制、Scientific Execution、Skills、Dataset/Artifact/Evidence、审批及 Web；是否引入不必要第二套 Runtime 或管理系统。
- 是否存在只用于测试的伪实现、固定输出、虚假指标或将未验证能力称为完成的情况。

有问题将具体文件、行号、缺陷、期望行为和测试返回责任线程修复，复核真实新 Diff。主开发必要时直接解决跨模块集成阻塞，但不重复代替多个 Luna 做同一份工作。每完成一个可验收阶段更新状态，不等待所有开发结束才审查。验证未通过且问题可解决时持续迭代。

## 14. 后台任务、额度恢复与测试环境阻塞机制

### 14.1 本地后台与持续监测

尽可能将不依赖模型推理的长任务交给实际本地后台机制运行，例如依赖安装、允许的数据下载、静态检查、构建、pytest/npm 测试、Playwright、科研计算与 Benchmark。使用实际可用的 OS 后台进程、tmux、任务调度器、systemd 或现有 Worker 等，记录 PID/真实进程身份、命令、工作树、日志路径及预期产物。开发任务的后台进程不是要求修改 EvoPilot 自身的执行架构。不得让长计算依赖某个 LLM 对话一直在线，也不得无意义高频轮询消耗模型额度。

持续记录实际进程进展、退出状态、失败日志、测试结果和阻塞。每次任务交接及重要修改后保存开发状态，例如 `docs/development/STATUS.md` 或已有记录：当前阶段、责任线程、分支/worktree、HEAD/commit、已完成及待审 Diff、测试命令和输出、后台进程和日志、失败原因、下一步、剩余关键任务、线程标识（若实际可获得）。注意不要保存敏感凭证。

### 14.2 五小时模型额度限制及恢复

如果遇到模型额度上限，将可持久化开发状态、真实 Diff、线程任务、日志、后台进程及继续执行指令妥善保存；能够独立运行的本地任务继续执行。依据平台实际显示的恢复时间，而不是简单假定错误出现后固定五小时，使用官方支持的自动恢复/继续机制（如果实际存在且可用）。恢复后重新检查工作树、后台结果、未审 Diff、任务进度及实际进程，再从已保存状态继续。

明确能力边界：模型额度耗尽时，新的 LLM 推理及编码不能继续；不得声称可以绕过额度，或保证所有对话线程自动恢复。若环境没有受支持的自动唤醒/恢复机制，保留足够的 handoff 状态，在下一次真实可用调用时继续。不假装后台模型仍在运行。不得因额度暂时不可用而伪造完成状态。

### 14.3 模拟器、浏览器与 Playwright 阻塞

本项目为 Web 工作空间，不无故启用移动模拟器。优先实际可用的 typecheck/lint/unit/integration、HTTP/SSE 测试及 Playwright headless 浏览器。使用真实本地服务、测试账号/fixture 和实际浏览器执行，必要时截图确认产品表现，但截图不能替代功能测试。

Luna 若遇浏览器、模拟器、依赖、权限或环境阻塞，先收集真实报错、确认命令和环境，进行一次有依据的修复及重试；连续约10–15分钟没有实质进展，或确认需要主线程权限/环境支持时，提交失败证据、尝试操作及建议，主开发统一介入。没有问题就让 Luna 独立执行。避免多个线程各自重复安装浏览器、不断尝试启动不可用模拟器。该升级规则针对无进展的环境阻塞，不限制正常长时间科研计算、构建或真正有进展的测试。实在无法执行的真实验证标记 blocked/not run，并保留已完成其他测试，不宣称通过。

## 15. 工期规划及推进节奏

以现有实现为基础，四线程有效并行、避免重复调研、不做复杂科学质量评估时，规划目标为 2–4 天完成本轮核心优化及基础集成/审核。顺利情况下前1–2天完成主要代码，后续进行集成、审核和缺陷迭代。该估算不是实测工期、不是交付保证，也不得以工期为理由删减既定核心能力。实际工作量取决于上游接口耦合、原生扩展点、模型额度、实际并发及环境条件。

| 阶段 | 规划时间 | 阶段交付 |
|---|---|---|
| Phase 0 | 起始约半天以内 | 核查当前 HEAD/上游固定版本/许可证/共享契约，立即修明确缺陷 |
| Phase 1 | 第1–2天为主要窗口 | Context、Memory、Subagent 核心运行链路 |
| Phase 2 | 第1天起持续集成，第2–3天集中完成 | Runtime、Web/API/SSE、资源和事件协作 |
| Phase 3 | 第2–4天滚动进行 | 审真实 Diff、原生及工程回归、解决实际缺陷、交付报告 |

这不是严格串行计划，模块可并行，主开发持续审核，前端尽早可访问。若实际只能启用少量线程，动态调整，不虚报并行开发。尽量避免为非核心功能等待外部条件；若 P0 存在不可克服的真实阻塞，明确列出并说明影响，不将未完成项当成功。

## 16. 最终验收清单（以真实行为为准）

所有下列条目都需要对应实际代码路径、测试或明确的未验证说明。核心工程测试可以使用原生测试模型/确定性 fixture，不要求所有用例消费付费模型；真实 Provider 与真实科研环境验收另列。

| 验收项 | 通过标准与证据 |
|---|---|
| Context Engineering | 实际模型请求包含按任务选择及按预算组织的资源；中英文、工具 Schema、完整渲染及输出预留纳入估算 |
| HOT 保护 | 已确认必要科学约束在预算压力下不会静默丢失；使用紧凑表示、原生压缩或明确预算不足 |
| Pruning | 重复过时结果确实从模型投影移除，必要对比结果仍可用，原始历史及配对/Replay 不受破坏 |
| Resource Reference | 模型可按需访问完整 offloaded result 及实际 Dataset/Evidence/Artifact/Job 等引用；权限、范围及重启后访问正常 |
| Compaction / Reset | 原生自动/手动压缩有必要科研协作；压缩后继续任务并取得有效资源引用；Reset 后重建科研信息 |
| Prompt / Usage | 稳定/动态 Section 组织合理；估算与真实 Usage 区分；仅实测时报告缓存或 Token 收益 |
| Memory Retrieval | 严格/放宽、中文英文、短词长句、FTS/LIKE 去重及 RRF 正确；关闭向量后也能召回真实匹配项 |
| Memory Curation | Agent 可真实检索、读取、保存、更新及授权删除，来源与作用域一致，不批量重复写入事实 |
| Memory Flush | 按需保存真正有价值的长期信息，非 SQLite flush 冒充；生命周期、保存和召回可观察 |
| Memory Index | 未变化分块复用索引/向量；修改、删除、更换 Provider/模型后正确更新；无 Embedding 可用 |
| Subagent Context | Fresh、Selective、Fork 实际注入信息有明确区别，不被通用 Context Extension 无条件全量覆盖 |
| Subagent Delegation | 主 Agent 能后台启动、继续工作、查询、等待、收取、取消；原生等待/完成先后竞态正确 |
| Subagent Recovery | 父子关系及 Policy 持久化；同项目多 Session 正确关联；重启后查询/结果有效；并发及必要预算符合实际约束 |
| Tool Policy | Tool Search、Code Mode Nested Tool、Memory/Resource/Workspace 均遵守实际权限，Reviewer 只读策略不被绕过 |
| Structured Results | 子 Agent 必要字段类型及引用真实有效；父 Agent 接收紧凑结论而非全量历史 |
| Code Mode Recovery | 真实原生 QuickJS 嵌套调用安全重放，已提交结果不重复执行；未知副作用按 policy 处理 |
| Extension Lifecycle | 原生 Hooks/Wraps/Sections 实际进入执行链路，职责清楚，未开发平行 Runtime |
| Web Integration | 真实 Context、Memory、Subagent、Trace、Resources 与历史事件联通；重连及必要分页有效 |
| Source Migration | 固定上游、源码路径、实际采用/排除理由、适配 Diff、许可、测试证据齐全；无虚报直接移植 |
| Existing Regression | 现有 Pi 原生 Coding、Skills、Job、Approval、Artifact、Evidence、API、前端及测试不退化 |
| Scope Adherence | 不新建 Software Discovery/Research Engine；Skills 只要求架构通过；科学内容未实现不伪报 |

至少覆盖以下代表性端到端工程场景（以现有 fixture 和工具为基础，不要求额外复杂科学数据集）：

1. 同一文件多次读取/修改，过时输出从模型可见上下文裁剪；独立比较实验结果仍可引用；大型 Tool Result 经卸载后按需读取。
2. 长对话触发原生 Compaction，随后模型继续读取已存在的科研资源、保持关键已确认约束；手动压缩/Reset 的对应行为可验证。
3. 在同一项目中保存/修正方法经验，后续 Session 能召回；中英文及短词检索、scope 隔离、关闭/开启 embedding、未变化 chunk 复用验证。
4. 主 Agent 启动 Literature/Analysis/Reviewer 等子任务，实际后台运行及收取结果；Fresh/Selective/Fork 真实请求内容不同；恢复后 Policy、结果及父子关系保持；只读权限不能被嵌套调用绕过。
5. Code Mode 嵌套工具调用中断重放；验证已持久化工具结果不重复执行；检查 Tool Search 权限及动态 Schema。
6. 通过现有 Web/API/SSE 展示真实模型或测试模型运行事件、Memory、Context、子 Agent、资源引用与必要科研产物；真实测试性质明确标识。
7. 保留已有代表性科研工作路径（小型 PCA/多样性/文献等真实或明确合成数据测试），验证原生自主编程入口、执行和产物协作不回归。真实 Provider/真实科研服务器可用时执行 opt-in live acceptance；若不可用，分别列出阻塞与后续可复现命令。

验收不是数目录或测试数量，不可用一组未实际调用的模块测试宣称完整 Agent 集成。实际运行失败需定位、修改、复测。没有条件完成独立真实模型/服务器测试时，可以完成本轮可验证的工程开发，但最终报告不得宣称所有真实科研能力已完成验收。

## 17. 开发行为规范与反过度工程要求（原有规则继续有效）

【行为规则】

1. 不要假设。不要隐藏困惑。主动暴露权衡取舍。遇到接口、版本、许可证、运行环境不确定时检查真实证据，说明实际限制。
2. 只写解决当前问题的最小代码，不做任何推测性功能。最小必要实现不等于最低功能实现；已经确定需要的成熟机制必须真实落地，不能以最少行数为由删除有效功能。
3. 只修改必须改的地方，只清理自己产生的问题。保护现有用户代码、数据及已正确实现的架构。
4. 明确定义成功标准，验证通过前持续迭代；外部条件阻塞则如实记录，继续完成其他可执行任务。

【反过度工程 / 反防御性编程】

- 信任内部代码和框架保证，不为已被类型、事务或原生机制保证的不可能条件重复校验。
- 主要在真实系统边界（用户输入、外部 API、网络、权限、文件系统、外部科研进程、持久化跨边界、副作用重放）做必要校验。禁止把必要的权限、真实竞态、恢复、数据一致性及外部操作错误当作过度防御而删除。
- 禁止为“不可能发生”的场景添加错误处理、回退、空值检查或验证。
- 绝不吞掉错误（禁止 rescue nil / 宽泛 catch / 静默默认值）。必要的事务回滚、失败状态、资源释放和用户可见错误必须准确保留。
- 禁止为一次性操作创建辅助函数、工具类或抽象。只在真实重复行为或明确架构边界存在时分离职责。
- 优先快速失败，而不是掩盖问题。真实阻塞应有证据；不可假定功能成功。
- 禁止无必要依赖升级、机械 Monorepo 重排、空目录、重复 Engine、通用可扩展平台及未要求的复杂基础设施。
- 不以代码行数、开源项目数量、目录数量、测试总数、修改 Pi 核心规模作为技术含金量。

本轮特别重要：**避免重复开发成熟基础能力，但不能借“反过度工程”把 Context、Memory、Subagent 等明确需求改成薄接口或低配实现。** 优先复用成熟源码，合理适配；已正确实现的部分不为追求源码迁移比例而推倒重写。

## 18. 最终交付与主开发完成定义

在现有 EvoPilot 项目中完成真实代码、配置、必要测试和文档，更新已有 SOURCE_MIGRATION、STATUS、PLAN_ADHERENCE_AUDIT、TEST_RESULTS 等实际适用记录，不要求机械生成多份同义文档。最终由主开发提供一份可核查的交付报告，包含：

1. 实际基线 HEAD、最终 HEAD/分支、真实改动文件、各责任线程成果及主线程 Diff 审核结论。
2. Context、Memory、Subagent 各项具体实现与实际调用链（源文件及必要行号），包括已采用上游的固定版本、源码路径、真实移植/机制适配区别、不采用理由及许可。
3. 本轮范围与取舍确认：Software Discovery 不独立开发；Research State 可选；Skills System 本轮架构通过但实际未迁入的领域程序不得声称已有；Scientific Execution 保留，不强制 systemd 或额外 Runtime。
4. 真实运行命令、测试输出/日志、前后端入口及必要截图；真实模型与测试模型、估算与实测 Usage、科学验证与文件完整性验证明确区分。
5. 逐项验收状态：PASS / PARTIAL / BLOCKED / NOT RUN / OUT OF SCOPE（按需要命名，含义清楚）。P0 未完成不得标为全部完成；P1 未完成必须说明真实理由，不静默删除。
6. 未解决问题、外部条件限制、必要后续验证、实际并发/额度影响与后台进程状态。不要将阻塞归因于用户未提供条件来掩盖仍可修复的工程缺陷。
7. 最终如何启动、配置、使用、测试及恢复；所有凭证通过本地配置，仓库中不提交真实 secrets。

完成后的 EvoPilot 应具备实际的七类核心技术能力：Pi Durable Customized Harness（原生持久化、Code Mode、Tool Search、扩展机制）；Advanced Context Engineering（预算、裁剪、资源引用、卸载、压缩协作）；Long-term Memory（OpenClaw 风格文件记忆、混合检索、更新及增量索引）；Dynamic Subagent（动态委派、上下文隔离、后台及并行、结构化结果）；Autonomous Scientific Coding（Python/R/Shell 与有状态 Python Kernel）；Durable Scientific Execution（独立科研计算、任务等待恢复、回执、科研产物谱系）；Population Genetics Skills（标准领域知识、已有可执行能力及开放式科研编程）。其中科研领域内容、真实模型及服务器运行能力的未验证部分应明确区分。

最终目的是在现有架构基础上完成核心 Harness 的成熟化，使后续开发主要转向真实科研使用、专业 Skills 扩充、评测和产品体验，而不是继续反复整体重构。充分使用 Pi Durable 的原生机制，真正借鉴成熟开源项目，保留 EvoPilot 自身科研工程体系。

**现在开始执行。先核查当前实际项目及上游接口，组织可用开发线程，完成共享契约，随后按本方案推进全部本轮任务、真实审核和验收；不要只输出另一份计划，不要在只完成基本接口后结束。**
