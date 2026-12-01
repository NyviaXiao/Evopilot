# EvoPilot 3.0 深度 Harness 优化：主 Codex 开发执行方案

> 本文是本轮开发的完整实施基线，面向主开发 Codex。请据此在现有 EvoPilot 项目上完成实际源码优化、开源能力迁移、前后端集成及验收，而不是仅输出架构建议、开发计划或另一个最低可运行原型。本文覆盖此前架构讨论、当前仓库审阅、开源 Harness 选型、八项架构边界答疑及最终优化方案。若此前旧开发文档与本文冲突，以本文为准。

## 1. 任务目标与开发角色

你是 EvoPilot 的主开发负责人，使用用户指定的 Codex 6.1 Sol High（实际模型名称与推理强度以当前平台支持为准）。你的职责不仅是生成代码，更包括源码研究、技术选型、接口设计、组织并行开发、审阅真实 Diff、解决跨模块问题、持续集成和最终验收。

在平台支持的情况下，新起四个独立编码线程，使用 6 Luna Extra High，向每个线程交付完整项目背景、相关章节、共享接口、上游迁移要求、禁止事项和成功标准。让 Luna 负责具体源码研究、代码编写、资料及测试数据收集、运行验证；你负责协调和审核，并在必要时直接介入。不得以模拟线程、声称使用某模型或仅生成子任务描述替代真实子线程。如果平台限制为主线程加三个子线程，则采用三个活动子线程和任务轮换，不因为第四个线程暂时不可用而停止开发。不得伪造模型或线程信息。

本次目标：**在现有项目上完成深度定制的群体遗传学科研 Agent Harness（Customized Population Genetics Research Agent Harness），而不是套用 Pi Durable 后注册几个科研工具、几个 Prompt 和几个 Skills。**

核心原则：

- Pi Durable 是通用 Agent Kernel，是魔改的起点，而不是整个产品的终点。
- 对成熟开源项目按能力和具体源码模块进行选择性迁移，而不是堆砌完整框架，也不是只阅读 README 后自行编写低配替代品。
- 恢复并升级原 EvoPilot 的科研工程能力；淘汰旧架构中的固定全局多阶段 Agent 编排，而不是丢弃其中有效的 TaskContract、PromptSpec、ContextBuilder、Snapshot、Tool Receipt、Evidence、Artifact Ledger、Validation 和 Benchmark。
- 以开放式科研问题为中心，Agent 能自主探索数据、查阅方法、编写和修改 Python/R/Shell、执行软件、调试、验证、调整方案和交付结果，不局限于预设软件及现有 Sprime 流程。
- 完整且有实际深度的架构优先；前端持续可访问，成熟实现优先复用，避免过度工程。最小必要代码不等于最低功能实现。
- 用户不要求第一阶段完成复杂科学质量评测、大规模消融实验或极端故障验证，但核心架构、真实调用链、必要边界与基础测试必须存在。不能为了速度削减已确定的核心能力。

## 2. 当前仓库基线与保留策略

目标仓库：https://github.com/NyviaXiao/Evopilot.git 。此前只读审阅基于 main 的 `3f84f76a05c5dfc183a44d0fe5cbbcd1f1697577`。开始时以当前实际工作区和 Git 状态为准，核对之后的变更，勿将历史审阅当作最新状态。直接在原有项目基础上优化，不另起一套应用、不创建独立新项目目录、不破坏已有实现及用户修改。可在现有 Git 仓库使用独立分支和 Git Worktree 隔离并行修改（若环境支持）；这不是要求另建独立项目。禁止未经授权重置、覆盖或删除用户工作，禁止擅自推送远端。

此前源码审阅发现：`agent/runtime.ts` 集中承担 Runtime、Tools、Context、Subagent、事件等；`agent/resources.ts` 采用简化 Skill 元信息解析、Markdown 追加和字符串匹配；`execution/service.ts`、`execution/worker.ts` 已实现独立 worker、Job、回执及恢复；`scientific/registry.ts`、`scientific/services.ts`、`scientific/inspectors.ts`、`scientific/literature.ts`、`scientific/workspace.ts` 提供科研业务基础；`server/bootstrap.ts`、`server/app.ts`、`web/App.tsx`、`web/api.ts` 已建立 Fastify/React/SSE 调用链；`contracts/index.ts` 有共享业务接口；`skills/` 此前只有三个精简 Skill；`benchmarks/run.ts` 主要运行确定性测试场景。

| 当前能力 | 本轮处理 |
|---|---|
| Pi Durable 1.7.0、Pi AI、原生 Conversation、Checkpoint、Parking/Signal、Child Conversation | 保留实际接入，核对高级能力和版本后扩展 |
| React/Vite/TS 前端、Fastify、REST、SSE | 保留并增强，不另写临时演示应用 |
| SQLite Registry、Job 幂等、Receipt、Outbox、Detached Worker | 保留并修复真实一致性缺口，增强 Linux 科研执行 |
| 原生 Coding Tools | 保留，接入受控科研 Execution Environment |
| Dataset、Inspector、Artifact、Provenance、Literature | 扩充科研数据、执行前身份、专业验证、证据关联 |
| Context | 替换字符串拼接、固定字符截断，恢复完整科研上下文策略 |
| Memory | 优先迁移 OpenClaw Memory Core，而非继续完整字符串匹配 |
| Subagent | 保留 Child Conversation，迁移动态委派和结果管理机制 |
| Skills Loader、现有三个 Skills | 优先迁移成熟 Loader，扩充实质领域能力，保留适用内容 |
| 测试和 Benchmark | 保留有效测试，增加真实 Agent 评测及回归 |

此前仓库的 `docs/development/TEST_RESULTS.md` 报告 build 通过、40/40 测试及 12/12 确定性 Benchmark 场景通过，包含真实本地计算和 faux provider 驱动的框架验证。这些是历史报告，不是你本轮已经独立复测的成绩。`docs/development/ACCEPTANCE.md`、`STATUS.md` 记录了真实模型凭证、Europe PMC 请求、Linux、GNU Parallel、PLINK/bcftools/R、外部共享目录和 OS 级资源隔离等缺口。不得把历史 fixture 结果、真实框架测试或合成数据计算误称为真实 LLM 自主科研验收。基线中的部分历史缺陷已经修复，先读最新代码和回归测试再决定是否修改。

旧版 LangGraph EvoPilot 及 Sprime-workflow 是科研能力迁移来源。若旧版源码并不在当前目录或 Git 历史中，优先查找实际可访问仓库、分支及已有文件；不能访问时，明确记录，依据已知设计实现必要科研业务机制，不伪称迁移了看不到的代码。

## 3. 总体架构和运行权威边界

采用 TypeScript/Node 为应用及 Harness 主体，Python/R/Shell 为科研计算主体，单大型 CPU 服务器部署。以下是逻辑职责，不是强制串行 Workflow，也不要求每一层成为微服务或独立 npm Package。

```mermaid
flowchart TD
    UI[Web / CLI / REST API / SSE] --> APP[Application Runtime: 配置装配、项目会话绑定、事件投影]
    APP --> PI[Pi Durable Kernel]
    EXT[Customized Research Extensions: Research State / Context / Memory / Capability / Subagent / Policy / Scientific / Execution] -->|Tools / Sections / Hooks / Wraps| PI
    PI --> SVC[Scientific Services: Dataset / Evidence / Receipt / Ledger / Validation]
    PI --> EX[Scientific Execution Backend: Workspace / Env / Process / Job / Resource]
    SK[Scientific Skills: 知识、脚本、资源、可选 Workflow] -. 按需加载 .-> PI
    SVC --> EX
    EX --> CPU[单 CPU 服务器: Python / R / Shell / GNU Parallel / 科研软件]
    EX -->|持久回执与 Signal| PI
```

唯一 Agent Runtime 为 Pi Durable。科研业务状态、项目会话映射、进程及资源管理是必要的应用能力，不是第二套 Agent Runtime。Pi Task、Research Objective、Scientific Job 的语义不同：Pi Task 是原生持久化运行单元；Research Objective 是当前科研目标及事实状态；Scientific Job 是外部真实计算。不得将三者分别实现成重复调度引擎。

| 权威数据 | 存储 / 所有者 |
|---|---|
| 原生对话、消息、Task、Checkpoint、Replay、Child Conversation | Pi Durable 原生存储 |
| 会话级科研目标和已确认状态 | Pi Durable Documents（如固定版本支持） |
| 跨 Session 项目科研状态及资源 | 现有业务 Registry |
| 外部计算状态、进程身份、回执 | Job Registry 与真实进程监督 |
| Dataset、Artifact、Evidence、Provenance | 科研业务 Registry、实际文件 |
| 长期记忆 | Markdown 权威源，SQLite 可重建检索索引 |
| UI 事件及历史视图 | 原生事件和业务事件的查询投影，不是第二份权威对话 |

对于同一个科研事实只指定一个权威来源。其他模块通过引用或查询获取，避免双写冲突、重复持久化及相互覆盖。

## 4. 开源迁移方法与证据要求（强制）

先完成源码级能力分析，再选择 Direct Dependency、Native Extension、Source Porting、Mechanism Adaptation、Core Patch 或 Domain Implementation。这里的源码迁移是指确实使用、移植或改造可核验的成熟实现，而不是只采用概念名称。原生实现满足需求时直接用；其他项目代码能独立复用时优先复用；如果强耦合或许可证不允许，记录理由后迁移机制或独立实现，明确标记，不宣称源码已迁入。

建立 `docs/upstream/SOURCE_MIGRATION.md`（也可沿用现有文档路径），每项能力记录：

- 上游仓库、固定 commit/tag/release、实际源码路径及相关测试；
- 上游实现机制、真实依赖、运行约束和与 Runtime 的耦合点；
- License、copyright、NOTICE、再分发与派生作品要求；
- 复用方式、保留的算法/机制/代码、删去的部分及理由；
- 目标模块、适配的 Pi API、业务接口及验证标准；
- 实际目标文件、迁移 Diff 或依赖调用证据、测试证据、实现状态。

