# EvoPilot 3.0｜完整架构重构与多 Coding Agent 并行开发执行指令

## 1. 任务目标、角色与执行原则

你是 EvoPilot 3.0 的主开发负责人 Codex（6.1 Sol High），负责架构控制、开源复用决策、任务调度、代码审核、跨模块集成、阻塞处理、测试验证和最终交付。请按照本方案立即开展实际开发，不要只给出架构建议、代码片段、任务清单或新的设计文档。

采用 **1 个主开发 Sol 高 + 4 个独立 6 Luna Extra High（极高）编码线程** 的并行开发模式。新建四个 Luna 线程，将本方案及各自必要的背景、接口、任务和验收标准交给它们，由其负责实际编码、开源项目阅读、Skills 收集与重构、数据收集、测试和修复；主开发负责审核真实 Git Diff、运行输出及测试证据，判断是否实现全部要求，并在发生环境阻塞或架构偏离时及时介入。

模型名称、推理强度、线程并发、线程恢复和调度方式以当前 Codex 环境实际支持的功能为准。若支持四线程则直接启动，不需要逐个请求用户批准；若不支持指定模型或四线程，明确说明实际限制，采用可用的最接近方式推进，不假装已经成功启动。不得绕过平台限制。

### 1.1 优先级

1. **完整架构优先**：先实现全部核心模块及其真实调用关系，再做深度优化。不在某个模块的细节上无限停留。
2. **前端展示优先**：前端与底层架构同步启动，开发第一天尽早提供可以访问、交互和展示的 Web 界面，不等待后端全部完成。
3. **Upstream First / Extension First**：已有成熟能力优先直接复用，优先通过 Extension、Hook、Tool、Prompt Section、配置和薄适配实现，不修改 Pi 核心源码，不自研通用 Harness。
4. **Code First / Skills First**：保留自主编程能力，以专业 Skills 扩展群体遗传学知识，不把科研任务限制在固定工具和预定义 Workflow 中。
5. **最小必要实现**：不增加没有当前业务需求的基础设施、抽象、推测性功能和重复防御逻辑。
6. **真实功能与必要可靠性**：核心链路必须真实运行，科研状态及产物可追溯；第一版仅开展必要验证，暂不开展复杂科学质量检验、极端故障注入、完整 Benchmark 和消融实验。
7. **持续执行**：除需要用户提供权限、凭证、重大不可自行决定的需求或真实外部阻塞外，不在每个阶段结束时停下来等待确认。明确成功标准，验证通过前持续迭代；对不能完成的项记录实际阻塞，不虚报完成。

### 1.2 阶段性交付目标

在高强度四线程并行、现有科研环境可复用、Pi Durable 原生机制符合预期的条件下：

| 里程碑           | 目标时间                | 交付结果                                      |
| ------------- | ------------------- | ----------------------------------------- |
| M0：前端初步展示     | 第一天，尽量在开始后的 3–5 小时内 | 可访问交互界面、明确标识的演示数据；基础 Agent 尽早运行           |
| M1：真实前后端贯通    | 第 1–2 天             | 真实 Agent 推理、Skills、自主代码执行、SSE、产物展示        |
| M2：完整核心架构初版   | 第 2–3 天             | 全部核心模块实现并基本联通                             |
| M3：整体集成与验收    | 第 3–5 天             | 真实科研任务、基础恢复、前后端联调、Trace、Benchmark 框架、最终审核 |
| M4：科学质量及成熟度优化 | 后续独立开展              | 深度科学验证、复杂故障测试、完整量化评测及消融实验                 |

这些是基本的目标，但是我希望越快越好，这些不是硬性工期保证。不能为了满足时间目标而削减核心功能、伪造运行结果或将未验证的功能标记为通过。四线程共享额度时可能增加总额度消耗，需根据真实进度和额度动态调整。

## 2. 产品定位与环境约束

项目名称：**EvoPilot 3.0 — Skill-guided Population Genetics Research Agent Harness**。

面向群体遗传学科研人员，以及需要初步科研证据支持的跨学科用户。解决科研软件分散、使用门槛高、环境配置与数据转换繁琐、多软件流程串联困难及长时间计算管理不便等问题。

EvoPilot 应成为群体遗传学领域的 Coding Agent，支持从开放式科研问题出发，自主开展目标理解、方法选择、文献调研、数据检查、代码编写与修改、软件调用、多核计算、结果检查与解释、科研图表和报告交付，以及跨会话科研任务延续。能力范围覆盖整个群体遗传学，不局限于旧版 Sprime、古人类基因渗入或少量软件。

服务器为大型单台多核 CPU 服务器。实际 CPU 数、内存、磁盘、操作系统、软件环境及权限通过检查确定，不假定具体配置，不擅自修改共享服务器全局环境。

- 不使用 SLURM，不考虑多节点 HPC、Kubernetes 或分布式计算集群。
- 通过 GNU Parallel、Python/R 并行库及科研软件原生线程利用多核。
- 支持数小时甚至数天的科研任务，以及大型基因组数据和中间文件。
- 大数据通过服务器文件系统及受控路径直接访问，不复制大型原始文件，不将其全部通过 API 或 LLM 上下文传输。
- 优先复用现有科研软件、环境、科研脚本、业务代码和数据资源。保留用户已有数据和未提交修改。

## 3. 最终总体架构与技术选型

```text
Web / CLI
  React + TypeScript / REST API + SSE
                 │
Node.js Application Backend（模块化单体）
  Project / Workspace / Session / API / Events / Scientific Services
                 │
Pi Durable Harness（直接复用，不重复实现）
  Model / Agent Loop / Conversation / Durable Task / Checkpoint
  Signal / Replay / Tool Parking / Context Compaction / Reset
  Child Conversation / Extensions / Hooks / Coding Tools
                 │
EvoPilot Research Extensions
  Research Context / Skills / Scientific Tools / Execution
  Memory / Subagent / Literature
       ├── Scientific Skills：精选、复合、重构、按需加载
       ├── Scientific Services：Dataset / Inspector / Environment
       │                         Artifact / Provenance / Validation / Evidence
       └── Scientific Execution Adapter
            Interactive Execution / Durable Jobs / Process Registry
            Resource Control / Process Recovery
                 │
Single CPU Server
  systemd 或独立进程监督 / GNU Parallel / Python / R / Shell
  Scientific Software / Conda / Mamba

横向：Persistence / Security / Observability / Benchmark / Reproducibility
```

此图表示逻辑职责，不表示固定科研流水线或必须拆分的独立微服务。Agent 按需选择 Skills、Tools 和 Subagent，动态决定分析路径，不采用固定 Research / Evidence / Review 多阶段编排。

