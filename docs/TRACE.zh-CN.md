# 调用轨迹

开发者模式中的调用轨迹展示模型、工具（含 Code Mode 嵌套调用）、子会话、Job、审批和登记产物。调用树只表示原生 Task owner 关系。后台子会话、Job 和产物通过关联边展示，不伪装成同步调用。

模型用量来自原生已提交 AssistantMessage 及 UsageDoc 中独立记录的压缩摘要耗用；工具用量来自原生 ToolResultMessage 或 NestedCallDoc。汇总累加逐条模型响应和压缩账本差额，避免与父级工具重复计费。缓存读取和写入分别报告；目录费用估算与提供方报告明确区分，后者不表示已出账。未报告的零目录占位费用为空，空白不代表免费。模型响应耗时、任务起止时间都取自原生记录；任务耗时包含停车及恢复等待。

刷新会重新读取原生分页历史及 Task 记录。按原生 Entry/Task ID 去重；恢复和 Code Mode 重放不会把同一个已提交结果再次累计。Registry 中只保存顶层 requestId 与原生 submissionId 的关联、请求观察时间；不新增任务库或调度器。旧记录没有请求关联时仍能显示原生任务，但不会猜测所属请求。子会话由真实委派工具 task ID 关联；直接从界面启动的子会话没有所属顶层模型调用。

`GET /api/sessions/:sessionId/unified-trace?format=json` 提供结构化轨迹，`format=csv` 导出逐调用表。两者使用应用已有鉴权。JSON 保留调用关系和跨任务关联；CSV 适合统计单个 span 的时间和用量。`runId` 是原生 generation task 标识，`rootRunId` 关联后台委派来源。

导出采用允许字段投影：身份、工具/模型名、状态、计时和 Usage。不包含完整 prompt、工具参数/输出、脚本、环境变量、模型密钥或私有记忆正文。轨迹证明发生过哪些工程调用，不证明科学结论正确。真实模型验收与确定性 fixture 测试分别报告。

模型 span 的 `attempt` 来自原生 LiveDoc generation attempt，只在观察序列与已提交响应一一对应时填入；同 task/attempt 的恢复观察去重。它不计算 Provider HTTP 适配器内部的网络重试，不能用来声称供应商收到了多少次请求。失败响应保留状态与原生 Usage，错误文本不进入导出。旧失败记录缺少请求归属时保持未关联，避免把后续请求的用量算进去。

Pi 1.7 的压缩摘要模型调用只计入原生 UsageDoc，不产生 AssistantEntry。轨迹在同一原生事务中读取该会话的完整自有历史及 UsageDoc，按 provider/model 减去已经逐条展示的 AssistantEntry 用量，得到独立的 `usageAttribution: compaction_aggregate` 模型用量 span。它包括成功及失败的摘要尝试，参与 `summary.usage`，并单列 `summary.unattributedModelUsage`；不虚构逐次调用数、耗时、runId 或 rootRunId。`summary.modelCalls` 仍只数可识别的响应记录，不把聚合桶伪装成一次调用。重开和重读按原生账本重算，不重复累计。原生账本对费用来源只保留首条记录的标记，聚合差额的费用来源因此标为 unknown。

状态保持来源语义：原生 Task 成功为 `completed`，Submission 成功为 `done`；模型响应投影成功为 `succeeded`。消费者应按实体类型判断，不能把 Task 的 completed 误判失败。
