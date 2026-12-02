# 深度优化续跑交接

> 执行核对纠正（2026-12-02）：此前停止开发的判定过早，方案仍有 P0 实现缺口，不能仅等待模型凭证或服务器。以 `PLAN_ADHERENCE_AUDIT.md` 的源码对照和待办为后续依据；下文“已完成/冻结”仅为上轮阶段记录，不能代表方案整体完成。保留可用代码与已通过检查，继续补缺口，不重复已验证的前端整理。

项目：`C:/Users/xiao/Desktop/EvoPilot`；基线 `3f84f76`；当前分支 `codex/evopilot-3`。本轮源码与前端已保存为本地提交 `f6a1ea2`（103 文件，6412 行新增、469 行删除）；后续仅补交付状态记录。未推送远程，不重置、不清理用户文件或科研数据。按用户要求完整开发优先，仅必要检查，不重复全量 Benchmark。

## 已完成开发

1. `deep_execution`：已冻结。独立 Worker 快退出身份查询、启动窗口、预审批身份、只读条件、watch 实际接口、Docker finally 清理及等待 Outbox 关闭均已处理；聚焦结果见 DEEP_STATUS。bootstrap 已接预审批身份并 await execution.close，合成取消操作绕过可执行文件捕获。
2. `deep_memory_skills`：已冻结。真实 OpenAI embedding adapter、配置、Runtime/API 已接线；默认关键词模式；适配器 1 项及原 Memory/Skills 12 项聚焦通过。未用真实密钥发送外部请求。
3. `deep_science`：已全部冻结。SPrime、LOTER、DATES 方法、msprime 及人口史推断指南已交付，来源固定并明确限制；主线程另补统计/报告与 NumPy Bootstrap helper，实际小型合成 smoke 通过。Demes 不是推断引擎；Relate/FastSimCoal2 软件再分发许可未充分核实，未复制程序/模板或声称实跑。
4. `deep_runtime`：P1 Python REPL 已完成并冻结；bootstrap 已传 `pythonReplMode: executionOptions.mode`。trusted-dedicated 下实际跨调用保留变量、完整捕获 Python/原生/子进程输出、保存 cell、reset/close 和 timeout 清理。disabled/docker 明确拒绝。生命周期与 timeout 两项聚焦各 1/1 通过（Windows 进程树终止需要批准的提权测试环境）。清理失败保留引用、明确报错，不能标成进程已死；旧的测试进程已清理。服务重启不恢复 Python 内存。
5. 主线程：集成及必要检查、本地提交均已完成，三项 Important 已修复接线。最终 API/Memory 配置组 4/4 通过；预审批身份 2 项及子任务格式 3 项检查通过，Memory 具体资源读取红绿通过。最终生产构建通过。所有编码线程已完成，无未归并后台代码；勿重复已完成工作或自动推送。
6. 用户新增前端整理（2026-12-02）已完成，`product` 已冻结：主界面仅保留核心操作、内容、单位、空态及单一缺失提示；说明/限制/快捷键统一 `/help`，标题小图标链接章节。帮助新标签打开保留原授权状态；窄屏面板下拉，记忆命中正文直接呈现。1440/390/320 实际六面板检查无横向溢出及控件越界，主线程复看最终截图；详细记录 `UI_CLEANUP.md`。不要重复这轮已完成的前端整理。

原生 Runtime/Memory/Skills 主体已完成，不重新实现。主线程额外修复子任务结果契约：必须返回包含 Profile 所要求字段的 JSON，格式失败返回明确 `failed/error`；3 项聚焦检查已通过。其变更位于 runtime 的 subagentResult/listSubagents 与 agent/subagents.ts，不覆盖记忆线程正在修改的初始化部分。

## 继续条件及真实限制

- 本机模型未配置，不能声称真实模型科研端到端验收通过。`benchmarks/live.ts` 是显式真实模型入口，不自动审批。
- Linux Docker、PLINK2、GNU Parallel/scikit-allel 等依赖未具备全部实际运行条件；不要写成部署通过。
- 持久 Python REPL 已实现且聚焦验证通过，仅 trusted-dedicated；Docker 持续内核未实现。领域 Skills 仍以最终 science.md 中的真实覆盖为准。
- 若再次遇额度上限，保存文件/日志与各线程状态，等实际额度恢复后重试原线程；不要高频重试或切换模型绕过限制。
- 应用一次继续任务 id `evopilot`，计划本机时间 2026-12-02 04:45。不要为追踪此任务再创建重复定时任务。

## 运行状态

本机 API 与 Vite PID 记录于忽略文件 `work/dev-processes.json`，日志为 `work/api.stdout.log`、`work/api.stderr.log`、`work/web.stdout.log`、`work/web.stderr.log`。最终 API 65036（旧 55024 / 2528 / 86380 已停止），Vite 70460 保留。鉴权状态/项目/Skill API 实查正常，12 Skills 可发现；模型未配置。会话研究 GET/PUT 根据 Registry 实时选择 project_initial 或 native_conversation，不依赖旧前端缓存，已完成联调。保留实际工作区与全部原科研产物。`.env` 包含本机访问令牌，不打印、不提交。

必要记录参见 `DEEP_STATUS.md`、`DEEP_REVIEW.md` 与 `docs/upstream/`。截图为 `docs/development/screenshots/deep-harness.png`。不要把历史 40 测试/12 基准记作本轮新能力验收结果。