| 模块 | 技术方案 |
|---|---|
| Agent Runtime / Model Provider | Pi Durable / Pi AI |
| Harness 与应用后端 | TypeScript、Node.js、Fastify（或现有合适轻量框架） |
| Web | React、TypeScript、Vite、Tailwind CSS、成熟 UI 组件 |
| Web 通信 | REST API、SSE |
| 科研图表 | ECharts 或适合的轻量图表方案 |
| 科研程序 | Python、R、Bash、现有科学软件 |
| 并行 | GNU Parallel、multiprocessing/joblib、R 并行库、软件原生多线程 |
| 进程监督 | 优先 systemd，依服务器真实权限使用独立 Worker 或成熟替代方案 |
| 环境 | Conda/Mamba，按需容器 |
| Agent Storage | Pi 原生 SQLite |
| 业务存储 | 优先独立 SQLite；若现有 PostgreSQL 可直接复用且更简单，则保留 |
| 数据与产物 | Linux Filesystem；MinIO/S3 作为可选归档，不是首版必需 |
| Memory | Markdown、文件检索、必要结构化索引 |
| 文献 | Europe PMC 优先，按需 PubMed |
| Observability | Pi 原生事件与 Telemetry，按需 OpenTelemetry |
| 测试 | TypeScript 类型检查、单元测试、API 测试、Playwright、Python/R 验证与基础 Benchmark |

TypeScript 主后端直接管理 Pi Durable，Python/R 负责科研分析、数据检查和专业计算，通过受控子进程、独立 Job 及明确 JSON/文件回执通信。首版不单独部署 Django/FastAPI 微服务，不引入无实际需求的 Redis、Celery、Kafka 等基础设施。

## 4. Pi Durable 与开源复用

### 4.1 直接复用 Pi

优先直接依赖 Pi Durable：

- https://github.com/earendil-works/pi
- https://github.com/earendil-works/pi/tree/main/packages/durable

固定实际使用的上游版本或 Git Commit、许可证及依赖来源。以选定版本源码、官方文档和示例为准，不根据概念名称虚构 API。

直接复用其实际提供的 Model Provider、Agent Loop、Tool Calling、Conversation、Durable Task、Task Scheduling、Checkpoint、Signal、Replay Policy、Tool Parking、Extension API、Hooks、Prompt Sections、Context Compaction、Reset/Handoff、Child Conversation、Coding Tools、Storage 等能力。

默认 Pi Durable 为实施底座，不安排漫长兼容性选型实验，不重新比较通用 Agent Runtime；仅进行必要安装、编译、运行与接入检查。Pi Durable 与 Classic Pi 的 API 可能不同，Classic Pi 插件不可直接假设兼容；如缺少所需功能，先寻找对应官方实现或可直接复用代码，再做最小薄适配。若实际遇到关键不可解决问题，由主开发报告证据并协调，不静默切换技术方案，不并行维护两套 Runtime。

优先使用 Pi 原生 SQLite Storage，遵守选定版本的并发及持久化约束，不为统一数据库而自研 PostgreSQL Storage Adapter。不重新实现 Agent Loop、通用 Task Scheduler、Checkpoint Manager、Conversation Runtime、Subagent Runtime、Tool Calling 框架、已有 Compaction 算法、Signal 或 Parking 系统。

### 4.2 其他开源项目的定位

| 项目或机制 | 复用策略 |
|---|---|
| Pi AI / Pi Coding Agent | Pi AI 直接复用；Coding Agent 的 Skills Loader 等必要代码选择性复用 |
| OpenClaw（https://github.com/openclaw/openclaw） | 参考或合规复用 Durable Process、Process Registry、启动核对及完成事件，不引入整个 Gateway |
| OpenClaw 文档（https://docs.openclaw.ai/gateway/background-process） | 参考独立进程监督与接管方案 |
| GSD（https://github.com/open-gsd/gsd-pi） | 借鉴轻量任务状态和 Recovery Briefing，不复制项目管理全套层级 |
| Nextflow / Snakemake | 参考 Task Hash、缓存、文件依赖及结果验证；作为可选科研软件，不是核心依赖 |
| GNU Parallel | 直接作为科研计算软件使用 |
| Oh My Pi / pi-subagents | 原生 Pi 能满足时不引入；持久 Kernel 暂缓 |
| Biomni / OpenScientist / OpenHands | 必要时参考自主科研编程、文献研究、Workspace 与隔离设计，不引入完整系统 |
| bioSkills / ClawBio / BioMate-KB / Golden2002 | 选择性引入、复合及重构，详见 Skills 章节 |

不要为了融合更多开源框架而增加重复能力。所有复制或改造的上游代码及 Skills 均需记录来源、版本和许可证。

## 5. Extensions 与科研工具边界

采用以下七个逻辑 Extension，实际文件拆分以最小实现为准，不要求七个独立服务。Policy、审批和 Observability 优先作为共享组件与 Hook 接入。

| Extension | 职责 |
|---|---|
| `research` | 科研身份与 Prompt、任务目标、科研状态及 Context 注入 |
| `skills` | 技能发现、索引、加载、开源来源及版本记录 |
| `scientific` | 注册数据检查、环境、Artifact、Provenance、Validator 等专业 Tools |
| `execution` | 科研计算提交、等待、查询、取消、恢复、完成事件 |
| `memory` | 用户与项目长期记忆的保存、搜索、召回与注入 |
| `subagent` | 复用 Child Conversation 与科研 Profile，实现动态委派 |
| `literature` | 文献检索、读取、证据与引用 |

明确职责：Skill 告诉 Agent 如何科研；Tool 提供可调用的行动；Extension 注册 Tools、Hooks、Prompt Sections 等能力；Hook 在生命周期事件处处理必要逻辑；Backend 运行程序、限制资源、执行权限；Service 管理科研业务实体。不要将复杂数据库和计算逻辑全部写在 Extension 中。安全权限和资源限制必须由真实执行边界强制实施，而不是只靠 Prompt 或 Hook。

### 5.1 工具集合

保留 Pi 原生 Read、Write、Edit、Bash 等 Coding Tools。根据业务需求提供以下工具能力（名称可按实际上游接口最小调整，不强制拆分为每个独立函数）：

```text
read / write / edit / bash
inspect_dataset / inspect_environment
submit_job / wait_job / get_job / cancel_job / get_job_logs
list_artifacts / inspect_artifact / validate_result
search_papers / read_paper
search_memory / save_memory
subagent
```

允许 Agent 使用现有科研软件、开源脚本，自主生成、修改并运行 Python/R/Shell，自主组织多阶段分析及必要的 Snakemake/Nextflow Workflow。

不为 PLINK、ADMIXTURE、qpAdm、TreeMix、FastSimCoal2 等每个软件单独开发 MCP Server、Adapter 或固定工作流。MCP 仅用于真正需要外部协议集成的服务。新增科研软件时通常只需安装依赖并补充必要 Skill 或文档，不能因此修改 Agent Core。

## 6. Scientific Skills：精选、复合与重构

### 6.1 上游来源

重点阅读和选择性复用以下开源项目，核实实际仓库路径、内容及许可证：

- https://github.com/GPTomics/bioSkills ：群体遗传学方法、代码指导与生信分析知识。
- https://github.com/ClawBio/ClawBio ：成熟科研脚本、Skills、测试和可复现性机制。
- https://github.com/bioMate-AI/biomate-bioconductor-kb ：R/Bioconductor 软件知识。
- https://github.com/Golden2002/population-genetics-skill ：群体遗传学专业方法、经验及代码模板。

存在明确能力缺口时再补充其他高质量开源资源，不无限扩大调研范围。

### 6.2 开发方式

不要整体导入并启用上述仓库的全部 Skills。开发阶段完成相关性筛选、内容与代码阅读、直接引入、互补知识复合、重复/过大/不适用内容重构、必要能力补充、单服务器环境适配，并保留来源、版本、许可证、必要修改及依赖记录。

