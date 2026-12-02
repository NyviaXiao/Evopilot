# 深度优化执行记录

> 2026-12-02 执行核对纠正：本方案尚未完成，不能继续沿用“主要代码完成，仅待环境验收”的结论。记忆整理生命周期、子任务预算/异步交付及 Code Mode 中断回归仍有不依赖外部环境的 P0 缺口。以下原交付记录保留为阶段历史，当前结论以 `PLAN_ADHERENCE_AUDIT.md` 为准。Agent 主动记忆检索未使用已配置 Hybrid 的接线错误已在本次修复，聚焦 2/2 与类型检查通过。

本轮基线：3f84f76，用户新增《EvoPilot_3.0_Harness_深度优化_Codex开发执行方案.md》，未修改原方案。
用户要求：完整开发优先，减少无必要评测。仅做类型/构建、关键链路和必要回归，不重复全量 Benchmark、不做消融或复杂科学评测。

主线程：契约、API/Web、集成；deep_runtime：Pi高级能力、Context、异步子任务；deep_memory_skills：成熟记忆/Loader及实质Skills；deep_execution：Backend、Approval存储、预执行身份/Receipt。
平台活动上限含主线程4个，第四编码组轮换。各线程按目录划分，沿用当前项目，不另起项目；本轮未经用户再次要求不推送远程。

上游证据各线程写入 docs/upstream/，最终汇总 SOURCE_MIGRATION.md。不把机制适配说成源码移植。
历史40测试和12基准为历史记录，本轮不借用为新功能验收结论。

外部条件以实际检查为准：此前无配置的模型凭证及Linux科研服务器，不能用fixture声称live科研完成。

## 实际开发进度

- 已新增 Deep API、服务器配置、Harness 面板和真实 live 验收 CLI；bootstrap 接线原生历史/Context/子任务、Memory 索引和审批；项目 SSE 支持游标重连及恢复聊天刷新。最终生产构建（TypeScript + Vite）通过；本地 API 与页面已加载交付代码。
- 新共享契约：ExecutionIdentity、ApprovalRequest；ExecutionSpec支持environment/approvalId/执行前identity；cancel支持approvalId。
- yaml成熟解析器已安装固定版本；已存在的Pi CodeMode1.7.0改为直接声明依赖，未自行实现eval。
- Memory/Skills 主体已完成，12 项聚焦检查通过；真实 OpenAI embedding adapter 已接入服务器 YAML、Runtime 和 API，默认仍为关键词模式。适配器另有 1 项聚焦检查通过；未发送真实 embedding 请求。
- 新分支创建的自动审批超时，未执行；继续保留当前codex/evopilot-3及全部用户改动，不做重置或覆盖。
- 本轮不自动推送到GitHub；先完成必要开发与接线。

## 已验证的工程范围

| 范围 | 实际证据与边界 |
|---|---|
| 原生 Runtime、Code Mode、Docs、Parking/Signal、Context、结果卸载 | Runtime 线程报告 8 项聚焦检查通过；使用实际 Pi/QuickJS 和确定性 fixture provider，未调用真实模型 |
| 原生子任务结构化结果 | 主线程新增错误格式复现，原 `succeeded` 改为明确 `failed`；子任务/后台槽位/Reset 3 项聚焦回归通过 |
| Memory、YAML Skills Loader | 增量索引、中文召回、更新删除、作用域、来源与配置向量注入等 12 项通过；Markdown 是权威数据 |
| API 与数据边界 | API 8 项通过；跨项目产物读取曾复现 200，加入归属检查后 2 项 Deep API 检查通过；Job/审批/事件环境变量值向前端脱敏 |
| 审批执行身份与独立执行 | 批准前捕获输入、配套文件、脚本、可执行程序和环境身份；提交时重新核对。执行线程报告聚焦执行/科研 15 项通过、恢复/启动后续 3 项通过，提权 Windows 取消回归 1 项通过；这些组有重叠，不相加当独立用例总数 |
| Web | 本机实际 API、生产页面和 Harness 面板/记忆搜索显示检查通过；截图 `screenshots/deep-harness.png`。未发送真实模型请求 |
| Python REPL（P1） | trusted-dedicated 下已实现；生命周期 1/1、timeout 后新内核 1/1 通过，均使用实际 Python 及批准的 Windows 进程树终止权限。普通受限执行中的 taskkill 失败已记录，旧测试进程已清理；不会用该失败结果冒充通过 |
| 科研内容 | QC/结构、f/D/qpAdm、多样性/选择、SPrime、LOTER、DATES 方法及 msprime 模拟已形成有来源的分层资源；另增统计/报告和真实运行的 NumPy Bootstrap helper。Python 语法/帮助与 SPrime Bash 语法检查通过；未装科研软件对应分析不列实跑 |

用户新增的前端精简已完成：说明、限制和快捷键集中 `/help`，主界面只保留核心操作、内容、状态和空态；模型缺失只显示一次。窄屏使用面板选择框，帮助另开标签保留授权状态，记忆命中显示正文与必要来源。1440 px、390 px、320 px 的实际浏览器六面板检查通过，无页面横向溢出、控件越界；主线程复看最终截图。具体记录见 `UI_CLEANUP.md`。

