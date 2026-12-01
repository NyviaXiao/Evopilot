# 深度优化独立集成审核

范围：本轮 bootstrap、Deep API、原生审批与子任务接线、执行后端、执行身份、回执及 Outbox 的有限源码审核。仅报告具体 Important 问题；本审核未运行新增测试、Benchmark 或全量评测，未修改生产代码。

## 1. Docker 共享数据路径错误要求宿主只读（Important，已修复源码）

当前 `execution/service.ts` 的 `normalizedSpec.inputs` 调用 `resolveExecutionInputPath(..., this.options.mode === 'docker')`，而 `scientific/workspace.ts` 第五参数是 `requireOsReadonly`。因此 Docker 模式会对宿主上的共享输入执行 W_OK 检查，拒绝宿主账户可写、通过容器 bind mount 保证只读的正常配置。`execution/environment.ts` 和 `execution/identity.ts` 已采用相反且正确的条件。应在可信专用账户模式检查宿主只读，在 Docker 模式依赖真实只读挂载。

收尾状态：执行线程已将条件改为 `mode !== 'docker'`，主线程已核实实际代码。Linux/Docker 实际执行仍取决于外部环境，不据此宣称部署已验证。

## 2. 审批未绑定停车前文件内容身份（Important，已修复及接线）

当前 `agent/runtime.ts` 的 beforeTool 为 submit_job 构建命令及参数后创建审批，没有捕获脚本或输入内容身份。`scientific/registry.ts` 的 createApprovalRequest 还主动移除 executionIdentity，`execution/identity.ts` 的 hashExecutionOperation 同样忽略该字段。直到批准后 `ExecutionService.submit` 才 captureExecutionIdentity。因此停车期间修改同一路径的脚本或输入，恢复后仍会消费原审批并执行修改后的内容；提交到启动前的身份复核无法覆盖此窗口。

收尾状态：`ExecutionService.prepareApprovalOperation` 在请求审批前捕获并规范化身份；Registry 保留该身份，批准后提交重新捕获并比较。主线程已在 bootstrap 接入，合成取消操作保留其独立操作约定。`tests/deep-execution-approval.test.ts` 新增等待期间修改输入后拒绝提交且不创建 Job 的检查；执行线程报告聚焦检查通过。

## 3. artifact:// 资源跨项目读取（Important，已修复源码）

原 `agent/runtime.ts` 的 readResource artifact 分支直接 inspectArtifact(artifactId)，没有确认产物所属项目；与同函数 tool-result、research-state、job 分支的项目检查不一致。拥有 B 产物 ID 时，可通过 A 项目资源接口读取 B 的产物检查与谱系。

当前源码已先检查 `options.services.listArtifacts(projectId)` 中是否包含该 ID，不属于所选项目则返回 403，再调用 inspectArtifact。主线程报告已复现修改前 200、修改后 403；独立审核仅核实当前源码，未重复运行该检查。

本次有限独立审核未追加其他已确认的 Critical/Important 问题。以上收尾状态由主线程追加，保留原始发现说明；没有为修复再开一轮重复全库审核。主线程额外修复了子任务结构化结果、Memory 引用路径及历史补页的会话归属。执行线程还处理了快速退出进程身份查询、watch 实际接口、Docker finally 清理及关闭时等待 Outbox 投递。来源及验证边界见 DEEP_STATUS.md 与 docs/upstream/。