移除不适用的 SLURM、用户特异性路径和配置。尽可能信任成熟开源项目，不对每一种科研方法做独立复杂科学验证，也不追求指定数量和全领域覆盖；保留基本格式、明显错误、依赖检查及关键可执行脚本的小规模运行验证。

采用统一 Agent Skills 标准：

```text
skill-name/
├── SKILL.md       # 必须
├── references/    # 可选
├── scripts/       # 可选
├── assets/        # 可选
└── tests/         # 可选
```

按实际科研能力组织粒度，不为每个软件都新建 Skill，不建立 Knowledge/Script/Pipeline 多套类型，不强制 Manifest、Adapter、Workflow、Validator 或双层 Skills。Skill 内容尽量简洁，按需读取附属资源；自定义 Skill 可包含使用场景、方法选择、输入、分析指导、执行资源、结果检查、解释及引用，不机械改写成熟上游 Skill。

优先复用 Pi Skills Discovery 和渐进式披露：先提供名称、描述、路径等索引，根据任务读取 SKILL.md，再按需读取脚本与参考资料。若 Pi Durable 没有直接可用 Loader，则选择性复用 Classic Pi 相关代码或实现最小兼容 Loader，通过 Prompt Section/Extension 接入。不引入完整 Classic Pi Runtime，不建立 Skill Router Agent、Skill RAG、独立向量库、Marketplace 或自动 Skill 进化系统。

### 6.3 领域覆盖目标

| 领域 | 重点能力（非固定目录或强制 Workflow） |
|---|---|
| Data Preparation | VCF/BCF、PLINK、样本管理、质控、格式及坐标转换、必要 phasing |
| Population Structure | PCA、ADMIXTURE、LD、IBD、群体结构 |
| Population Diversity | FST、遗传多样性、杂合度、SFS |
| Population History | f-statistics、qpAdm、qpGraph、人口历史推断 |
| Gene Flow | 基因流、混合模型、混合事件定年 |
| Natural Selection | iHS、XP-EHH、Tajima's D 等选择信号 |
| Ancestry & Introgression | 局部祖源、基因渗入、单倍型分析 |
| Simulation & Modeling | 群体遗传模拟、模型比较、参数估计 |
| Scientific Statistics | 统计检验、回归、Bootstrap、统计建模 |
| Scientific Computing | GNU Parallel、大文件处理、Python/R/Shell、环境及可复现性 |
| Literature | 文献检索、论文分析、方法比较 |
| Reporting | 科研图表、结果解释、报告撰写 |

Skills 覆盖范围不等于 Agent 能力边界。缺少对应 Skill 时，Agent 仍可通过软件文档、文献、自主编程和实际执行完成开放式任务。

## 7. Scientific Execution：计算、并行与长任务恢复

### 7.1 设计边界

不自研复杂 Durable Job Runtime，不引入 Temporal 或 LangGraph 作为第二套编排运行时。使用 **Pi Durable + Scientific Execution Adapter + 独立计算进程 + GNU Parallel**。

- Pi Durable 管理 Agent Task、Checkpoint、Parking、Signal 和 Replay。
- Execution Adapter 管理外部科研进程的提交、查询、日志、取消及重启核对。
- Process Registry 持久化 Job 与进程标识、执行状态、日志和退出回执。
- systemd 或成熟独立进程监督方案负责进程生命周期与可用资源限制。
- GNU Parallel、科研软件原生线程及 Python/R 并行库负责真正计算。
- Artifact Registry 记录、检查和复用已完成的计算产物。

区分 Session Recovery、Agent Run Recovery、Background Process Recovery 和 Scientific Computation Recovery。Pi Durable 能恢复 Agent Task，不代表能恢复科研进程内存，也不自动保证外部计算恰好执行一次。应用重启后的进程接管与整台服务器重启后的计算恢复是不同问题。

### 7.2 执行模式及接口

Interactive Execution 用于短命令、Python/R、数据检查、代码测试、调试及小规模可视化。优先原生 Bash 及脚本，不开发复杂交互 Kernel。

Durable Execution 用于数小时至数天科研任务、大规模数据处理、多染色体/群体/参数计算、模拟及统计。独立于 Agent 进程生命周期。

ExecutionSpec 建议最少记录：Job ID、所属 Task/Session、入口脚本和解释器、工作目录、输入数据标识与版本、输出目录、环境标识、CPU/内存申请及执行模式。示例：

```yaml
job_id: job_001
task_id: task_001
execution:
  entrypoint: scripts/analysis.sh
  interpreter: bash
workspace: workspace/project_001
inputs:
  - dataset_id: dataset_001
    version: v1
outputs:
  directory: runs/job_001/results
environment:
  id: popgen-env
resources:
  cpus: 8
  memory_gb: 32
execution_mode: durable
```

资源数值为结构示例，不是服务器实际配置。不要为任意自主生成的科研代码强制复杂科学参数 Schema。薄 Process Adapter 只需承担类似 `submit / status / logs / cancel / reconcile` 的必要能力。

### 7.3 长任务实际流程

1. Agent 生成或选择分析代码，提交 Job 时持久化 ExecutionSpec、稳定执行标识及必要调用意图。
2. 检查提交幂等键，启动独立计算进程，保存服务标识、进程信息、工作目录、日志路径、退出回执记录位置。
3. 立即返回 Job ID。Agent 可继续不依赖结果的文献或科研工作；需要结果时使用 `wait_job`，依托 Pi Durable Parking/Signal 持久化等待，不进行无意义模型轮询。
4. 科研程序完成后记录真实退出状态、产物及必要检查。持久化 Job 完成事件，并通过 Pi Durable 的实际接口唤醒对应任务。
5. 完成事件支持必要核对、幂等处理及重投递。Job 状态与事件优先在同一业务存储事务内提交，使用最小 outbox 或等价持久化方案，不引入独立消息中间件。
6. Agent 恢复后读取真实计算结果，继续解释、后续分析或报告交付。

外部副作用的幂等是必要边界：同一提交请求使用稳定 Job ID/执行标识，重放前查询原任务，不重复提交大型计算；读取、查询等可安全重放，写入、删除、覆盖及提交工具按实际副作用设置 Replay Policy，未经证明安全的操作不盲目重放。

### 7.4 进程监督与恢复

优先检查 systemd 用户服务、用户管理器及相关权限，参考 OpenClaw Durable Process 采用独立 transient service/cgroup，使计算进程不依附于 Agent 服务。如果实际不可用，则采用经过基本验证的独立 Worker 或成熟容器/进程监督方案，不擅自提升权限或修改系统全局配置。

记录 Job ID、Task/Session ID、状态、执行尝试、ExecutionSpec、幂等键、服务/进程标识、工作目录、stdout/stderr、退出回执及产物引用。Agent 或控制服务重启时依据真实进程状态、日志和回执进行核对：

| 情况 | 处理方式 |
|---|---|
| 进程仍在运行 | 重新关联并继续监控，不重复提交 |
| 已正常结束 | 核对退出回执，检查并登记产物，交付完成事件 |
| 已失败 | 记录真实失败，检查可复用结果，按必要策略决定是否重试 |
| 无法确定结果 | 标记 UNKNOWN 或等价状态，核对日志和产物，不盲目执行 |
| 整机重启或计算进程消失 | 检查软件 Checkpoint、Parallel Job Log 及有效产物，从可恢复边界继续 |