最终主线程接口检查：`node --experimental-transform-types --test tests/deep-api.test.ts tests/memory-configuration.test.ts`，4/4 通过。覆盖项目资源隔离、环境值脱敏、实际会话科研状态及 Reset 保留参数、显式 embedding 配置。会话记录 GET/PUT 由服务端实时选择 `project_initial` / `native_conversation`，前端不依赖旧的 conversationId 决定写入目标。

本地 API 实查正常，12 Skills 可发现，模型未配置。当前 API PID 65036，Vite PID 70460；日志和 PID 文件见交接。本轮源码与前端本地提交为 `f6a1ea2`，保留当前分支，不推送远程。所有开发线程已结束，外部条件未具备的验收按下表如实保留。

## 尚未通过的外部验收与增强

- 真实模型科研纵向案例：本地尚未配置模型凭证；`npm run acceptance:live -- --help` 可查看真实验收入口，不自动审批、不使用 faux 替代真实模型。
- Linux Docker/cgroup、PLINK2、GNU Parallel 及其他专用科研工具实跑：需要实际服务器与依赖。已实现代码路径不等于已部署验证。
- Docker 持续 Python 内核：后续增强，当前 Docker 每次 exec 后移除容器；已支持并验证的 trusted-dedicated REPL 见上表。Python 进程内存不随 Pi Checkpoint 跨服务重启恢复，正式结果仍须保存可重跑脚本及参数。
- 本轮没有执行全量 Benchmark、消融或复杂科学质量评测；历史记录不当作本轮结果。

## 交付分类

下表中的工程验证使用实际框架、进程、文件和必要的确定性 provider；它不等于真实模型科研验收。

| 模块 | 当前状态 |
|---|---|
| Pi Kernel / Runtime / Sessions | 已实现并验证原生对话、唯一打开、恢复答案投影及历史读回；真实模型连续科研受凭证阻塞 |
| Extensions / Policy / Capability | 已实现并验证原生 Hook、按需工具与资源、审批停车/恢复及项目作用域；不建立第二 Agent Loop |
| Code Mode | 已实现并验证真实 QuickJS 与嵌套工具调用；依赖原生重放机制，未做额外极端中断实验 |
| Research State / Context | 原生 Doc、预算、资源选择、完整结果卸载及 Reset 保留事实已验证；模型驱动 Compaction 的真实科研延续尚未实测 |
| Memory | Markdown、FTS、增量更新、作用域及配置 adapter 已实现且工程验证；真实外部 embedding 请求/召回质量未验证 |
| Subagent | 原生 Child、Profile、上下文方式、后台/并行准入及结构化结果已实现并验证；独立科学审查仍待真实模型 |
| Coding | 编码工具和受控环境已接入；真实模型自主科研编程纵向案例受凭证及软件条件阻塞 |
| Python REPL | trusted-dedicated 实际持久变量、输出、源码保存、reset/close/timeout 已验证；Docker 持续内核为未实现增强 |
| Scientific Execution | 独立 Worker、真实退出、取消、身份、回执、Outbox 与恢复已验证；Linux Docker 硬资源及只读挂载实跑未验证 |
| GNU Parallel / 多批次 | 具备方法指导与独立 Job 后端；GNU Parallel 的实际批次及恢复验收未运行，需安装环境 |
| Dataset / Inspector | 已实现格式/配套文件/受控路径/版本检查；PLINK2 PGEN 实际工具读取受缺少可执行文件阻塞 |
| Receipt / Artifact / Provenance | 执行前及执行后身份、部分产物登记、校验与复用拒绝规则已实现并聚焦验证；不声称通用依赖自动发现或科学正确性 |
| Literature / Evidence / Validation | 有界文献选择器、元数据、证据及文件检查已实现并验证相关边界；不伪造全文或引用，不代表独立科学结论审核通过 |
| Scientific Skills | 12 个实际可发现的领域/计算/文献资源，来源和适用边界已记录；部分 helper 仅格式/帮助检查，缺少软件或数据的方法未实跑 |
| Web / API / SSE | 实际 API、原生历史、事件补读、审批/子任务/记忆及产物已接线；本轮前端精简与桌面/窄屏验收单列 UI_CLEANUP.md |
| Telemetry / Benchmark | 原生事件及真实验收 CLI 已实现；未测 Token 保持 null，未运行本轮全量 Benchmark 或科学质量评测 |
| Source Migration | 固定来源、许可与实际适配方式记于 docs/upstream；机制适配不冒充源码搬迁。未核实许可或未取得的原旧版源码均未宣称移植 |

## 额度恢复及继续工作

曾遇到平台额度限制，已按恢复后的实际可用性重新唤醒原线程：执行线程恢复编码，独立审核线程完成检查；不是只恢复主线程。没有切换模型或高频重试。
已设置一次应用内继续任务（2026-12-02 04:45，本机时区）。其执行依赖额度可用、电脑开机及应用运行；若工作提前结束，自动任务应检查状态后不重复已完成工作。后续以 `DEEP_HANDOFF.md`、工作区文件及实际检查结果继续。
