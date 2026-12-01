# 深度 Harness 架构及接口

## 权威状态与职责

| 状态 | 权威来源 | 应用职责 |
|---|---|---|
| 对话、推理、Tool Task、等待与恢复 | Pi Durable 1.7.0 的原生 SQLite / Harness | 配置模型、扩展、受控执行环境，恢复已有会话；不建立第二套 Agent Loop |
| 会话科研目标、参数、决策和资源引用 | 原生 `ResearchStateDoc` | 形成模型请求中的上下文投影；项目业务状态仅为尚未建立会话时的初始信息 |
| 子任务推理 | 原生 Child Conversation / Submission | Profile、上下文选择、权限收窄、并发准入和结构化结果投影 |
| 科研计算与副作用 | 独立 Worker、业务 Registry、持久 Receipt / Outbox | 提交、查询、取消、进程身份核对、完成投递；不依赖聊天判断 Job 终态 |
| 长期记忆 | 项目 Markdown | SQLite FTS / 可选向量仅是可重建索引；来源、作用域和有效内容随 Markdown 保留 |
| 产物与证据 | 实际文件 + 业务 Registry | 哈希、格式检查、执行身份、文献元数据及引用；文件完整不等于科学结论正确 |
| Web 展示 | 原生历史 + 业务事件投影 | 历史分页、事件游标补读、审批/任务/记忆/产物展示；不把前端缓存当运行权威 |

入口为 `server/bootstrap.ts`。`server/configuration.ts` 解析服务器 YAML，`agent/runtime.ts` 装配原生 Sections、Hooks、Tool Search、Code Mode 和编码工具，`execution/environment.ts` 为原生工具选择执行环境，`execution/service.ts` / `worker.ts` 处理独立 Job。生命周期关闭顺序为等待执行投递、关闭 Runtime、关闭业务 Registry。

## 一次科研请求

1. 鉴权 API 创建或读取项目会话绑定，将稳定 requestId 传入原生提交。
2. Context 根据实际模型窗口、消息、工具、基础提示和预留空间，按层选择完整的科研状态、相关记忆和资源元信息。Token 是明确标记的近似估算。
3. Tool Search 暴露按需能力；Skill 的正文和脚本按需读取。Code Mode 使用固定版本 QuickJS 及原生嵌套调用，不使用宿主 JavaScript eval。
4. 提交 Job 的原生 Hook 先请求规范化操作和执行身份，再持久化审批并用 Signal 停车。批准后重新捕获身份；脚本、输入或执行条件变化时拒绝沿用旧批准。用户直接在受鉴权 API/Web 操作是独立的显式入口。
5. Worker 使用既定后端运行真实程序，记录日志与回执；定时核对补充文件通知。完成事件通过可重投递 Outbox 唤醒原生等待，不调用模型轮询。外部副作用不保证 exactly-once。
6. 输出逐个检查和登记。自动复用还要求同一操作/输入身份、可复用谱系、验证记录及未变化的输出哈希。
7. 完整大型工具结果卸载到持久资源，模型收到摘要和分页引用；恢复后的原生答案通过项目事件返回 Web。

## 执行方式

服务器示例见 `environments/evopilot.example.yaml`，由 `EVOPILOT_CONFIG` 指向。模型和 embedding 密钥留在服务器环境中。

- `disabled`：默认，无科研执行环境。
- `trusted-dedicated`：明确可信专用账号。路径限制与共享数据实际只读检查存在，但任意程序仍有该账号权限；CPU 是协作分配，硬内存请求拒绝。
- `docker`：实际 Linux daemon 和预装镜像，镜像 ID 固定、只读根、项目可写/共享数据只读挂载、禁网和 cgroup。当前本机未实测。

默认 Memory 使用本地关键词检索。显式配置 `memory.embeddings.provider: openai` 才启用真实混合检索；项目记忆的索引片段及查询会发往所配置服务。提供商失败直接报告，不伪造向量或静默降级。

Python 持续内核单独记录会话内存与正式代码产物。其进程内存不随 Pi Checkpoint 恢复；任何支持模式及验证结论以 README 和 DEEP_STATUS 的最终记录为准。

## 新增 API

所有入口继承应用 Bearer 鉴权。项目资源读取还检查实际归属。

| 方法与路径 | 用途 |
|---|---|
| `GET /api/projects/:projectId/harness?sessionId=...` | 审批、研究角色、子任务、上下文预算和选材 |
| `POST /api/projects/:projectId/approvals/:id` | `{decision: approved\|rejected}` 并唤醒原生等待 |
| `POST /api/sessions/:sessionId/subagents` | 以角色、目标、上下文方式委派研究 |
| `GET /api/projects/:projectId/memory/search?query=...` | 实际索引检索，返回来源、行号和检索模式 |
| `PUT / DELETE /api/projects/:projectId/memory/items/:id` | 更新/删除长期记忆及索引 |
| `GET / PUT /api/sessions/:sessionId/research` | 原生会话科研状态 |
| `GET /api/projects/:projectId/resources?ref=...&offset=...&limit=...` | 有界资源读回 |
| `GET /api/sessions/:sessionId?cursor=...` | 原生历史及下一页游标 |
| `GET /api/projects/:projectId/events` + `Last-Event-ID` | 项目事件补读和实时 SSE |

支持的应用资源包括 `tool-result://<conversation>/<hash>`、`research-state://<conversation>/<field>`、`artifact://<id>`、`job://<id>/log`、`skill://<name>` 和具体 Memory 文件引用。它们是应用协议，不冒充 Pi 原生 URI。

子任务结果必须是包含所选 Profile 必需字段的 JSON 对象；格式错误会明确失败并保留原始答案。格式检查、工程 fixture、真实模型科研与科学质量审核是不同证据，分别记录于 `DEEP_STATUS.md` 和 `docs/upstream/`。