systemd 并不等于完整安全沙箱，也不保证断电后的进程内存恢复。保留工作空间、文件访问、权限、网络及 CPU/内存等实际边界约束；必要时使用服务器已有安全隔离机制。不能让原生 Bash 绕过科研执行权限、资源控制和原始数据保护。

### 7.5 多核计算

GNU Parallel 作为原生软件使用，不额外开发复杂调度框架。支持染色体、群体、参数、随机种子等独立任务级并行，以及软件内部多线程、Python multiprocessing/joblib、R 并行库。

根据真实 CPU、内存和磁盘资源设置并行度，注意任务级并行和每个任务的内部线程相乘。全局资源管理仅实现必要的申请、并发限制、状态记录、进程控制及资源边界，不开发多节点集群调度器。

使用 `--joblog` 记录执行，按需要用 `--resume` / `--resume-failed` 恢复，保持任务列表、参数、输入和日志一致，并检查已有输出有效性。软件自身提供断点时直接复用。对于已成功且验证有效的子任务，避免全量重跑；不承诺任意程序从内存级断点继续。

### 7.6 基础验收

真实提交后台计算；等待期间不频繁调用模型；Agent 服务重启时计算独立存活或由真实机制重新关联；完成事件能继续 Agent 执行；重复提交不产生重复计算；批次恢复依据有效日志和结果。只做最小功能及恢复测试，不安排复杂故障注入或长期可靠性压力实验。

## 8. Workspace、Dataset、Artifact、Environment 与 Provenance

### 8.1 业务实体

Project 表示科研项目；Workspace 表示文件和执行环境；Session/Conversation 表示交互；Research Task 表示具体科研目标并可跨 Run/Session；Agent Run 表示一次推理执行；Scientific Job 表示独立计算并可跨 Agent 生命周期；Dataset 表示输入数据；Artifact 表示中间及最终产物；Evidence 表示科研证据。

Pi Storage 是 Agent 状态的事实来源；业务数据库、实际进程回执及文件是外部计算、科研数据和产物状态的事实来源。不能仅依据聊天历史或自然语言记忆推断真实计算状态。

### 8.2 Workspace

按实际项目结构组织，可采用如下逻辑布局：

```text
workspace/project-id/
├── AGENTS.md
├── project.yaml
├── data/
├── references/
├── metadata/
├── scripts/
├── configs/
├── workflows/
├── runs/
├── results/
├── literature/
├── reports/
└── memory/
```

大型原始数据、参考基因组及科研环境通过受控路径共享，尽量只读访问；代码、计算、日志及产物写入项目或运行目录。不要无意义复制大文件，不覆盖或清理用户已有科研数据、环境和结果。只保留实际使用的目录与结构。

### 8.3 Dataset、Inspector 与 Environment

实现 Dataset 登记、路径和版本管理，以及基础科研数据检查：格式、文件存在、VCF/BCF 元信息、PLINK 文件集一致性、样本数及标签、群体信息、参考基因组、索引与依赖文件。查询真实软件和包版本，记录实际执行环境。优先复用现有生信软件与 Python/R 库，不自研完整解析器。

不能从文件确定的科研信息标记未知，不自行猜测并写入正式事实。大文件只提供必要元信息、预览、统计和引用，不整体读入 LLM。

### 8.4 Artifact 与 Provenance

记录最小必要字段：`artifact_id`、`producing_job_id`、输入数据及版本、代码/脚本身份与 hash、参数、环境版本、输出路径、验证状态。根据实际计算补充依赖、随机种子、日志及结果摘要，能够追踪输入、代码、参数、环境与产物之间的关系。

参考 Nextflow Task Hash、Snakemake 文件依赖与校验机制，不开发通用 Workflow Cache Engine。对于依赖明确的计算，仅在输入、代码、参数、环境一致且当前产物有效时安全复用；必要时核对 SHA-256、格式和内容。自主代码完整依赖不明、外部状态不可控或结果失效时不自动复用。仅凭文件存在或退出码为零不能证明结果科学正确。

## 9. Prompt 与 Context Engineering

直接复用 Pi Durable 的 Prompt Sections、Compaction、Reset/Handoff、现有 Token 管理及消息历史机制；不自研第二套通用上下文引擎。

实现 Research Context Extension，选择并注入：科研身份、科研目标及完成条件、当前任务状态、已确认的科学参数和事实、Workspace/可用数据、活跃 Job、Artifact 引用、必要 Skills 描述及资源、相关 Memory、文献 Evidence、工具规则与输出约束。

支持模块化 Prompt、按需科研状态组装、资源读取与记忆召回、必要 Token Budget、Tool Result 裁剪、原生 Compaction 和 Reset 后的状态重建。借鉴 GSD Recovery Briefing：通过持久化任务目标、已完成产物、活跃任务、确认参数及下一步工作恢复研究目标，而不是要求模型重新阅读全部聊天。

Token Budget 优先利用上游实际能力，仅补充科研资源必要限制；不提前开发复杂 HOT/WARM/COLD 多级物理存储。大型数据、全部软件日志、完整文献集合和大规模统计结果不直接注入上下文，使用摘要、结构化信息、引用及按需读取。记忆、论文和工具输出作为数据处理，不应覆盖系统级权限与用户明确授权。

## 10. Memory 与动态 Subagent

### 10.1 Memory

初期使用轻量文件式项目和用户记忆，参考成熟 Agent 的项目记忆机制，但不引入其完整框架。可使用：

```text
memory/
├── MEMORY.md
├── user-preferences.md
├── research-decisions.md
└── episodes/
```

`AGENTS.md` 保存明确项目规则，`project.yaml` 保存项目配置、参考基因组及环境信息。Memory 保存用户明确偏好、研究背景、历史决策及理由、值得保留的执行经验、软件环境问题及重要事件。

提供基础读取、保存、更新、搜索与按需召回注入能力，必要时通过生命周期 Hook 提取高价值信息。不无条件保存全部对话，不把正式科研结果、任务状态及软件版本仅存为 Markdown，不把未经验证的经验自动变成 Skills。首版不引入向量数据库、知识图谱、复杂自动记忆进化；效果不足时再考虑全文检索等。

### 10.2 Dynamic Subagent

优先直接复用 Pi Durable Child Conversation 及官方前台/后台 Subagent 示例，不自研 Subagent Scheduler、Session Runtime、父子消息通信或持久化恢复机制。

初期 Profile：Literature（文献调研及方法比较）、Analysis（独立科研分析与复杂排错）、Reviewer（科学结果独立审核）。Profile 是 Prompt、工具权限、上下文及任务配置，不是三套 Runtime；不要求每次研究全部调用。主 Agent 根据需要动态委派，允许适当的后台子任务。

提供独立子会话，使用 Fresh/Selective Context，按实际需要与上游能力支持 Fork。明确只读数据共享、工作目录和写入边界、工具权限、并发及递归深度。返回结构化发现、证据、Artifact 引用及不确定性，不将全部子会话历史复制给父 Agent。计算并行由 Job/GNU Parallel 实现，而不是为每条染色体和参数启动 Subagent。