优先将源码迁移的有效能力完整保留下来，禁止将成熟 Memory、Subagent、Skills 等压缩为几十行 CRUD 或指导文字后宣称完成迁移。也禁止为了显示技术深度而修改无关 Pi 源码、复制全部上游仓库、引入第二套内核、创建空目录或未接线模块。

以下表格是设计选型，不代表这些项目已完成固定版本依赖与许可证分析。若源码入口移动或名称变化，查找实际入口；不能凭猜测编造路径、版本和接口。能独立确定的模块可先开发，不需要等所有项目调查完成；非核心上游网络阻塞时记录并推进可独立工作，核心迁移缺失必须列为未完成，不以简化替代充数。

| 来源 | 采用部分与方式 | 不采用及原因 |
|---|---|---|
| [Pi / Pi Durable](https://github.com/earendil-works/pi) | 原生 Loop、Pi AI、Conversation、Tasks、Checkpoint、Replay、Documents、Signal/Parking、Child、Compaction、Tool Search、Code Mode、Coding Tools；Classic Pi 的 Skills/Resource Loader 选择性迁移 | 不另建 Kernel、Generation Scheduler、Session、消息和持久化引擎；Classic Pi 插件不能默认视为兼容 Durable |
| [Oh My Pi](https://github.com/can1357/oh-my-pi) | Profile discovery、并行/递归预算、结构化子任务、委派 Hook、输出管理、资源引用；按缺口研究长 Turn Context；选择性迁移 Python REPL 和增强文件工具 | 不迁移整个 Coding Agent、完整消息/Compaction 引擎、全部 Kernel、LSP、终端与 Git 自动化 |
| [pi-subagents](https://github.com/nicobailon/pi-subagents) | 异步/并行委派、Fresh/Selective/Fork 策略、Profile、产物交付，优先源码适配 | 不引入 Classic Pi 依赖的第二套子会话执行器或进程调度 |
| [OpenClaw](https://github.com/openclaw/openclaw) | Memory Core、Chunking、索引、FTS5、可选向量/Hybrid、Flush、Active Recall；Durable Process 监督、退出回执、重启关联 | 不迁移 Gateway、聊天渠道、整套个人 Agent、主动唤醒、复杂 Dreaming；避免第二套 Agent 持久化 Runtime |
| [Deep Agents](https://github.com/langchain-ai/deepagents)、[Deep Agents JS](https://github.com/langchain-ai/deepagentsjs) | 大结果卸载、文件引用、Middleware 思想、Backend 边界；优先研究 TypeScript 实现 | 不引入 LangChain/LangGraph 的 Agent Loop、状态机、独立 Middleware 框架 |
| [Pydantic AI Harness](https://github.com/pydantic/pydantic-ai-harness) | Capability 组合、渐进披露、Researcher、程序化 Tool Calling 思路 | 不建立第二套 Python Code Mode 或 Tool Registry，优先 Pi 原生机制 |
| [xiaoO](https://gitcode.com/openeuler/xiaoO) | Runtime Factory、Gateway 与 Runtime 职责分离、Session 装配、Operation Backend | 不迁移完整 Rust Runtime、独立 Gateway 服务或重复 Supervisor 调度 |
| [DSH](https://github.com/deepseek-ai/deepseek-harness) | 配置驱动插件装配、能力生命周期、事件及 Profile 思想 | 不迁移完整 Cordis/插件内核、热切换运行中持久化任务语义 |
| [GSD](https://github.com/open-gsd/gsd-pi) | 目标与决策记录、进度、证据、执行尝试、恢复交接机制，科研化改造 | 不采用 Milestone/Slice 层级、固定开发 Workflow、独立 Task Engine |
| [OpenHands SDK](https://github.com/OpenHands/software-agent-sdk) | Workspace 和 Execution Environment 解耦、只读资源与可写目录边界 | 不引入整个 Agent Server、分布式执行集群 |
| Claude Code / Codex | 项目规则、记忆组织、权限交互、Thread/Turn/Item 和实时/持久事件区分等公开可核验设计 | 不复刻专有实现或完整 App Server，不宣称取得非公开源码 |
| eve | 长期 Agent 和持久化执行的设计对照 | 不加入另一套 Durable Runtime |
| [GPTomics/bioSkills](https://github.com/GPTomics/bioSkills) | 精选群体遗传、变异、基因流、渗入分析知识与资源 | 不全库无差别导入，不删掉有价值的具体步骤 |
| [ClawBio](https://github.com/ClawBio/ClawBio) | 专业 Skills、实际科研脚本、方法和环境说明 | 不引入完整科研 Agent Runtime，不将上游 demo 当成新科研结果 |
| [BioMate-KB](https://github.com/bioMate-AI/biomate-bioconductor-kb) | 精选 R/Bioconductor 软件、专业方法及工作流 | 不搬迁整个软件包知识库 |
| [Golden2002/population-genetics-skill](https://github.com/Golden2002/population-genetics-skill) | 待实际源码核实的群体遗传专业能力 | 未核实来源、许可证、脚本前不盲目引入 |
| 原 EvoPilot / [Sprime-workflow](https://github.com/NyviaXiao/Sprime-workflow) | TaskContract、PromptSpec、ContextBuilder、Snapshot、Receipt、Evidence、Ledger、HITL、Benchmark、既有科研代码 | 不恢复固定 Research/Evidence/Review 流水线，不局限 Sprime |

建议调查入口（必须在固定版本中验证实际存在）：Pi `packages/durable/`、`packages/coding-agent/src/core/skills.ts`、`resource-loader.ts`；Oh My Pi `packages/coding-agent/src/task/` 中 discovery、parallel、structured-subagent、output-manager、executor，`async/job-manager.ts`、`src/eval/py/` 及 compaction 文档；pi-subagents `src/extension/`、`docs/agents.md`、`docs/tool-reference.md`；OpenClaw `extensions/memory-core/` 及其实际依赖、[后台进程文档](https://docs.openclaw.ai/gateway/background-process)；Deep Agents filesystem middleware、Deep Agents JS fs middleware；xiaoO `apps/shared/src/gateway/` 中 session runtime factory、supervisor 及 `crates/operation_backend`；GSD 的任务状态和 domain operation 实现；OpenHands workspace 本地/容器 backend。上述均为候选源码导航，不能将未验证文件当作已经取得的实现。

## 5. Pi Durable Kernel：充分利用原生高级能力

核对当前 `package.json`、lockfile、实际安装的 `@earendil-works/pi-durable`、pi-ai、pi-schema、chord 版本及导出类型。此前固定为 1.7.0；官方 main/最新文档中的新功能未必在该版本存在。优先直接接入固定版本支持的功能，必要时有依据地统一升级相关包、固定版本和更新 lockfile，进行基础回归。不要为兼容未经确认的接口编写推测性回退。用户不要求开展复杂兼容性研究，但必须确保实际导入、调用及测试正确。

| 能力 | 实施要求 |
|---|---|
| Harness/Agent Loop、Pi AI | 保留原生，完善模型配置、Provider、推理参数与可用性检查；支持用户实际配置的 provider，不捏造接口或凭证 |
| Conversation、Entry、Transcript、Native Tasks | 原生复用，业务仅关联、投影及补充科研信息 |
| Checkpoint、Replay | 原生复用；有外部副作用的 Tool 明确安全重放与幂等语义 |
| Signal、Parking | 用于科研长计算、人工审批及需要等待的子任务，避免模型轮询 |
| Child Conversation | 底层子 Agent 执行及持久化 |
| Documents | 记录适合原生事务管理的科研会话状态，避免另建同义状态存储 |
| Sections、Hooks、Wraps | 接入 Context、Memory、Policy、Receipt、Offloading、Telemetry |
| Compaction、Reset、Handoff（若支持） | 保留原生消息和压缩，补充科研状态恢复策略 |
| Tool Search、Deferred Tools | 按需发现及加载工具，优先使用上游已有检索逻辑 |
| Code Mode、Nested Tool Calls | 真实程序化工具调用；使用原生沙箱、工具结果持久化与重放能力 |
| Custom Tasks | 仅用于确有必要的可持久化扩展逻辑，不创建第二套调度器 |
| Execution Environment、Native Coding Tools | 接入统一受控科研文件和进程环境 |
| Usage、原生事件及 Trace | 获取实际使用量和可观测事件 |

优先级：直接依赖 → 原生 Extension/Hook/Wrap → 可复用上游模块迁移 → 必要 Core Patch。若原生扩展接口确实无法满足核心需求，允许在许可证范围内 patch/fork，但记录具体必要性、版本、持久化语义和回归；不要一开始 fork 整个 Monorepo，也不要绝对禁止修改内核。禁止为展示魔改而制造无价值修改。

## 6. Application Runtime 与项目/会话组织

参照 xiaoO 的 Runtime Factory、Session Supervisor 职责划分，DSH 的配置驱动能力装配及 Codex 的 Thread/Turn/Item 和事件设计，在当前 `agent/runtime.ts`、`server/bootstrap.ts`、`server/app.ts` 的基础上整理实际职责。

- Runtime Factory：根据模型、项目规则、Workspace、科研环境、Research Profile、Extensions、Tools/Skills、Context/Memory 策略和权限装配一个原生 Pi Harness/Conversation 配置。不是第二套 Agent Loop；初始化生命周期必须明确，避免并发首次打开多个 Harness、泄漏 SQLite 连接等已知问题。
- Session Binding：Project 与多个原生 Conversation 的业务映射，启动恢复、资源共享、Session/Conversation ID 关联及生命周期。不要只用 Workspace 路径定位会话：同一项目多个 Session 可共享目录，子会话需要正确关联父会话及所属项目。
- Configuration：统一全局、项目、会话/Profile 和科研环境配置优先级，Provider 凭证只在服务端读取，不泄漏到网页、日志或提交。测试可明确禁用实际模型，避免继承真实凭证触发费用。
- Event Projection：原生 Entry 与 Task 事件、业务 Job 与 Artifact 事件转为前端可消费的稳定事件，处理分页、原生 ID 去重、恢复历史缺口、断线重连。Pi Transcript 是对话权威来源，业务事件表是投影。
- CLI 如适合可提供与 Web/API 共用的轻量入口和开发测试入口，不创建另一套运行时。

不引入 xiaoO 完整 Rust Runtime、DSH 完整 Cordis 容器或 Codex 完整 App Server；不要求每个职责必须定义独立 Manager/Factory 类，按实际模块边界组织代码。

## 7. Extension、Hook、Wrap 与 Middleware 架构

Extension 是能力注册与装配单位；Hook 是原生生命周期介入点；Wrap 是围绕已有 Tool/Section 的处理机制；Middleware 是利用这些原生机制实现的权限、结果处理、科研关联等逻辑；Service 承担具体业务；Backend 承担实际执行环境。Skill 是提供给 Agent 的专业指导与资源，不承担可靠性基础设施。不得创建第二套 Extension Runtime、Hook Event Bus 或 Middleware Runtime。

| Extension（逻辑职责） | 注册能力及实际调用 |
|---|---|
| Research | 科研目标、TaskContract、决策、状态及必要更新工具；Research State |
| Context | ContextBuilder、Prompt Sections、资源选择、预算、Compaction/Reset 策略 |
| Memory | memory_search/get/save 等必要工具，召回、提取、更新、Flush；Memory Core |
| Capability | Skills Discovery、Tool Search、Code Mode、能力及资源披露 |
| Subagent | 动态委派、查询、等待、结果交付、Profile/Context Policy |
| Coding | 原生 Read/Write/Edit/Bash、必要搜索工具、可选 Python Kernel |
| Execution | submit/wait/get/cancel/logs Job，真实回执、Signal 衔接 |
| Scientific | Dataset/Inspector、Artifact、Provenance、Validation、资源读取 |
| Literature | Search/read Paper、Evidence 登记及科研相关证据选择 |
| Policy | 审批、权限、资源预算、操作边界 |
| Telemetry | 原生 Hooks/事件订阅、Trace、Usage、应用投影；无需无意义的模型可调用记录工具 |

上述是逻辑职责，可合并相关实现，不机械创建十一套插件。

| 生命周期 | 使用原生能力 | EvoPilot 行为 |
|---|---|---|
| 初始化 | Registry/configure/Extension | 装配当前允许的能力和配置 |
| 模型请求前 | Section/合适 Hook | 注入科研状态、预算及按需资源 |
| 工具调用前 | Hook/Wrap | 检查权限、审批、资源、科研关联和必要参数 |
| 工具执行中 | 原生 Tool + Service/Backend | 真正执行，不在 Hook 中构建独立执行器 |
| 工具调用后 | Wrap/Hook | 记录必要回执、产物及结果卸载，保留完整原始数据 |
| Compaction 前 | 原生 Hook | 确保关键科研状态已保存，必要 Memory Flush |
| Run 结束 | 原生事件/适合持久化任务 | 更新摘要、提取值得记忆的信息、记录真实使用量 |
| 启动恢复 | 原生 Resume + 应用初始化 | 核对外部计算并恢复事件视图 |

真实调用链：Pi Tool Call → 必要权限/审批 → 科研关联与执行策略 → Service/Backend → Receipt/Provenance → 大型结果卸载 → Pi 原生 Tool Result。不是每次读一个小文件都要生成完整科研 Ledger。对于审批，优先使用持久化 Tool Parking/Signal，而不是普通 Middleware 持有内存 Promise 长时间等待。

Hook 和 Wrap 不是操作系统安全边界。原生 Bash、REPL、Subagent、Code Mode 嵌套 Tool Call、MCP 等所有实际执行入口均须受同一授权及 Backend 约束，不允许间接绕过。核对固定版本实际 Hook API，不凭文档示例猜测字段名。

## 8. Capability System：领域能力发现与组合

Capability System 是统一资源发现、能力注册、渐进披露及组合的逻辑层，不是独立 Agent、Skill Router、科研方法分类器或新的 Runtime。Agent 仍自主决定使用哪种方法。

- Resource Discovery：优先迁移 Classic Pi 成熟 Skills Loader/Resource Loader，支持标准元信息、全局/项目优先级、项目规则、Skill references/scripts/assets；复用科研 Inspector 发现已安装软件及实际数据环境。
- Tool Discovery：使用 Pi 原生 Extension Registry、Tool Search、Deferred Tools，初始仅暴露必要工具，按需加载相关 Tool Schema，不重复建 Tool RAG 或搜索引擎。
- Capability Composition：借鉴 Pydantic AI Harness，将相关 Skills、Tools、Prompt Sections、服务及 Subagent Profile 组合为可发现能力。例如 Literature Capability = 文献 Skills + search/read paper + Evidence Service + Literature Profile。通过原生 Extension 与配置实现，不强制新的 Capability Manifest。
- Availability：区分能力已注册、软件已安装、项目数据适用、权限允许，不能把文档中存在的软件当作可执行软件。
- Progressive Disclosure：先给简洁能力描述，再按需读取完整 Skill 和 references、加载工具、调用相关服务。资源规模增大时避免将全部 Schema 和正文塞入每次上下文。

### 8.1 Code Mode（P0）

优先接入 Pi Durable 已有的 JavaScript/QuickJS 程序化工具调用机制（以实际固定版本实现为准）。Code Mode 允许模型通过循环、条件、过滤及动态依赖组合多个 Tool，尽量在程序内部处理中间结果，只把必要结果返回模型。利用 Nested Tool Calls 的持久化记录和原生 replay；这不是恢复 JS VM 内存，也不保证尚未提交结果的外部副作用 exactly-once。

示例用途：批量检查群体样本数，筛选满足条件的数据；查询多个 Job；汇总文献检索；对一批 Artifact 验证并提取统计量。实现真实工具调用及基础中断重放测试；遵守 Tool 本身的权限、幂等性及 Replay Policy。不得仅添加名为 code_mode 的工具或另写一个未经隔离的 eval 包装。

| 执行形态 | 用途 | 实现 |
|---|---|---|
| 普通 Tool Calling | 单次操作或模型直接决定工具调用 | Pi 原生 |
| Code Mode | 程序化组合 Tool、处理结构化中间结果 | Pi 原生持久化机制 |
| Scientific Code Execution | 实际统计、PCA、GMM、BCF/VCF、ADMIXTURE 等科研计算 | Python/R/Shell + Execution Backend |

不引入 Pydantic AI 第二套 Code Mode 或其完整运行时。不要为每个科研软件、Skill 编写 Adapter/MCP/Manifest；MCP 仅在确有外部服务集成需求时使用成熟实现。

## 9. Research State：取消独立 Research Task Engine

恢复原 EvoPilot 的科研目标、TaskContract、科学约束、已确认参数、科研决策、进度、剩余问题、数据/证据/产物/活跃 Job 引用、恢复摘要。对复杂长期科研任务使用 TaskContract，简单问题无需强制完整契约。

```yaml
objective: 推断 MSEA 群体的古人类渗入组分
scientific_constraints:
  reference_build: GRCh37
  target_populations: [MSEA]
confirmed_parameters: {}
research_decisions: []
dataset_refs: []
evidence_refs: []
artifact_refs: []
active_job_refs: []
deliverables: []
acceptance: []
remaining_questions: []
```

此处结构为示例，不要求所有字段机械必填。会话级状态优先使用 Pi Durable Document；跨独立 Session 的项目级状态由业务 Registry 负责，Document 只保存必要引用及局部状态。真实业务事件及时更新状态，重要科学参数修改有来源和确认记录。不能依靠模型回忆判定真实 Job 已完成。

借鉴 GSD 的长期目标、进度、决策、执行证据、恢复交接和按需动态待办，不迁移 Milestone/Slice 固定软件开发层级，不引入独立 Research Scheduler/State Machine/Task Executor/Recovery Engine，不再建立第二套 Task Storage。复杂科研目标可以跨多个 Session、包含多个真实 Job，但 Pi 原生 Task 管理执行，科研状态仅管理业务语义。

## 10. Context Engineering：完整科研上下文工程（P0）

### 10.1 消息、会话与权威历史

原生 Conversation Entry/Transcript 负责 User/Assistant 消息、Tool Call/Result、Compaction/Reset Entry、原生状态与子会话。应用层只做项目映射和事件投影。使用真实原生 Entry ID 持久去重；分页或 gap 补读不能假设 Watch Window 包含所有遗漏历史；区分实时增量与已提交消息，恢复时补齐记录。

多个 Session 可共享 Project Workspace、Dataset/Artifact、项目级 Memory，保持独立对话；Child Conversation 使用可控 Context Policy。按实际 Conversation ID 确定当前 Session，禁止仅依赖 Workspace 映射。服务重启后恢复原生 Harness、业务映射和消息投影；网页在没有原始 HTTP 请求时也能查询和显示最终答案。

### 10.2 ContextBuilder、Projection 与逻辑分层

迁移原 EvoPilot 的 TaskContract、ContextBuilder、PromptSpec、逻辑分层和 Token Budget。原生消息由 Pi 管理，分层主要用于科研资源而不是再存储所有历史消息。

| 层次 | 内容及策略 |
|---|---|
| HOT | 当前科研目标、确认参数、科学约束、关键决策、活跃 Job，优先保留 |
| WARM | 当前分析相关产物、近期方法与决策、科研状态，按关联性与预算选择 |
| RETRIEVED | Memory、Skills、Evidence 等当前任务需要的按需召回信息 |
| COLD | 原始基因组、大型日志、完整论文、历史产物等，仅保留引用，按需读取 |

Context Sources 从 Research State、TaskContract、Dataset、Evidence、Artifact、Active Job、Skills、Memory、Workspace 和环境获取权威信息；Context Projection 根据当前目标、项目/会话作用域、相关性、状态与信息优先级选择必要资源。ContextBuilder 生成实际发送给 Pi Sections 的结构化科研上下文，而不是拼接全部 JSON 后截断。

### 10.3 Token Budget

动态预算：`B_research = W_model - B_messages - B_tools - B_base - B_reserve`。考虑模型最大上下文、Pi 原生消息、Tool Schema、稳定系统 Prompt、输出与安全预留。优先复用原生模型信息、Usage 和 Token 估算；若只能估算，明确估算与真实 Usage 的区别，不宣称精确 Tokenizer。

优先保留科学约束、用户确认事实、任务状态和必要引用，按预算选择次要资源。超预算时卸载低优先级信息，必要时触发/使用原生 Compaction；不能固定字符截断导致关键 JSON、群体名称或科研参数丢失。记录真实预算和选择结果，便于开发者查看。

### 10.4 Resource Reference 与 Result Offloading

借鉴 Oh My Pi 内部资源引用方式及 Deep Agents filesystem middleware 大结果卸载源码。建议统一逻辑引用，如 `skill://population-structure`、`dataset://msea-genotypes/v1`、`artifact://pca-eigenvectors`、`job://job-001/log`、`evidence://paper-001`、`memory://project/research-decisions`。这是 EvoPilot 自己的标识建议，不声称是 Pi 原生 URI。使用已有 Registry 解析到真实版本及受控文件，校验项目权限、引用有效性和必要数据身份，不另建复杂虚拟文件系统。允许按需分页、范围读取、日志尾部、结构化预览、程序化统计。

大工具输出不能只是截断并丢失剩余内容。保存完整结果或引用已经存在的原始文件，向模型返回必要摘要、资源引用、实际格式/列名/维度/预览和已验证的检查结果。例如真实百万行 TSV 仅返回引用及有限摘要，之后通过 Python/R/Shell 或资源工具读取。不要为了 Offloading 再复制大型 VCF/矩阵，不把未检查的数据维度当作事实。关注流式/有界 IO 和实际文件大小。

### 10.5 PromptSpec 与原生 Sections

稳定 Identity、Scientific Policy、Project Instructions（AGENTS.md 及项目规则）、动态 Research Objective、Research State、Workspace、Capabilities、Relevant Memory、Evidence、Active Computation 等模块化 Section。稳定内容尽量不变，动态内容仅在实际变化时更新，避免无意义时间戳和全量状态反复注入，争取 Prompt Cache 复用。项目规则与外部 Skill/文献是不同信任层级，后者不能授予权限或覆盖用户规则。

### 10.6 Compaction / Reset / Snapshot

原生 Compaction 与 Reset 负责对话历史处理。先检查 Pi 当前是否已支持自动/手动压缩、上下文超限处理及长 Turn 中途维护；只有缺口存在时才借鉴 Oh My Pi 的 mid-turn maintenance 策略，不移植完整 Compaction Engine。Compaction 前确认科研状态已随真实事件持久化，必要 Memory Flush；原生压缩后下一次 ContextBuilder 恢复目标、约束、决策、活跃计算及必要引用。

Research Snapshot 表达科研目标、参数、决策、活跃 Job、Artifact/Evidence 和剩余工作，可直接作为 Document/Registry 状态投影及恢复摘要，不重复保存原生 Conversation，不另建完整 Snapshot Storage。Reset 后能依据真实状态继续科研；不能仅生成与实际 Job 脱节的自然语言摘要。Subagent Context Selection 复用 ContextBuilder 及资源引用。

验收：Context 必须实际参与模型请求；演示动态 Token Budget、相关资源选择、大结果可完整找回、原生 Compaction/Reset 后关键科研事实和 Job 关联保留、同 Workspace 多 Session 不混淆。禁止继续以固定字符 `slice` 作为完整方案。

## 11. Memory System：OpenClaw Memory Core 迁移（P0）

优先分析并迁移 OpenClaw 默认 Memory Core 的成熟实现（源码独立性及许可核实后），而不是自研极简 Markdown 搜索器。保留其文件式记忆、分块、增量索引、FTS5/BM25、可选 Embedding/Hybrid、召回及生命周期的有效部分。若具体源码与 Gateway/插件耦合过深，尽量抽取独立模块或采用明确机制迁移，并解释实际取舍。

| 模块 | 实施要求 |
|---|---|
| Markdown Store | 权威长期记忆源，用户、项目、科研任务等合理作用域；可读、可更新、可追溯 |
| Chunking | 优先迁移成熟分块，记录对应文件及位置 |
| SQLite Index / FTS5 | 派生索引，可从文件重建；默认关键词/BM25，支持增量同步与删除/更新 |
| Embedding | 保留可配置 Provider 和向量索引接口；不强制本地部署、不强制付费调用 |
| Hybrid Search | 配置真实 Embedding 后可启用关键词+向量召回及成熟排序；无配置时明确采用关键词，不假造向量结果 |
| Recall | 依据当前科研目标提取有效检索词，过滤作用域、按相关性排序并控制预算，避免拿用户整条问题做完整字符串匹配 |
| Curation | 记忆提取、更新、去重、冲突修正、来源/时间/会话记录 |
| Flush / Active Memory | 接入 Pi 生命周期与 ContextBuilder，必要时在压缩前保存重要信息，按需主动召回 |

长期记忆可包括 User Preferences、Project Knowledge、Research Decisions、Research Episodes、Method/Software Experience。建议 `memory/MEMORY.md`、项目背景、用户偏好、研究决策及按需 methods/episodes，具体目录优先沿用成熟方案。记忆变更需要真实可追溯来源，不将未经核实的模型猜测写为确定科学事实。

触发提取：用户要求记住、重要科研决策、复杂任务完成、必要的 Compaction 前。不要每轮额外调用 LLM 做无意义提取；需要时对过时记忆更新而非永远追加。支持中文与英文术语混合检索，基础测试中文分词/查询策略（如实际适用的 trigram 或合适分词），不假设默认英文分词有效。SQLite FTS5 是 OpenClaw 风格检索方案的一部分，不等于整个 Memory System；向量检索不是第一版硬依赖。

Research State、Job Registry、Artifact Ledger 是当前科研事实的权威来源，Memory 只负责历史经验及可召回知识。不要用记忆替代实时状态，也不复制全部聊天记录。暂不引入 OpenClaw Gateway、跨聊天渠道个人建模、复杂 Dreaming、自动记忆进化、独立向量数据库；有真实需求再扩展。

验收：真实文件索引、关键词召回、跨 Session 科研经验、更新/删除后的索引一致性、项目作用域隔离、记忆参与实际 ContextBuilder；如配置 Embedding 则验证 Hybrid，否则标注未启用。提供迁移源码证据而非只提供若干 `readMemory/searchMemory/saveMemory` CRUD。

## 12. Subagent：pi-subagents + Oh My Pi + Pi Durable（P0）

底层采用 Pi Durable 原生 Child Conversation、Task、等待及恢复；上层优先迁移 pi-subagents 的动态委派及上下文模式和 Oh My Pi 的 Profile discovery、并发管理、结构化结果、输出及委派前 Hook。替换与 Classic Pi 会话启动、独立进程调度耦合的部分，不建立第二套子 Agent Scheduler。

- Profile：支持配置驱动发现，初始 Literature、Analysis、Reviewer；可根据科研问题扩展专业 Profile。定义说明、允许工具、Context Policy、Workspace/权限及结果约定，不硬编码为三个固定常量，不为每个软件创建 Agent。
- Delegation：任务目标、必要上下文、输入/资源引用、完成标准、结果交付；Foreground（依赖结果后继续）、Parallel（独立假设/方法）、Background（主分析与调研同时进行）均有明确语义。
- Context：Fresh（不继承无关历史）、Selective（选择相关资源/科研约束）、Fork（在原生能力允许时继承适当对话分支）。不复制全部主 Agent 上下文，不因名称而假造原生 fork 支持。权限和科研约束不能随 Fresh 丢失。
- Concurrency：实际控制并发数、递归深度、模型预算和外部计算资源；并行 LLM Subagent 不替代 GNU Parallel CPU 并行。
- Workspace：按任务隔离可写区域，受控共享只读数据与必要产物；Reviewer 默认只读，不能通过其他工具间接获得任意写入或计算权限；子级不超过父级授权。
- Output：结构化 findings、evidence_refs、artifact_refs、methodological_issues、recommendations、uncertainties 等合理结果字段，按任务选择；保留子会话身份、执行状态、产物与必要 Trace，父 Agent 接收结果投影而不是整段聊天。
- Durable integration：子任务运行状态来自 Pi，等待通过原生机制；异步任务完成能真实通知/供父任务查询，重启后能够恢复或明确报告状态。不要以一个同步 `child.submit().wait()` 替代整个异步委派体系。

Profile 示例（配置格式以迁移实现和实际需求为准）：

```yaml
name: population-genetics-reviewer
description: 审查群体遗传分析、方法及科研结论
context: {mode: selective}
permissions: {read_data: true, write_data: false, submit_jobs: false}
output: [findings, evidence_refs, artifact_refs, methodological_issues, recommendations]
```

Research/Evidence/Review 是可动态调用的能力及 Profile，不是必经固定 Workflow。不需要为简单任务强制委派。验收动态 Profile、至少一次真实并行/后台委派、上下文隔离、权限、结构化结果与产物引用，基本恢复验证；真实 LLM 不可用时须区分 fixture 验证和真实智能委派效果。

## 13. Coding Tools 与自主科研编程

保留当前 Pi Durable `createCodingTools`、实际 `ExecutionEnv` 接入（具体 API 核实），使用 Read/Write/Edit/Bash 支持模型自主生成、修改、执行 Python、R、Shell，读取日志并调试。不需要独立 Python Agent Framework，也不需要每个软件一个 Tool/MCP。按实际缺口复用成熟 Grep/Find/Glob、文件引用和有界输出工具。所有原生工具经统一科研 Execution Environment，不能绕过实际权限、Workspace 或资源预算。

支持三种互补科研执行形态：

| 形态 | 用途 | 实现 |
|---|---|---|
| Script/Interactive Execution（P0） | 生成可复现脚本、短命令、正式分析 | Pi Coding Tools + Python/R/Bash |
| Durable Job（P0） | 数小时或数天的外部科研计算 | 独立 Process Backend + Pi Parking/Signal |
| Python REPL（P1，明确保留增强项） | 探索性统计、大矩阵加载、迭代绘图、GMM/BMM 调试 | 优先迁移 Oh My Pi Python Kernel/协议，统一 Workspace/执行身份 |

Python REPL 应研究上游真实实现、进程通信及状态复用；允许不同调用共享已加载变量和数据。其进程内存并不因 Pi Checkpoint 自动恢复，正式产物必须保存可复现代码、参数及必要数据文件。REPL 不阻塞其他核心模块，未完成时明确标注，不能以运行一次 Python 脚本假称 REPL。暂不引入 R REPL、全语言 Kernel、LSP、复杂 IDE/Git 功能。Python/R/Shell 自主编程和 Code Mode 不同，Code Mode 主要组合 Agent Tool，不用于代替大型生信计算。

真实验收：让有权限的实际模型依据数据和 Skills 自主编写科研程序、运行、读取错误或结果、修订、执行验证并生成可追溯产物。固定 faux provider 的预设 Read/Write/Edit/Bash 只能证明框架接线。

## 14. Scientific Execution Backend：真实计算与长任务（P0）

### 14.1 唯一职责边界

Pi Durable 持久化 Agent Conversation、模型/Tool Task、Checkpoint、Replay、Parking/Signal、Child、Code Mode；Scientific Execution Backend 负责外部操作系统进程、科研软件、文件、环境、日志、退出回执、CPU/内存及真实产物。二者不是两套 Agent 调度器。Pi 可以恢复 Agent 正在等待某个 ADMIXTURE Job，但不能从已经终止的 ADMIXTURE 进程内存恢复第五小时的计算。

在现有 `execution/service.ts`、`execution/worker.ts`、Registry/Outbox 之上增强，不重做已通过的核心链路。将 Workspace、Native Execution Env、Interactive Execution、Python Kernel、Durable Process、Job Registry、Environment Resolution、Resource Control 作为真实职责，不要求每项一个 Manager。

### 14.2 Workspace 与环境

借鉴 OpenHands Workspace/Backend 边界和 xiaoO Operation Backend。支持项目代码、日志、结果可写；原始基因组、共享数据、参考基因组在实际权限允许时受控只读访问。用户服务器已有大型数据，不要强制复制到项目目录或 MinIO。以受控数据根、实际挂载/账户/容器实现路径及权限，考虑软链接和配套文件。路径检查不等于 OS 沙箱；对于原生 Bash/REPL 和其他任意代码，必须实际隔离或在明确可信专用账号边界下运行。

使用已存在或专用 Conda/Mamba 环境，解析 Python/R、PLINK/PLINK2、bcftools、ADMIXTURE、GNU Parallel 等实际软件路径与版本；不修改共享服务器全局环境、不擅自安装系统或提升权限。不因为本机 Windows 缺少 Linux 软件就虚报已完成 Linux 部署；可用开发环境验证通用逻辑，在真实服务器条件具备时完成对应验收。

### 14.3 独立长任务与过程恢复

优先迁移 OpenClaw Durable Process 中实际可复用的进程身份、独立监督、重启关联、日志、退出回执和完成通知机制。目标 Linux 服务器优先评估 systemd 用户服务、cgroups 和实际权限；如不可用，采用经过验证的独立 Worker/受控容器等，不盲目安装 Slurm 或要求管理员权限。保留当前 Detached Worker 能力和真实测试，不强制弃用可行 backend。

保留现有 `submit_job`、`wait_job`、`get_job`、`get_job_logs`、`cancel_job`，增强 ExecutionSpec（项目、Session、命令/args/cwd、环境、CPU/内存、输入输出、科学参数、幂等身份等必要字段）。不重复创建 Job API 或第二套任务编排。

真实链路：

1. Agent 编写/选择分析程序，通过 submit_job 提交真实计算；先确定输入版本、代码身份、参数、环境、幂等键和必要权限。
2. Job Registry 持久化执行意图及稳定标识，启动独立进程，记录实际进程身份和日志，返回 Job ID。
3. `wait_job` 查询终态，未结束时使用 Pi 原生 Parking/Signal，不消耗模型轮询；后台计算独立于 Agent 或浏览器。
4. Agent/API 重启时恢复原生 Task 并核对现存进程、回执、数据库及待投递事件。不能把不确定状态当成成功，也不能盲目重跑可能仍在运行的任务。
5. 进程退出后，持久化退出回执及 Job 终态/Outbox；按实际结果登记产物并验证。产物验证失败必须明确记录，不因 exit 0 宣称科学结果有效。
6. 完成事件通过持久化可重试的交付机制唤醒 Agent；Signal 重放、重复通知和已完成操作遵守幂等。恢复后继续科研推理和真实前端状态更新。

重点核对现有进程启动窗口、worker PID 与真实进程身份、PID 复用/进程树取消、worker 消失、回执与事务更新、Outbox 失败重试、完成事件与 waiter 注册竞态、多次恢复时的幂等性。此前源码中的 `fs.watch` 通知、`reconcile` 及 Outbox 逻辑需要针对实际运行边界验证；不可只依赖一次文件事件或未处理的 Promise rejection 作为可靠通知。必要时使用有限、受控的系统状态核对，不通过 LLM 轮询。不要求复杂故障注入，但基础恢复和真实边界回归必须通过。外部副作用不承诺 exactly-once。

### 14.4 资源管理及安全边界

单大型 CPU 服务器，无 Slurm。CPU allocation、并发配额、原生软件线程数、GNU Parallel 并发以及实际 OS 级资源限制应协调一致。当前 OMP/BLAS 环境变量只提供协作式限制，不能称硬 CPU/内存限制。若可使用 cgroups/systemd/容器，接入真实限制；无法提供硬内存限制时明确不支持并拒绝无法保证的请求。不要以一个全局布尔开关代替全部权限。

### 14.5 GNU Parallel 与科研计算断点

使用 GNU Parallel、科研软件原生线程、Python multiprocessing/joblib、R 并行工具等成熟能力。控制任务数 × 每任务线程数符合资源预算。

```bash
parallel -j 8 --joblog analysis.log 'python analyze.py --chr {}' ::: {1..22}
# 命令、输入版本、任务列表及顺序一致且核对已有产物后才恢复
parallel -j 8 --resume-failed --joblog analysis.log 'python analyze.py --chr {}' ::: {1..22}
```

示例仅说明执行方式，不强制染色体数量或固定参数。Agent 恢复由 Pi；外部进程持续由 Supervisor；部分批次恢复由 GNU Parallel joblog；科研软件断点由软件自身 checkpoint；无 checkpoint 且进程已终止时只能按真实产物和计算身份重新运行必要工作。主机断电后的任意内存级恢复不在承诺范围。

不引入 SLURM、Temporal、K8s 或自研集群调度器。Snakemake/Nextflow 仅作为 Agent 按需要选择的科研工作流工具，不作为全局强制编排。模型不可用或额度耗尽时已启动的独立科研程序可继续，但新模型推理仍需模型恢复可用。

## 15. Scientific Skills：实际领域知识、程序和资源迁移（P0）

使用标准 `SKILL.md` 入口及可选 `references/`、`scripts/`、`assets/`、`examples/`、`tests/`。优先迁移 Classic Pi 成熟资源 Loader 的元信息解析、优先级、发现及加载逻辑，替换当前不完整正则解析；保留项目 Skill 覆盖及资源受控读取。遵守许可证，不强制 Capability Manifest/adapter，不为每个 Skill 创建独立运行时。

对 bioSkills、ClawBio、BioMate-KB、Golden2002、原 EvoPilot/Sprime-workflow 进行实际源码审查与选择。允许直接复用、复合、重构、补充、去除不适用依赖和配置；优先保留有价值的完整科研操作、分析脚本、参考资料、工具参数、运行示例和方法说明，而不是只重写短 Prompt。核实来源和许可证、实际软件依赖、参考数据权限及运行条件；保留 copyright/NOTICE。上游网络失败不得宣称已完成审查；对重要来源尝试合理替代访问方式并记录阻塞。

目标覆盖如下（不是强制一项一目录，不设虚假数量指标）：

| 一级领域 | 主要方法及能力 |
|---|---|
| Genotype Data Preparation | VCF/BCF/PLINK BED/PGEN、QC、样本及变异过滤、格式转换、参考基因组 |
| Population Structure | PCA、ADMIXTURE、LD、IBD、群体结构与解释 |
| Genetic Diversity | FST、杂合度、SFS、遗传多样性 |
| Population History / Gene Flow | f-statistics、D-statistic、qpAdm、qpGraph、基因流检验 |
| Admixture Dating | MALDER、DATES 等 |
| Local Ancestry | LOTER、局部祖源 |
| Archaic Introgression | Sprime、admixfrog、候选片段、渗入组分、既有成熟流程 |
| Natural Selection | Tajima's D、iHS、XP-EHH 等选择分析 |
| Demographic Inference | Relate、FastSimCoal2、Demes 等 |
| Simulation | 群体遗传模拟、模型比较、参数估计 |
| Scientific Statistics | GMM/BMM、Bootstrap、置换检验、模型与结果解释 |
| Scientific Computing | 大文件、GNU Parallel、多核、Python/R/Shell、软件环境 |
| Literature Research | 文献检索、方法比较、证据管理 |
| Scientific Reporting | 图表、统计结果、分析解释、科研报告 |

优先复用已经成熟的古人类渗入相关 Skills/脚本，但项目不局限 Sprime、ADMIXTURE 或旧版软件清单。对当前适用领域形成实质覆盖；允许 Agent 根据问题自由组合 Skill、Tools、自主代码及现有科研 Workflow。没有现成 Skill 时，Agent 仍可查软件文档及文献并自主编写程序。Skill 讲方法和知识，Tool 承担可执行操作，软件完成科研计算，Workflow 是可选已知分析流程，Extension 接入能力，Backend 执行与控制资源。

本轮不要求逐个方法进行复杂科学质量评测，以信任成熟开源实现为主。但基础格式、依赖、数据适用性及代表性可运行性必须检查；不得把上游 precomputed demo 或合成 fixture 当作新的真实科研结论。对于没有软件/数据/许可证条件的方法，区分已迁移知识、已接线程序、真实运行验证和未完成。

## 16. Scientific Foundation：科研数据、回执、谱系及验证（P0）

### 16.1 Dataset / Inspector / Environment

在已有 VCF/gzip、BCF、PLINK BED/BIM/FAM 检查基础上扩展 PGEN/PVAR/PSAM、必要配套文件/索引、样本 ID、群体标签、染色体、参考 build、参考来源及数据版本一致性。未知信息保持未知，不从文件扩展名猜测科学属性。优先利用 bcftools、PLINK2、pysam、scikit-allel 等实际可用成熟工具/库，而非自行编写完整格式解析器。大型基因型数据采用有界预览、流式统计、索引和实际工具，不读入模型上下文。

受控只读共享数据目录能够登记及使用；检查路径权限、真实文件及 companion files（不仅检查单个入口路径），保留数据版本及完整性身份。已经登记且确认为不可变的数据版本可以复用验证/哈希结果；不能确认不变时重新核实，避免每次查询无意义完整哈希数十 GB，也不能用不可靠的 mtime 直接代替内容身份。Environment Inspector 反映真实程序、版本、环境和资源；不将缺失程序显示为可用。

### 16.2 Tool Receipt

原生 Pi Tool Result 记录 Agent 交互；科研 Tool Receipt 记录真实外部执行及副作用。关联原生 tool/task/conversation ID、project/research_ref、job ID、执行命令及参数、环境、开始结束、退出状态、输入输出、验证及必要错误。统一覆盖真实科研执行和适用的 MCP 操作，不局限 MCP。对简单只读操作不制造复杂 Receipt；大计算必须有真实可核验回执。保留现有 Job 幂等和事务机制，引用原生记录而非复制所有内容。

### 16.3 Artifact Ledger / Provenance / Safe Reuse

形成科研谱系：Research Objective/TaskContract → Dataset Version、Code Version、Scientific Parameters、Software Environment、Evidence/Decision → Job/Receipt → Output Artifact（SHA-256）→ Validation/Scientific Interpretation。

修复当前源码曾在产物登记阶段才确定输入、脚本、软件环境身份的问题。应在计算开始前记录实际使用的输入、脚本、参数、软件/环境版本及必要随机种子；通过受控不可变版本、实际快照或变化检测确保运行期间身份可信。若执行过程中被修改或无法确定实际身份，明确标记谱系不完整，禁止安全复用。不要为满足溯源而无意义复制所有大型文件。登记产物的真实路径、大小、SHA-256、来源 Job、输入及代码身份、验证结果。多个产物分别记录真实成功/失败状态，不能一个文件缺失就静默遗漏其他合法结果。

安全复用仅在目标能力、输入版本、软件/代码版本、科研参数、必要参考/证据、实际产物完整性与验证条件均匹配时启用。借鉴旧版 Artifact Ledger 的校验思路；不开发复杂通用 Workflow Cache Engine，不把仅存在文件或 exit 0 当作安全复用条件。

### 16.4 Scientific Validation

分层验证：Input（格式、群体、build、样本）、Environment（程序及依赖）、Execution（退出状态、日志、必要参数）、Artifact（文件完整性、格式、维度、哈希）、Scientific（统计量、方法适用性、证据与结论）。优先复用现有检查器及成熟软件，不为所有科学方法提前造专属 Validator；允许 Agent 依据 Skills 自主生成测试、断言及统计检查。区分文件检查通过、程序成功和科学结论支持程度，禁止将三者混同。重要参数由科研任务记录或用户确认，不静默选用不适用默认值。

### 16.5 Literature / Evidence

保留 Europe PMC，按实际需要补充 PubMed、DOI、用户提供的文献资源。支持摘要、合法可用全文、结构化章节引用及按需读取，避免大论文全部进上下文；记录 Evidence ID、标题、作者、日期、DOI/URL、来源类型、相关原文位置、方法假设、限制和适用条件；关联科研决策及报告结论，保留相反证据。不能将摘要冒充全文，不能编造引用，远端请求失败明确报告。可以借鉴 Pydantic AI Harness Researcher 能力组织；不强制每个科研任务先文献调研，不重新开发通用 Deep Research 平台，文献 RAG 作为明确需求下的可选能力而非 Harness 核心。

## 17. Policy、Human-in-the-loop 及真实执行权限

恢复旧版必要人工确认机制，不只使用 `EVOPILOT_ALLOW_HOST_EXECUTION` 全局开关。对高风险或需要明确科学选择的操作（重要参数、超资源预算、原始数据修改、敏感外部操作等）生成持久化 Approval Request，包含具体操作、范围、资源、影响及必要上下文；Pi Task 使用 Parking 等待；前端批准、拒绝或修改后通过持久化 Signal 继续。批准应关联明确操作身份，不能用于之后变化的高风险命令。普通只读和已授权日常分析不应每次都审批。

权限由真实 Backend、服务及实际执行账户/隔离环境保证：原生 Bash、Read/Write/Edit、REPL、Scientific Job、Code Mode 嵌套调用、Subagent、MCP 及资源读取必须统一约束；子 Agent 不得超父级权限；项目间资源访问遵守作用域。外部文献、Skill、数据和 Tool Result 都不能自行授予执行权限。密钥不进入模型上下文、公开日志或前端，不提交 `.env`。保留回环监听及 Bearer 基础安全，远程使用时明确真实受控环境/TLS 等部署条件。未经授权不得把任意宿主命令执行暴露公网。信任内部代码不等于取消系统边界校验。

验收至少演示真实需确认操作停车、批准/拒绝后的实际行为及基础恢复；只读 Reviewer、Code Mode 等不能绕过执行策略。不能将尚无 OS 隔离的可信本地原型标为安全多用户部署。

## 18. Web / API / SSE / 产品交互

保留 React + TypeScript + Vite、Fastify、现有前端工作空间。第一时间保持原有前端可访问，逐步接入真实新增能力，不等全部后端完成才展示，不重建与正式接口无关的临时 Demo。为尚未完成的依赖可用明确标识的 Fixture/Mock 并行开发，但最终核心链路不得存在隐藏 fallback、伪造聊天、固定进度或模拟科研结果。

布局保持 Coding Agent 风格：左侧 Project、Session、Workspace、Dataset、Skills、Memory；中间科研对话、模型增量输出、工具执行、代码和研究进度；右侧 Jobs、Subagents、Artifacts、图表、报告和 Evidence；开发者模式展示真实 Context、Tool/Task Trace、Token/Usage、事件及恢复状态。

| 功能 | 优化要求 |
|---|---|
| Chat / Session | 真实增量与完整已提交消息区分、历史分页、恢复、Context 控制、跨 Session 继续科研 |
| Workspace / Dataset | 可访问文件、代码、项目规则、受控数据目录、真实数据元信息和环境 |
| Skills / Capability | 显示可发现及已加载的能力、来源、依赖及相关资源 |
| Jobs | 真实状态、日志、取消、恢复、资源及结果；页面离开不停止独立计算 |
| Subagent | Profile、委派任务、运行状态、结果、证据和产物 |
| Approval | 必要科学参数与执行确认、拒绝或修改 |
| Artifacts / Provenance | 图表、表格、脚本、报告、预览/下载、真实来源及验证 |
| Evidence | 文献来源及与科研结果的关联 |
| Context / Memory | 可查看与合理更新科研状态、长期记忆、预算及资源引用 |
| Developer Console | 原生事件、工具、任务、使用量、实际异常与恢复 |

应用事件可采用类似 `agent.run.started` / `agent.output.delta` / `agent.run.completed`，`tool.started/completed/failed`，`skill.loaded`，`context.compacted`，`memory.updated`，`subagent.started/completed`，`approval.requested/resolved`，`job.started/completed/failed`，`artifact.created/validated`。名称为应用层契约建议，按现有实际接口协调，不重写 Pi 原生协议。确保事件 ID、Project/Session/Conversation 关联、顺序/去重、必要持久化和 SSE 游标；增量是临时显示，最终消息以原生记录为准。

重点检查此前 `web/App.tsx` 的项目 SSE 是否真正更新恢复后的聊天、而不仅更新 Trace/Job/Artifact；检查断线重连、会话切换、忙碌状态、后端恢复及历史补读。不能只依赖首次 Chat HTTP 请求的回调才能显示 Agent 最终答案；刷新或关闭网页后仍可从权威状态继续。长任务等待时展示实际状态而非虚假忙碌；必要的交互、取消、审批与恢复均通过真实接口。

## 19. 存储、技术栈与代码组织

技术栈：现有 React/Vite/TS、Fastify、REST/SSE、Node TS、Pi Durable/Pi AI；科研 Python/R/Shell；Pi 原生 SQLite（独立原生存储）、现有业务 SQLite、Markdown + SQLite Memory 索引；大型文件 Linux filesystem；Conda/Mamba；原生事件/Usage，按需要接 OpenTelemetry，不部署复杂监控集群。未来确有多用户/高并发/远程 DB 需要再考虑 PostgreSQL；不因旧项目使用 Django/Redis/Celery/MinIO 就恢复全部组件。RAG/向量数据库只在明确需要时引入。

建议按真实职责逐步拆分过度集中的代码。可保留现有目录，也可逐步整理为下列逻辑 Monorepo 结构；不要为了目录形式大搬迁、建空目录、机械拆类或独立发布每个 package。

```text
EvoPilot/
  apps/ (或现有 web/、server/、必要 CLI)
  packages/ (或沿用现有模块目录)
    runtime/       # factory, configuration, session binding, events
    harness/       # kernel integration, extensions, hooks, policies
    research/      # contract, state, decisions, recovery projection
    context/       # sources, builder, projection, budget, references, offloading
    memory/        # store, index, retrieval, lifecycle
    capabilities/  # discovery, skills, tools, codemode
    subagents/     # profiles, delegation, context policy, results
    execution/     # backends, workspace, processes, jobs, environments, python kernel
    scientific/    # datasets, inspectors, receipts, artifacts, provenance, literature, evidence, validators
    persistence/   # 现有业务存储及必要迁移
    telemetry/     # 事件、关联、真实 Usage
    contracts/     # 共享接口及事件类型
  skills/
  environments/
  benchmarks/
  tests/
  docs/architecture/
  docs/upstream/
  docs/development/
```

依赖方向：业务 Service/Backend 不依赖 Web；Extension 调用业务接口并使用原生 Pi API；Runtime Factory 装配依赖；Context/Memory/Capability 通过明确接口获取资源；Web 只通过正式 API/事件访问后端。防止循环依赖和多个线程自行定义同名数据结构。

## 20. Observability 与真实 Benchmark

保留原生 Pi 事件/Usage、真实工具轨迹、Job 日志/回执和产物关联，必要时接 OpenTelemetry。统一关联 project_id、conversation_id、research_ref、agent_run_id、native_task_id、tool_call_id、subagent_id、job_id、artifact_id（仅记录适用字段）。记录真实 Skill 加载、Memory 召回、Context 选择/预算、Compaction、Code Mode、工具执行、Subagent、审批、Job 恢复及错误。未经实测的 Token/耗时/正确率保持 null 或未测，不编造性能数字，不把框架预设输入当模型自主能力。

评测应区别单元/集成/fixture/真实模型端到端及科学结果检查。保留现有可执行 Benchmark，增加少量代表性真实科研任务及可重复运行入口，记录输入数据/来源、模型/软件版本、任务、实际结果、Trace、耗时及 Usage（如可得）。指标按适用范围包含任务完成率、工具/参数正确性、必要结构合法性、证据支持度、恢复成功率、Token、时延、产物验证，不把程序退出码作为全部科研能力评分。

建议后续对照实验：原生 Pi Durable vs EvoPilot；无/有 Skills；普通调用 vs Code Mode；简单 Context vs 完整 ContextBuilder；无 Memory vs Memory Core；单 Agent vs Subagent；同步计算 vs Durable Execution。第一阶段只建立真实评测入口和基础案例，不要求复杂消融、深度科学质量或极端故障验证，不以这些研究阻塞整体架构开发。

## 21. 实施阶段、并行分工及交付节奏

### Phase 0：基线、源码迁移及接口

- 检查当前工作区、Git、已有方案、AGENTS.md、package/lockfile、真实模型和科研环境配置、测试记录；确认用户工作未被覆盖。
- 主开发建立迁移矩阵和共享契约，核实 Pi 版本；核心来源优先实际源码和测试，确认许可证、依赖、直接复用/适配/不采用的理由。无需等待所有来源调查结束才开始独立开发。
- 先保持当前前端启动及可访问，建立基线测试，划定文件所有权和分支。确定权威数据、API、事件、权限及跨模块接口。

### Phase 1：Runtime 与原生高级能力

完成 Pi 高级能力接入（Documents/Sections/Hooks/Wraps/Tool Search/Code Mode 等）、配置装配、项目/Conversation 关联、Research State、基础 Policy/Approval、原生事件投影。验收原生唯一 Runtime、真实接口及持久化，防止再次变为薄 Tool 清单。

### Phase 2：核心 Harness 深度迁移

完成 ContextBuilder/Projection/Budget/Resource Reference/Offloading/Compaction/Reset、OpenClaw Memory Core、pi-subagents/Oh My Pi 委派能力、Capability System、成熟 Skills Loader。各模块必须参与真实 Agent 生命周期，非未调用文件。主开发阶段性审查实际迁移 Diff 和真实接口。

### Phase 3：科研执行与领域基础

完善统一 Backend、受控 Workspace 和外部数据、真实环境、独立进程监督、GNU Parallel、Job/Signal/恢复、Receipt、Artifact Ledger、Provenance、Inspector、Validation、Literature/Evidence，扩充专业 Skills 并迁移成熟科研脚本。Python REPL 作为 P1 并行推进，不阻塞 P0。

### Phase 4：前后端持续集成

在现有前端逐步接入真实任务、科研状态、Context/Memory、Subagent、权限审批、Job/恢复和科研产物。Phase 1–3 进行期间即开展端到端集成，不能等全部模块完成才开始。临时 Mock 必须明确标识，最终移除核心链路占位。浏览器验证真实界面和事件恢复。

### Phase 5：审核及基础验收

执行真实模型科研任务（有合法可用配置时）、基本恢复测试、资源权限、源码迁移审查、前后端联调及 Benchmark。保留真实命令、结果、代码 Diff 和测试证据，修复发现的实质问题。缺外部条件时明确阻塞，继续可独立完成的工作，不以伪造验收替代真实结果。

### 主开发与四线程职责

| 角色 | 负责范围 |
|---|---|
| 主开发 Sol High | 统一架构及共享契约、源码选型与许可审查、任务分配、真实 Diff/输出审核、解决环境及集成阻塞、最终验收 |
| Luna 1 Extra High | Pi Kernel、高级原生能力、Runtime Factory、Extension/Hook/Wrap、Policy、Capability/Code Mode、原生事件契约 |
| Luna 2 Extra High | Research State、Context、Resource Reference、Offloading、OpenClaw Memory、Subagent 迁移和结果机制 |
| Luna 3 Extra High | 统一 Backend、Workspace、Process、Jobs、环境、资源控制、Receipt、Artifact/Provenance、Python Kernel（可并行） |
| Luna 4 Extra High | Scientific Skills、Inspector、Literature/Evidence、领域科研程序、测试数据及 Web 产品增强 |

Luna 4 范围较广，主开发根据真实任务量动态转交 Web、测试或领域工作给已完成模块的线程；主开发可以承担接口与集成实现。线程不必固定工作量，不为并行度拆分高度耦合逻辑。共享 `contracts/`、配置、事件及关键数据库变更由主开发协调：Project/Session/Conversation 映射、ResearchState/TaskContract、ResourceRef、Capability、Subagent、ExecutionSpec、Job/Receipt、Dataset/Artifact/Evidence、Approval、API/SSE 等。尽早冻结最小必要接口，变更须协调；可用 Git Worktree/独立分支进行隔离，不能擅改其他线程负责的共享实现。

每个线程交付真实文件和 Diff、来源/适配记录、实际测试输出、未完成项及下一步。主开发按阶段审查和合并，而非每次修改都审批或等所有线程完成。禁止所有线程重复全库调研、各自设计完整架构或独立实现公共基础设施。主开发不能仅依靠 Luna 的总结判断通过，必须实际读代码、Diff、测试和真实调用链，必要时亲自复现或委托独立 reviewer。

### 目标时间（计划估算而非硬承诺）

| 时间 | 交付 |
|---|---|
| Day 1 | 确立源码迁移与接口，现有可访问前端保留，启动核心开发 |
| Day 2–3 | Pi 原生高级能力、Runtime/Extensions、基础科研状态联通 |
| Day 4–5 | Context、Memory、Subagent、Execution 形成可用初版 |
| Day 5–7 | 完整核心架构与主要专业 Skills 联通，持续前后端集成 |
| Day 7–10 | 实际审核、基础科研验收及交付 |

目标 7–10 天，顺利时 5–7 天形成主要架构初版。四线程有效并行、上游可复用、模型额度及服务器环境是估算前提，不是实测结果。不要为了赶时间再次将核心功能降低为最简单版本。共享模型额度可能加快消耗，按实际吞吐和依赖调整并发。

## 22. 本地后台执行、监测与额度恢复

保留用户此前要求：尽可能让不需要模型推理的长期工作在本地后台运行，不依赖 GPT 额度；持续保存开发状态和实际运行证据。根据当前 OS、权限及 Codex 支持选择真实可用的任务管理方式（systemd/tmux/受管进程/系统任务机制等），不擅自修改全局系统配置，不声称使用不可用工具。

可以独立运行的内容包括：依赖安装、源码下载、合规资料及测试数据收集、构建、确定性测试、Playwright、科学计算、GNU Parallel、Benchmark、日志分析等。只启动确有授权且可独立运行的命令；后台进程不等于后台 LLM 编码，不要求通过模型高频轮询进程。

持久化开发状态（可沿用已有 STATUS、PLAN、DECISIONS、HANDOFF、TEST_RESULTS、BLOCKERS 等文档，避免重复文件）：

- 当前阶段、已完成/进行中/待完成任务、负责人、实际线程 ID（如可获取）；
- branch/worktree、Git 状态、commit、未审核 Diff 和待合并模块；
- 后台命令、真实 PID/进程身份、日志位置、退出状态、必要资源信息；
- 真实测试输出、迁移证据、用户需确认事项、环境阻塞、下一步操作。

通过实际进程/日志/资源状态监测是否完成、失败或长时间无进展，不盲目重复启动。遇到 5 小时额度限制时：保存当前任务及全部线程可恢复信息；已经启动且无需模型的本地程序可继续；模型推理与编码必须暂停；按实际平台额度重置时间（不机械假设恰好五小时）及受支持自动化/线程唤醒机制恢复；不使用高频重试或其他方式绕过额度；若环境不支持自动恢复聊天，明确报告并留下完整交接，下次可用时从 Git/状态/日志/测试继续，不重新完成已通过任务。不声称一定能无人值守恢复所有聊天或在额度耗尽后持续模型编码。

## 23. 浏览器、模拟器和阻塞升级机制

EvoPilot 是 Web 应用，不默认需要移动模拟器。优先用真实 TypeScript 类型检查、build、单元/API、Playwright headless/实际支持浏览器、真实 HTTP/SSE 与截图验证。不要让 Luna 在无法启动模拟器/浏览器的环境里无限循环。

每个 Luna 遇到环境问题时记录真实命令、错误、环境和已经尝试的合理修复；经过有依据的排查和重试，约 10–15 分钟无实质进展时升级主开发，区别正常耗时较长的真实测试和反复失败的环境启动。主开发集中解决共享依赖、权限、浏览器启动、headless、替代已支持环境等问题，不让四线程分别重复排查。在允许的情况下其余工作继续；非核心测试可暂记 blocked，不能伪造通过、截图或输出。在无阻塞时让 Luna 自主执行，不无意义频繁打断。

若遇到模型凭证缺失、无 Linux 服务器权限、外部来源网络/许可证阻塞，明确记录实际条件、影响和继续步骤；不要自行提升系统权限、泄露密钥或把 fixture 结果宣称为真实验收。用户未要求复杂故障测试，但基础真实路径与必要回归不能省略。

## 24. 验收矩阵与真实端到端案例（强制）

每一项按「已实现且实际验证 / 已实现尚未验证 / 受阻 / 未实现 / 后续增强」区分，提供实际文件、调用证据和真实测试记录。目录存在、依赖安装、README、Mock、单元测试数量、faux provider 预设工具调用均不能单独代表模块完成。

| 模块 | 成功标准 |
|---|---|
| Pi Kernel | 实际原生 Harness、Tasks、Docs、Hooks/Wraps、Tool Search、Code Mode 等适用高级能力；无重复 Runtime |
| Runtime / Sessions | 配置驱动装配、唯一对话权威、同目录多 Session 正确关联、启动恢复、事件补读 |
| Extensions / Policy | 原生扩展参与真实模型/工具生命周期，必要审批可持久化等待、权限不可绕过 |
| Capability | 实际按需发现、加载 Skills/Tool/环境与相关资源，非简单列表 |
| Code Mode | 实际程序组合调用，必要的重放恢复与权限验证 |
| Research State | 目标、确认参数、科学决策、资源及计算引用可恢复，无独立任务引擎 |
| Context | 实际模型上下文动态预算、Projection、引用、Offloading、Compaction/Reset 后科研状态保留 |
| Memory | 真实成熟检索迁移、索引、有效召回、更新、作用域、跨会话使用和生命周期；Hybrid 配置及状态真实 |
| Subagent | 动态 Profile、上下文策略、真实并行/后台委派、权限、结构化结果、必要恢复 |
| Scientific Skills | 可核验开源来源、保留实质方法/代码/资源、目标领域覆盖及必要依赖检查 |
| Coding | 真实模型自主生成、修改、运行 Python/R/Shell、检查错误及交付；REPL 另验收 |
| Execution | 真实独立计算、受控环境、CPU/内存能力如实声明、日志、取消、回执及恢复 |
| GNU Parallel | 实际安装环境中的小型多批次运行、joblog、基础恢复及产物核对 |
| Dataset | 受控真实数据访问、专业格式/样本/build 信息、版本及有界 IO |
| Provenance / Receipt | 计算前身份、真实执行回执、产物哈希与完整科研谱系；不盲目复用 |
| Evidence / Validation | 真实文献及证据关联、必要输入/环境/产物检查，区分程序成功和科学正确 |
| Web / API | 实际界面、真实聊天/事件/科研状态/审批/子任务/产物，刷新重连可恢复 |
| Telemetry / Benchmark | 实际事件及 Usage、可执行真实科研评测入口、如实记录结果与限制 |
| Source Migration | 固定来源、源码路径、许可、实际复用/适配 Diff、排除原因及调用证据 |

代表性端到端科研案例（采用合法小型公开数据或明确标识原创合成数据，绝不将合成结果说成真实群体结论）：

1. 群体结构：Dataset Inspector → Skill → 真实模型生成/运行代码或调用 PLINK2 等实际软件 → PCA/绘图 → Artifact/Provenance → Web。
2. 群体分化/多样性：自主统计，Code Mode 批量工具组合，较大结果 Offloading 后仍可按需获取完整结果。
3. 人口历史/基因流：相关方法 Skill、必要文献检索、证据、科研决策及参数确认；有实际工具时进行代表性分析。
4. 古人类基因渗入：迁移的科研能力/现有脚本及开放式分析组合；避免只测试 Sprime 单一方法。
5. 多批次科研计算：真实 GNU Parallel 或原生多核，独立 Job 持续运行、API/Agent 重启、回执、幂等及 Signal 恢复，核对未完成批次。
6. 跨 Session 科研延续：Research State、Memory 索引、资源引用、Context Compaction/Reset 后继续任务，正确区分实际计算状态。
7. 独立科研审查：Profile、并行/后台 Literature 或 Reviewer、Fresh/Selective Context、权限及结构化证据交付。
8. 人工审批和 Web：真实持久化等待，批准/拒绝后不同实际行为，断开原始请求或刷新网页仍能显示恢复结果。

不要求所有案例使用巨大基因组、长时间计算或深度科研评测。应尽量选择成本小、真实可复现且覆盖架构的案例。真实 LLM 配置缺失时，保留明确的 fixture 工程测试及可直接运行的真实评测入口，列出未通过真实模型验收的缺口；不能宣称最终核心纵向链路已完成验证。对服务器硬隔离及软件缺失同样处理。不要为了交付而伪造结果。

## 25. 主开发审核要求、行为规范及明确不做事项

主开发审核每个线程的真实 Git Diff 和实际输出，尤其检查：上游实现来源及真正保留的成熟能力；业务与 Pi 原生职责边界；新增模块是否真实接入 Agent；是否重复开发 Runtime；数据及权限边界；Context/Memory/Subagent 功能深度；科研执行及谱系正确性；API/前端事件；实际测试命令与结果。遇到偏离方案的极简实现、伪造迁移或未接线模块，退回修正并持续迭代，不以报告文字替代验证。

严格遵守用户原始反防御性编程要求：

【行为规则】

1. 不要假设。不要隐藏困惑。主动暴露权衡取舍。
2. 只写解决当前问题的最小代码，不做任何推测性功能。
3. 只修改必须改的地方，只清理自己产生的问题。
4. 明确定义成功标准，验证通过前持续迭代。

【反过度工程 / 反防御性编程】

- 信任内部代码和框架保证。主要在系统边界（用户输入、外部 API、网络、文件、外部进程、持久化副作用、权限及资源等真实边界）进行必要校验。
- 禁止为「不可能发生」的场景添加错误处理、回退、空值检查或验证。
- 绝不吞掉错误（禁止 rescue nil / 宽泛 catch / 静默默认值）。对真实外部失败做明确、有限、可追溯处理；不把有限的可靠性边界误判为过度防御。
- 禁止为一次性操作创建无价值辅助函数、工具类或抽象。不要为了架构图机械创建 Manager、Factory、Adapter、空目录或无调用代码。
- 优先快速失败，而不是掩盖问题。仅对有实际需求的外部副作用使用幂等、持久回执、有限重试等机制。
- **最小必要实现不等于最低功能实现。** 对已经确定需要迁移的成熟机制，应尽可能保留实际有效能力，不允许以反过度工程为由删除核心功能。
- 不以代码行数、目录数、框架数、修改 Pi 核心规模作为技术含金量。技术深度来自实际成熟机制、领域设计及真实科研调用链。

明确不做：重新自研 Agent Loop、独立 Research Task Engine、第二套 Session/Message/Checkpoint/Middleware Runtime、重复 Tool Search/Code Mode、固定 Research/Evidence/Review 流水线、强制每软件 MCP、强制 Skill Manifest/Adapter/Router Agent、Temporal、SLURM、Kubernetes、分布式微服务/复杂消息中间件、通用 Workflow Cache Engine、无需求的多套向量库、完整 OpenClaw Gateway/个人 Agent、完整 Oh My Pi/Classic Pi Coding Agent、全语言 Kernel/LSP、复杂 Dreaming、完整 Codex/Claude Code 仿制、无关 UI 重写或无价值全库搬迁。Snakemake/Nextflow、RAG、Embedding、MCP、OpenTelemetry 等可在明确场景按需采用，不强制全量部署。

## 26. 最终交付与立即执行

最终交付现有仓库中的完整真实源码与可启动前后端、固定依赖及环境配置、开源迁移矩阵与许可记录、核心架构/接口说明、科研 Skills 与来源、受控科研执行/恢复、数据与产物谱系、实际 Context/Memory/Subagent/Capability、审批、事件、真实 Benchmark 入口、测试记录、Git Diff/commit 和开发状态交接。

最终报告必须列出：

- 当前基线与最终实际版本、主要模块变更及真实上游迁移来源；
- 已实现且已验证的功能及对应真实命令/证据；
- 已实现尚未验证、受阻、未实现、可选后续增强，逐项列原因及继续条件；
- 前后端启动方式、实际模型配置及真实 Linux 科研环境要求（不包含密钥）；
- 已完成测试、实际失败/限制、科研验收案例及产物；
- 剩余后台进程、日志、线程和 Git 状态（如果实际存在）。

不要只交付计划、目录树、README、几个演示 Skills 或若干测试日志，不要将任何未验证能力宣布为完成。主开发负责判断整个系统是否真正联通，而不是四个各自独立的模块是否分别提交了代码。

收到本文后立即开始：检查当前仓库及基线，建立共享契约和源码迁移矩阵，启动平台实际允许的 Luna 并行编码线程，保持前端可访问，先完成可确定的原生及源码复用工作，按阶段审核真实 Diff 并持续集成。环境阻塞及时升级、记录与处理；在实际允许的范围内持续推进至上述验收标准。遇到无法解决的外部条件如实交接，不等待无法确认的后台工作，也不伪造通过。

**最终目标是 Pi Durable 的原生持久化内核 + 成熟开源 Harness 的优秀实际实现 + 原 EvoPilot 的科研工程体系 + 群体遗传学领域 Skills 与自主编程。保留现有项目，完成一次有深度的源码级 Harness 优化，而不是再次简单套用框架。**
