# 最终工程完善交付记录

日期：2026-12-04。依据：本次用户提供的《EvoPilot 3.0 — 最终工程完善、部署与评测计划》。基线 `d3f5a478eda5cbe3a791627caf76b70d63c60f50`，在 `codex/evopilot-3` 上继续；开始时已读取源码、README、开发与迁移记录、测试、Benchmark，并核对基线与 GitHub main 一致。

本轮完成可在本机验证的工程实现及部署准备。真实账户模型验收、16 项模型科研评分和真实 Linux 部署尚未执行。没有更换 Pi Durable 1.7.0，没有新增 Runtime、任务引擎、数据库或 Trace 服务。

## 交付与成功标准

| 任务 | 本轮实现与证据 | 状态 |
|---|---|---|
| A Model Provider | 原生目录能力核实；国内 GLM 完整注册配置；OpenAI-compatible URL/模型/凭证变量/窗口/输出/能力/有限重试；原生 streaming、工具、Code Mode、前台与后台子会话、Compaction；Embedding 可配，默认关键词。 | 工程通过；真实 GLM 待账户确认 |
| B Unified Trace | 原生分页 Task/Submission/Entry/NestedCallDoc/UsageDoc 投影；request/run/span 关联；Context、Memory、Job、Approval、Artifact 引用；恢复结果去重；调用树、时间轴、JSON/CSV、默认不导出输入正文与密钥。 | 工程通过 |
| C Benchmark | 复用原入口并整合 core 测试组；16 项合成科研任务；独立 TypeScript 数值参考、文件内容校验、真实工具 span 检查、人工科学 rubric；JSON/CSV/Markdown；默认无调用预演，resume 只观察既有任务。 | 框架与预演通过；真实任务 16/16 NOT RUN |
| D Linux | 中文分步部署与诊断；用户级 Node24/Conda/科学软件；配置/密钥/目录权限；loopback/SSH；自己的 API 启停；Job、Signal、Parallel、REPL、Artifact、Trace 验收；轻量检查及启动脚本。 | 文档、静态约束与 Bash 语法通过；真实 Linux NOT RUN |
| 已有问题 | Selective 保留无词面交集的 HOT 约束；已授权失效资源 404 转明确缺失提示，权限错误仍失败；压缩不继续保留失效引用。Fresh 资源能力与 HOT 不可压缩超预算已有测试继续通过。 | 相关原生回归通过 |
| 工程回归问题 | API 关闭断开长 SSE；Worker 身份查询期间写好的终态回执不再被 unknown 覆盖；更新旧 UI 文案与旧登记时哈希测试，保持执行前指纹权威。 | 回归通过 |

模型配置：[MODELS.zh-CN.md](../MODELS.zh-CN.md)；Trace：[TRACE.zh-CN.md](../TRACE.zh-CN.md)；评测：[BENCHMARK.zh-CN.md](../BENCHMARK.zh-CN.md)；部署：[LINUX.zh-CN.md](../LINUX.zh-CN.md)。前轮记录保留，不把旧测试计数叠加为本轮结果。

## 已执行验证

环境：Windows x64、Node v24.18.0、固定 Pi 系列 1.7.0。完整命令与原始输出保存在本目录 `final-validation/`，工作过程日志另在忽略目录 `work/`。

| 命令/验证 | 实际结果 | 证据 |
|---|---|---|
| `npm test` | **119/119 PASS**；fail/cancelled/skipped 均 0，约 22.3 秒 | [tests.log](final-validation/tests.log) |
| `npm run build` | PASS，包含 TypeScript 与 Vite 生产构建 | [build.log](final-validation/build.log) |
| 本地 HTTP 模型联动（包含于全套） | 真实 Pi adapter 文本片段在 HTTP 完成前抵达前端事件；Tool Calling、Code Mode 嵌套调用、子会话；手动压缩真实发起摘要请求并继续使用；账本用量重开不重复 | `tests/provider-configuration.test.ts`、`tests/unified-trace.test.ts` |
| 浏览器（包含于全套） | Edge + 本地 API + 明确测试数据；创建项目/会话、SSE 中间文本与完成消息、Trace JSON/CSV 下载、300 条事件后继续刷新、数据登记；1440/390/320px 无页面横向溢出 | [browser.log](final-validation/browser.log)；截图 `work/final-ui/trace-*.png`（主线程已查看） |
| 科学工程 fixture | 原合成 VCF 的 LD/PCA/多样性/SVG 实算通过；独立评分契约 7 项通过 | 全套日志；`work/final-benchmark/fixtures-1796356462936/` |
| 16 项默认预演 | 全部 NOT RUN、Usage null；无 API/模型调用，三种报告已生成 | [预演 JSON](final-validation/live-dry-run.json)、[CSV](final-validation/live-dry-run.csv)、[报告](final-validation/live-dry-run.md) |
| Linux 准备 | 2 项静态约束通过（包含于全套）；两份脚本 Git Bash `bash -n` 通过，仅为语法检查 | [linux-syntax.log](final-validation/linux-syntax.log) |

取消竞态使用确定性注入先复现失败，再验证保留真实回执；另实测 Windows 取消进程树与恢复相关测试。全量最终回归已包含这些测试，不累加重复次数。

主线程检查各模块 diff 与真实日志，并安排独立只读代码审查。审查发现的两项 P2 均已修复：多轮 Benchmark resume 逐个确认 requestId 的完成根 run，子任务不能替代未接纳的末轮请求；Trace 刷新改用最新事件 ID，事件列表达到 300 条后仍能更新。两项回归均先复现失败再通过；[评分与恢复合同日志](final-validation/benchmark-contracts.log)记录 7/7，通过数不与全套重复累加。

## 用量与恢复口径

Trace 总用量包含原生已提交模型响应与原生压缩账本差额；不再累加 ToolResult 中可能重复的用量。Pi 1.7 未保存摘要逐调用身份，压缩差额以未归属聚合桶表示：有真实 Token，没有捏造 run、耗时或调用次数。Benchmark 只统计本请求及关联子任务可归属的模型 span，并明确提示未归属用量；任务费用不是完整账单。

未报告价格为 null，原生自定义模型必填的零价格占位不表示免费。Provider HTTP 内部重试不能从 Task attempt 推测；无法可靠统计的恢复次数为 null。恢复验证限于已提交持久化边界，不承诺任意程序内存恢复、任意外部副作用 exactly-once 或断电继续计算。

## 未执行与外部条件

- **真实 GLM / 16 项模型科研：NOT RUN。** 尚未确认用户账户实际免费模型、普通平台/Coding Plan 接口及可用额度。未读取或使用真实模型密钥进行推理，没有付费调用，也没有填写科学质量分数。官方免费候选与配置已在模型文档给出，账户资格不能由配置推断。
- **真实 Linux 部署、Linux Docker、GNU Parallel、R、PLINK/bcftools、服务器 Signal/Job/REPL/Artifact/Trace：NOT RUN。** 当前仅有 Windows 本机工程证据，未连接或修改服务器。用户应先在真实服务器执行部署文档第 1 步只读诊断，返回脱敏输出后逐步进行；后续阶段不能假设已经成功。
- HOT 必需内容本身超出模型可用窗口时仍明确报告预算缺口；没有静默删除约束或新增自动压缩架构。具体模型的科研质量、长上下文行为与并发配额需真实验收。

实现与必要工程回归完成后停止主动扩展。下一阶段是用户参与的服务器环境确认、免费模型单项验收，再按证据决定是否运行全部科研任务。