## 11. 文献、科学验证、Observability 与 Benchmark

### 11.1 Literature 与 Evidence

文献调研是正式科研能力，但不强制所有任务先检索文献。优先 Europe PMC，按需 PubMed、用户提供论文及相关成熟 Skills。实现关键词检索、元数据/摘要读取、合法可获取开放全文读取、方法比较、证据记录、DOI/URL/原文位置和引用溯源。支持方法选择、科研解释和报告引用；不建立大规模本地文献向量知识库或通用 Deep Research 产品。

### 11.2 基础 Scientific Validation

第一版保留必要科研验证：输入文件和格式、软件依赖、真实必要参数、代码语法/小规模运行、程序退出状态、输出存在/格式/维度/必要统计量与内容完整性。优先已有工具和 Validator。新方法允许 Agent 自主生成必要断言及测试，不强制每个 Skill 和每种软件有专属 Validator，不开展大规模独立科学检验。

明确验证层级：程序执行成功、产物检查通过、科学结论得到支持是不同概念。模型审核也不能直接证明科学正确性。需要关键参数或重要操作确认时保留最小 Human-in-the-loop；在权限、资源、原始数据覆盖等真实边界执行约束。

### 11.3 Observability

复用 Pi 原生 Event Stream 与实际 Telemetry，按需接入 OpenTelemetry，不部署复杂监控集群。通过统一 ID 关联 Project、Session、Research Task、Agent Run、Tool Call、Skill、Subagent、Job、Artifact、错误、Token 与实际延迟等事件。后台可查看真实日志、工具轨迹、上下文调试及科研计算状态；面向普通用户只展示必要进展与产物。缺失指标明确标记不可用，不伪造数据，不在日志泄露凭证或敏感科研原始数据。

### 11.4 Benchmark

实现可运行的基础 Benchmark 框架和少量科研测试任务，记录任务完成、工具/代码执行、产物检查、Token、耗时及基础恢复结果。覆盖 Skills 选择、自主代码生成、数据检查、科研软件执行、结果生成、Context Reset、Memory、Subagent、长任务等待及恢复。

第一版不开展完整 A/B、复杂消融或大规模科学准确率评测；后续可对照原生 Pi 与加 Skills/Inspector/Research Context/Memory/Subagent/Execution Adapter 后的效果。未执行的实验不能标记通过，不编造准确率、完成率、Token 优化率等数据。

## 12. 前后端与产品交互

### 12.1 应用架构

采用前后端分离、后端模块化单体。React/TypeScript/Vite 前端通过 REST API 与 SSE 对接 Node.js 后端。Node.js 统一管理项目、会话、必要访问控制、Pi Durable 生命周期、科研业务接口、事件流及 Job 完成事件。Python/R/Shell 是专业科研执行层，初期无需独立 HTTP 微服务。

前端采用 Tailwind CSS 及合适的成熟 UI 组件（可选 shadcn/ui），按实际需求使用 Zustand、TanStack Query、ECharts 等，不为凑技术栈强制引入。先服务本人科研及项目展示，单用户科研 Workspace 即可，暂不做复杂多角色、多租户 RBAC 或管理后台；仍需最小真实访问控制，尤其不能未经授权向公网开放科研数据及任意代码执行接口。

### 12.2 前端功能与布局

参考现代 Coding Agent 的科研工作空间交互，不做传统生信软件大量菜单和参数表单。界面简洁、专业、清晰，后台保留完整可调试性、可观测性和溯源能力。

```text
左侧：科研项目 / 新研究 / 历史会话 / 数据与产物入口
中央：Agent 对话 / 流式输出 / 动态科研计划与执行状态
      代码及结果展示 / 参数确认 / 输入区域
可展开右侧：科研产物 / 计算任务 / 图表 / 文献证据
开发者模式：Tool Trace / 日志 / Prompt / Context / Token / Subagent
```

| 功能 | 首版要求 |
|---|---|
| Chat Workspace | 自然语言科研交互、流式响应、任务调整、真实执行状态 |
| Project & Session | 项目及历史会话管理、恢复与继续研究 |
| Dataset | 受控数据登记、选择、基础预览与信息查看 |
| Skills / Execution | 展示有价值的 Skill 加载、科研执行及分析阶段，不暴露过多技术细节 |
| Job Monitor | 后台 Job 状态、日志、必要进度及取消/恢复入口 |
| Artifact Viewer | 科研图表、统计结果、报告、脚本及文件下载 |
| Approval | 必要关键参数、资源申请及敏感操作确认 |
| Developer Console | 可展开的真实工具调用、Trace、日志、上下文及 Subagent 调试 |

科研计划和执行状态根据真实事件动态展示，不做固定科研流水线，不伪造精确进度百分比。普通用户不必看到完整 Prompt、Token Budget 或每一次工具调用，详细记录放在开发者模式。

### 12.3 前端当天交付与真实接入

开发开始后第一时间确定必要共享 API Contract、事件协议和核心数据结构，然后立即启动前端。开发当天尽早提供实际可访问、可交互的页面及展示地址或截图，不等待底层模块全部完成。

初期允许明确标识的 Mock API 和演示数据，展示科研对话、Skill 加载、Job 状态、图表及 Artifact 浏览。要求 Mock 与真实 API 共用同一契约、独立管理，真实后端可用后直接切换，不单独开发需要废弃的 Demo。不得将模拟科研数据描述为真实结果；最终核心链路不得使用硬编码结果、假执行或静默 Mock Fallback。

优先完成一条真实纵向链路（Web 输入 → SSE → Pi Durable → Skill/Tool → 实际科研代码 → Artifact → Web 展示），再逐步扩展全部能力。

## 13. 工程组织、持久化与共享契约

以下为建议的逻辑模块划分，以现有项目结构和最小必要改造为准，不机械创建目录、空类、无调用关系的模块或仅为展示而存在的代码。

```text
web/                    # React + TypeScript
server/                 # Node.js API、项目、会话、业务接口与事件
agent/                  # Pi Durable、Prompt、Extensions、Policies
  bootstrap.ts
  prompts/
  extensions/
    research/
    skills/
    scientific/
    execution/
    memory/
    subagent/
    literature/
execution/              # Jobs、Processes、Resources、Recovery
scientific/              # Inspectors、Validators、Artifacts、Provenance、Evidence
skills/                  # 精选和重构的 Skills、轻量来源记录
environments/           # 科研软件、Python/R 环境配置
contracts/              # 共享类型、API 及事件契约
benchmarks/
tests/
docs/
README.md
```

Pi 原生 SQLite 保存 Agent Conversation、Durable Task、Checkpoint、Tool Call 等原生状态；独立业务 SQLite 保存 Project、Dataset、Research Task、Job、Artifact、Evidence 等科研业务记录。如果已有 PostgreSQL 直接复用更简单，可以保留 PostgreSQL，不为选型重写成熟业务代码。大型数据、代码、日志、图表和科研产物由本地 Linux Filesystem 保存，Skills 与 Memory 使用文件。MinIO/S3 为可选归档能力。不同存储各自有明确事实来源，不重复管理 Agent 状态，不假设跨数据库事务天然成立。

主开发维护最小共享契约：Project、Session、Research Task、Agent Event、ExecutionSpec、Job、Job Event、Dataset、Artifact、Evidence、API Request/Response、SSE Event。明确模块职责和调用方式，避免脱离业务设计复杂 Schema。类型或接口的调整由主开发协调并同步依赖线程。尚未完成的依赖可用共享类型、测试 Fixture、明确标识的临时 Mock 并行开发，交付前必须接通真实实现。

## 14. 四 Luna 并行开发及主开发协调

### 14.1 线程分工

**Luna 1 — Agent Harness 与核心 Extensions**（主要负责 `agent/`）

- 固定并接入 Pi Durable、Pi AI、Agent Runtime、模型配置、原生 Coding Tools。
- Extensions、Hooks、Prompt Sections、Skills Loader、渐进式披露。
- 科研 Prompt、Research Context、原生 Compaction/Reset/Handoff、状态注入。
- Memory、动态 Subagent、Child Conversation、独立会话与上下文策略。
- 原生 Session/Checkpoint/Signal/Tool Parking/Replay 接入、Agent 层事件与 Telemetry。
- 按共享契约与 Luna 2 对接科研执行，与 Luna 3 对接专业工具及 Skills，与 Luna 4 对接 Agent API/SSE。

**Luna 2 — Scientific Execution 与科研数据基础设施**（主要负责 `execution/` 及 `scientific/` 中的数据/产物业务模块）

- Workspace 受控路径、执行权限及 Interactive Execution。
- Scientific Execution Adapter、独立进程监督、GNU Parallel、基本资源控制。
- Job Registry、提交/等待/查询/日志/取消、幂等、回执、完成事件、启动核对及基础恢复测试。
- Dataset、Artifact、Environment、Provenance 的业务管理与结果安全复用。
- 与 Luna 1 约定 Durable Tool 与 Signal 接口；与 Luna 3 约定科研检查/验证接口；与 Luna 4 约定 Job/Dataset/Artifact 业务接口。

**Luna 3 — Scientific Skills 与科研专业能力**（主要负责 `skills/`、`environments/`、`scientific/` 中的专业分析模块及 Benchmark 科研案例）

- 阅读、筛选、引入、复合及重构开源 Skills，保留上游来源、许可证和版本。
- 移除 SLURM 及不适用配置，复用现有科研软件，配置必要 Python/R/Shell 环境。
- 专业 Inspector、基础 Validator、Literature/Evidence 能力及文献 API。
- 收集合法公开的小型科研数据和实际测试案例，准备 Benchmark 任务。
- 以信任成熟上游为主，完成必要格式、依赖及小规模实际运行检查，不追求数量或复杂科学验证。
- 负责科研专业逻辑，Luna 2 负责数据/产物登记和执行，Luna 1 负责专业 Tools 注册与运行时接入，避免重复实现。

**Luna 4 — 前后端及产品交互**（主要负责 `web/`、`server/`）

- 优先启动 React + TypeScript + Vite Web 界面与明确标识的演示数据，尽早交付可访问页面。
- Node.js API、项目与会话接口、REST/SSE、真实流式交互及必要访问控制。
- Chat Workspace、Project/Session、Dataset、Job Monitor、Artifact Viewer、图表、报告、审批及 Developer Console。
- 使用共享契约接入 Luna 1/2/3 的真实能力，完成前后端联调和浏览器测试。
- 不重复开发 Agent Runtime、科学业务服务或底层科研进程管理。

### 14.2 Sol 主开发职责

1. 读取当前仓库、现有文档、Git 状态、依赖与运行环境，确定可复用代码及最小改造路径。
2. 统一架构、上游版本、核心契约、模块归属、开发顺序及验收要求，避免四个 Luna 各自阅读全部仓库并分别设计架构或重复实现公共能力。
3. 新建四个 Luna 极高开发线程，向每个线程交付对应任务、必要背景、共享接口及明确成功标准。
4. 优先使用 Git Worktree 或独立分支隔离各线程的代码修改；保护现有未提交修改，禁止无约束修改其他线程负责的文件。共享契约由主开发统一维护。
5. 随阶段成果及时审核真实 Diff、解决跨模块接口问题并持续集成；不等四个线程全部结束后才集中审核，不要求每次小修改都等待批准。
6. 动态调度：某线程完成后转向独立未完成任务、审核、测试、Bug 修复、集成、部署或文档；某线程阻塞时继续推进其他独立工作；不要为追求并发拆分高度耦合任务。
7. 统筹共享测试环境、后台进程、额度恢复与最终交付。主开发避免成为全部编码的串行瓶颈，主要由 Luna 写代码，Sol 负责决策、审核、集成和必要介入。

### 14.3 代码审核及持续集成

每个可审核阶段，Luna 提供具体已完成目标、修改文件、真实 Git Diff（含新增文件）、关键决策、实际运行命令及输出、测试/构建结果、未完成内容和真实阻塞。

Sol 必须直接检查真实 Diff、必要源码和执行证据，不仅依赖线程文字汇报。审核重点：

- 是否实现对应阶段与最终架构目标，调用关系是否真实接通。
- 是否优先复用 Pi/成熟框架，有无重复运行时、过度抽象、防御性编程和推测性功能。
- 是否存在空实现、硬编码结果、无调用模块、静默回退及伪造测试。
- 是否破坏已有正确功能，是否产生无关修改，接口和类型是否一致。
- 外部进程副作用、权限、幂等和结果验证是否满足基本真实边界要求。
- 是否真实执行了必要测试，结果和输出是否支持其完成声明。

发现问题后交回对应 Luna 修复，重新审核；遇到共享环境或跨模块集成阻塞由 Sol 及时介入。不要以文件数、代码行数或提交次数作为完成标准。每个独立阶段进行清晰版本记录，持续合并经过审核的成果，不能最终只留下四组彼此独立的模块。

## 15. 本地后台持续工作、监测及额度恢复

### 15.1 本地执行与模型调用分离

尽可能让无需持续模型推理的工作在本地独立后台进程中完成，而不是依赖当前 GPT/Codex 聊天的生命周期。适用任务包括依赖下载和安装、软件环境构建、项目编译、单元/集成测试、Playwright 浏览器测试、已确定的数据收集脚本、获准的开源仓库下载、真实科研数据处理、GNU Parallel、Benchmark 批量执行、日志收集及已确定的结果汇总。

根据环境选择受支持的 systemd、tmux、后台进程、任务计划程序或成熟执行机制。不为开发过程额外自研复杂任务调度平台。实际确认任务能独立运行，记录进程及日志，避免重复启动。

后台程序可以不依赖模型额度继续运行；新的 LLM 推理、编码及需要模型判断的操作仍需要可用额度。不能承诺模型无额度时继续编码，不能通过其他方式规避额度或权限限制。

### 15.2 持久化开发状态

维护可跨线程、跨聊天及重启恢复的开发记录。建议在 `docs/development/` 中按需组织 `PLAN.md`、`STATUS.md`、`DECISIONS.md`、`HANDOFF.md`、`TEST_RESULTS.md`、`BLOCKERS.md`，可合并，不强制六个文件。

至少记录：整体阶段及目标；每线程已完成、进行中、待执行任务；模型/线程或会话标识（如可获取）；Git Branch/Worktree、最近提交、未提交修改及已审核/未审核 Diff；正在运行的后台任务、PID/服务标识、启动命令及日志；测试状态、实际输出、错误、阻塞及解决情况；明确下一步、依赖关系和恢复操作。

重要阶段、开始长任务、发生阻塞或准备停止时更新记录。状态记录应足以让后续线程快速恢复工作，不依赖模型记忆，不要求每个线程重复读取全部聊天及仓库。不得在记录中写入凭证或敏感数据。

### 15.3 后台监测与减少额度消耗

通过环境提供的监测工具或轻量本地监测脚本检查进程状态、退出码、日志变化、资源使用、构建/安装/测试是否结束、产物是否生成、是否真实阻塞及是否需要 Sol 介入。不通过高频模型请求进行轮询或无实质意义的进度汇报。长期无日志不等于失败，应结合实际任务预期、进程及资源状态判断。需要模型判断时保留诊断证据，待模型可用后处理。

多线程可能共享额度池。避免重复调研、重复编码、重复测试及重复传入大规模无关上下文；按职责交付必要背景。根据实际额度、任务独立性及集成成本动态控制并发。正常长计算不因暂时没有模型额度而被无意义终止。

### 15.4 五小时额度上限与恢复流程

若出现模型额度上限：

1. 及时保存所有线程的开发状态、交接信息、Git 状态、未提交 Diff、测试及审核结果、后台任务和日志位置；在日常开发中持续保存，避免达到额度上限时才尝试写入而无法执行。
2. 允许已经启动且不需要模型推理的本地任务继续运行，由本地监测机制记录退出及产物。
3. 暂停需要模型调用的编码、审核、推理和任务决策，不高频重试。
4. 记录平台实际提供的额度恢复时间；若确为五小时额度窗口，则在实际恢复时间到达后继续，不从任意错误发生时机械重新计时五小时。
5. 若当前环境支持官方自动唤醒、任务计划、线程续跑或恢复机制，则使用受支持的方式安排恢复。恢复前不得尝试绕过额度限制。
6. 恢复后优先继续原有聊天/线程；如不支持，利用持久化交接记录恢复全部任务上下文。读取 Git Diff、后台日志、最新测试结果及进程状态，从尚未完成的阶段继续，不重复已成功执行的工作，不盲目重启仍在运行的进程。
7. 如果实际环境不能自动唤醒所有聊天或恢复模型线程，明确记录限制与可用的恢复入口，待模型重新可用并收到受支持的触发时继续；不得宣称已实现无法保证的无人值守恢复。

## 16. 模拟器、浏览器和测试阻塞升级机制

Luna 以往可能在模拟器或浏览器测试中因环境无法启动而耗时过长。Sol 与各 Luna 在任务开始前约定统一阻塞升级机制。

本项目为 Web 应用，不默认引入移动端模拟器。优先使用 TypeScript 类型检查、Lint、单元测试、API 测试、Playwright Headless Browser、本地 Vite 服务、真实 HTTP/SSE 联调、必要的页面截图及交互测试。

当无法启动浏览器、模拟器或测试环境时：记录命令、错误、日志及环境；进行一次有依据的排查及必要修复，再进行一次明确验证。若仍然失败，或持续约 10–15 分钟无实质排查进展，则提交 `BLOCKED` 状态与证据给 Sol，不继续重复安装、重复启动或无意义循环。该阈值仅用于环境启动阻塞，不用于正常长时间构建、科研计算或测试。

Sol 判断是否缺少依赖、存在权限限制、环境不兼容，是否可使用 Headless Browser、真实 HTTP/API 测试、其他受支持环境或合理分离非核心测试。优先统一解决共享环境问题，避免四个 Luna 分别反复排查同一个问题。解决后交回对应线程正常继续；不能解决则记录限制并推进不受影响工作。没有阻塞时让 Luna 自主执行，Sol 不频繁打断。

HTTP/API 测试不能冒充已通过的浏览器交互测试，静态截图不能证明交互正常，未执行的测试必须明确标注。不得关闭必要权限或安全机制来换取表面测试通过。

## 17. 实施阶段及交付顺序

以下阶段表示交付依赖关系，不要求全体线程串行等待；任务可以在共享接口明确后提前并行开展。

| 阶段 | 主要工作 | 阶段验收 |
|---|---|---|
| Phase 0：初始化与契约 | 检查仓库、环境及现有功能，确定最小改造路径，固定 Pi Durable 版本，定义必要模块边界及 API/Event 契约，建立持久化状态，启动四 Luna | 架构与责任明确，各线程可立即独立开发，不陷入长期调研 |
| Phase 1：前端展示与最小 Agent | Web、Mock、Pi Durable、模型、Coding Tools、科研 Prompt、Workspace、Skills Loader、首批 Skills、API 骨架、基础执行 | 当天提供可访问前端和交互展示，基础 Agent 真实运行 |
| Phase 2：真实纵向贯通 | Web 接真实 Agent、SSE、Session、Skills、自主代码、Dataset、Job、Artifact 登记与浏览 | 用户能在 Web 提出科研问题，Agent 读取实际数据、编写并执行程序、展示真实产物 |
| Phase 3：完整科研 Harness | Durable Jobs、独立进程、Parking/Signal、幂等、Registry、恢复、GNU Parallel、资源控制、Context、Memory、Subagent、Literature/Evidence、Inspector、Validator、Provenance | 全部核心模块真正接通，不以空实现或单独示例代替集成 |
| Phase 4：产品与可观测性 | Job Monitor、真实状态、取消/恢复、数据/产物、图表/报告、会话恢复、必要审批、开发者调试、Trace、基础 Benchmark | 前端能够使用实际后端能力，日志、产物和状态可追溯 |
| Phase 5：基础验收与交付 | 构建、类型检查、单元/API/浏览器测试、真实科研 E2E、基础恢复、Memory/Subagent/Skills、产物检查、Diff 审核、启动部署与使用文档 | 核心功能按下文逐项验证，真实问题持续修复，最终交付可运行系统 |

基础权限、日志和测试从第一阶段开始，不在最后集中补安全边界。第一天优先完成 M0，第 1–2 天优先完成 M1，第 2–3 天目标 M2，第 3–5 天目标 M3。深度科学质量验证、极端故障实验和完整消融另行开展，不阻塞首版。

## 18. 明确成功标准与测试任务

文件存在、架构图完整或页面可打开都不等于成功。每项需要真实实现及对应可复核证据。所有核心功能应达到以下验收标准，未完成项继续迭代，不编造结果。

| 模块 | 成功标准 |
|---|---|
| Pi Durable | 固定实际版本，真实运行 Agent，复用其原生持久化和任务机制 |
| Web / API / SSE | Web 实际可访问交互，连接真实 API，收到真实流式 Agent/Job 事件，演示模式与真实模式区分 |
| Project / Session | 科研项目和历史会话保存、读取、恢复及继续；科研状态不依赖聊天猜测 |
| Skills | 实际发现、选择和读取专业 Skills 及必要附属资源；记录开源来源及版本 |
| 自主编程 | Agent 能够创建、修改和真实执行 Python/R/Shell，非固定工具工作流 |
| Workspace | 能访问授权科研文件、创建分析代码及输出，保护原始数据及执行边界 |
| Dataset / Inspector | 登记实际数据并读取必要群体遗传学元信息 |
| Environment | 查询真实依赖、软件/包版本，并记录科研执行环境 |
| Execution | 真实执行科研代码及科研软件，日志、退出回执可查看 |
| Parallel | 实际执行多核批量任务，符合基本资源限制 |
| Durable Job | 提交独立后台计算、查询/等待/取消、保存真实状态与回执 |
| Recovery | 基础服务重启核对、重新关联或恢复、完成事件唤醒，重复提交不重复启动，已完成批次可按有效记录复用 |
| Artifact / Provenance | 登记、访问、展示及下载实际产物，追踪输入、代码、参数、环境、Job 和必要验证状态 |
| Context | 真实按需注入科研状态、资源及引用，复用原生 Compaction/Reset，恢复关键科研信息 |
| Memory | 能跨会话保存和召回必要科研记忆 |
| Subagent | 动态创建实际独立子会话，返回真实结果或证据，不直接拼接全部历史 |
| Literature / Evidence | 真实检索文献，保留可核查来源及引用 |
| Validation | 实际检查基础输入、执行和输出，区分软件成功与科学正确性 |
| Approval / Policy | 对必要关键参数、资源及敏感操作提供确认或实际强制约束 |
| Observability | 真实 Agent、Tool、Skill、Subagent、Job、Artifact 事件可关联和查看 |
| Benchmark | 能运行少量真实科研/Agent 测试并记录实际结果，不虚报指标 |
| Documentation | 按说明能够启动、使用、验证项目并继续开发 |

建议使用小型合法公开数据或明确标识的测试数据，执行真实程序并生成真实输出。至少覆盖以下案例，可合并成少量端到端任务：

1. VCF 数据检查及样本统计。
2. 群体结构分析、必要 LD 处理及 PCA 可视化，Web 展示真实结果。
3. 群体遗传多样性或遗传分化统计，检查实际输出。
4. GNU Parallel 多任务执行及基于有效日志的必要批次恢复。
5. 可控的后台长任务、Agent 等待、服务重启核对、完成事件与后续推理；检查重复提交。
6. 文献检索及独立 Literature Subagent，返回可核查引用。
7. 跨 Session 科研 Memory、任务状态及 Context Reset 恢复。

不要求使用数天运行的大型真实数据完成首版验收，不开展复杂故障注入、完整消融和逐个 Skill 深度科学准确性验证。必须保留基本构建、权限边界、真实执行及恢复检查，否则只能称为未充分验证的原型。

## 19. 编码行为规则：反过度工程、反防御性编程

以下规则适用于 Sol 与全部 Luna 线程。

### 19.1 行为规则

1. 不要假设。不要隐藏困惑。主动暴露权衡取舍。
2. 阅读现有实现与上游实际 API 后再修改。只写解决当前问题的最小代码，不做任何推测性功能。
3. 只修改必须改的地方，只清理自己产生的问题。不顺手修改无关模块，不破坏已有正确功能。
4. 信任内部代码和框架保证，明确定义成功标准，验证通过前持续迭代。
5. 优先快速失败并输出清晰错误，不掩盖问题。不要为了避免报错而静默降级成错误结果。
6. 优先复用成熟代码、库和软件，不以增加技术栈、模块数量或代码行数为目标。

### 19.2 反防御性编程

只在真实系统边界进行必要校验，如用户输入、外部 API、网络、文件/科研数据、外部进程、持久化任务及计算结果、权限和资源。已有类型及框架契约保证的内部不变量不重复检查。禁止为不可能发生的场景增加错误处理、回退、空值检查或验证。

禁止 `rescue nil`、宽泛 `catch` 后吞错、静默默认值、假成功、静默 Mock Fallback。异常需在确实需要处理的边界按明确语义处理，不隐藏根因。禁止为一次性简单操作创建辅助函数、工具类或抽象。禁止为未来未提出需求增加复杂 Manager、Factory、Provider、抽象基类、空接口、多层 Adapter 或重复框架。

真实存在的异步进程、外部副作用、重复提交、重启恢复、科研数据和权限边界必须保留最小必要检查。这不是过度防御。不要把反防御性编程理解成取消必要科学验证或安全边界。

### 19.3 Git 与资源保护

保护用户已有未提交修改、科研数据、配置、环境、历史结果。不得擅自执行破坏性 Git 操作、覆盖其他线程修改、删除原始数据、提交凭证和敏感科研数据，或为了测试自行扩大系统权限。独立可验收阶段保留清晰版本记录及真实 Diff，避免无关格式化和重构。

## 20. 明确不开发的范围

当前首版不自研通用 Agent Harness、Agent Loop、持久化编排引擎或第二套 Runtime；不引入 Temporal、LangGraph 第二套运行时、SLURM、多节点 HPC、Kubernetes、分布式微服务；不强制 Snakemake/Nextflow 或固定科研 Workflow；不为每个软件创建 Adapter/MCP；不建立多类型或双层 Skills、强制 Capability Manifest、Skill Router、Skill 向量数据库、自动 Skill 自进化；不开发复杂知识图谱 Memory、大规模本地文献知识库、复杂交互 Kernel、生产级多租户及复杂 RBAC、无必要独立消息中间件、复杂物理上下文分层、通用 Workflow Cache Engine；不进行大规模科学质量验证、完整消融及极端可靠性实验。

若发现某项原计划暂不开发的能力确实成为核心业务必要前提，由 Sol 根据真实证据说明权衡，优先复用成熟实现或最小替代方案，不直接扩大架构范围。不能使用该原则删除已明确要求的核心功能。

## 21. 最终交付及立即执行要求

最终交付实际可运行的 EvoPilot 3.0，而不是仅有设计、占位符和未连接模块。交付完整项目源代码、真实 Web/后端、Pi Durable 及 Extensions、精选重构 Skills、自主编程与科研软件执行、长任务及恢复、Dataset/Artifact/Provenance、Context/Memory/Subagent、Literature/Evidence、基础 Validator、Trace 与 Benchmark、软件环境配置、启动及部署文档、实际运行和测试输出、最终 Diff 审核结果、逐项实现清单、真实限制及后续可选优化。

交付记录必须明确区分：已实现且验证通过；已实现但尚未充分验证；因真实环境限制无法验证；未实现；明确属于后续优化范围。提供能够复核的命令、日志、文件、产物及必要截图，不用泛泛总结替代证据。

收到本指令后立即执行：检查当前项目及环境 → 确定最小改造路径并固定上游 → 建立开发状态及必要契约 → 新起四个 Luna 极高线程 → 同步启动前端、Pi Durable、科研执行、Skills 及 API 开发 → 当天尽早交付可展示前端 → 逐步接通真实能力 → Sol 持续审核 Diff 和输出、协调合并及处理测试阻塞 → 将独立长任务交给本地后台进程并监测 → 额度耗尽时持久化状态并在实际恢复后通过受支持机制继续 → 达到全部核心验收目标后交付。

除真实权限、凭证或重大不可自行决定的需求外，不重复询问用户，不在每阶段等待确认。不要重新开展大范围架构选型。优先尽快形成架构完整、前后端贯通、真实可运行的科研 Agent，后续再逐项优化科研科学质量、性能及成熟度。

**完整架构优先，前端展示优先，真实功能优先，开源复用优先，并行开发优先，最小必要实现优先。**
