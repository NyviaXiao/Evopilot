# 核心 Harness 最终优化交付记录

方案：`EvoPilot_3.0_核心Harness最终优化_Codex开发执行方案.md`。日期：2026-12-02。基线 `0962fbf`，分支 `codex/evopilot-3`。

**本轮可验证的工程开发已完成。** 按第16节验收逐项落实 Context / Memory / Subagent、Runtime 与必要 Web/API 联动；未将工程 fixture 冒充真实模型自主科研验收。Skills 专业内容扩充、Software Discovery/Research Engine、全科研软件安装未扩入本轮。

## 实际交付与验收

| 范围 | 状态与真实调用链 |
|---|---|
| Context Budget / HOT | PASS：`agent/extensions/context.ts` 在原生 Section 和 `GenerationTask.beforeRequest` 构建上下文；消息、真实工具 Schema、完整稳定 Section、中文与输出预留纳入估算。HOT 保留，预算不足明确报告；可选资源按相关性和预算选择。 |
| Pruning / Reference | PASS：`agent/pruning.ts` 只替换已证明过时且有正向节省的旧文件读取体；保留原始历史和配对。完整输出经 `tool-result://` 回读；中文/emoji 的 UTF-8 分页不丢字。统一 Reader 访问真实 Dataset/Evidence/Artifact/Job/Memory/Skill/ResearchState，执行项目、scope、capability 与显式引用检查。 |
| Compaction / Reset | PASS：真实原生自动、手动 Compaction 及 Reset 路径已验证；继续读取科研资源。仅在现有 ResearchStateDoc 保存已知 HOT key、任务及经验证的引用连续性；自然语言摘要仍由 Pi 生成，新用户任务优先于旧任务指针。 |
| Prompt / Usage（P1） | PASS（结构）：稳定身份/项目规则与动态研究内容拆 Section；当前 view 估算与实际 request 投影事件分开，均不冒充 Provider Usage。未报告缓存命中率或 Token 收益，未移植 OMP 全套缓存 TTL/年龄裁剪。 |
| Memory Retrieval / Curation | PASS：严格匹配优先、召回不足才放宽；LD/QC/K8/中文短词及长句、FTS/LIKE 去重和 RRF、纯关键词/混合模式均有回归。稳定 ID 的 search/get/save/update/delete、scope、只读限制和来源实际生效。修订保留历史但普通搜索不召回旧值；旧 Markdown 路径可 CRUD。 |
| Memory Flush / Index（P1） | PASS（明确边界）：真正的原生 beforeCompact 提取根会话用户明确要求记住的内容，并能后续检索；SQLite checkpoint 不冒充提取。子任务的 user-role 可能由模型生成，自动提取不标为 owner；正常工具以 agent 来源整理。未变化分块/跨文件同模型向量复用、删除、模型切换、查询缓存与有界 embedding 并发已验证。没有额外每轮 LLM 或自动语义删库。 |
| Subagent 生命周期 / Context | PASS：launch/list/get/wait/collect/cancel 实际模型工具与 API；后台父任务继续、完成先于等待、持久化等待跨重启、取消和旧 queued 记录恢复。Fresh/Selective/Fork、父级能力交集、只读及 memory/resource 策略逐请求生效。默认 Literature Fresh、Analysis Selective；盲审使用 Fresh 和受限能力。 |
| 子任务结果 / Binding / Budget | PASS：原子 Child/Fork+Doc、request/submission 幂等；同项目两 Session 的相同 requestId 使用不同输出目录，恢复沿用原生持久 cwd。新结果严格校验字段类型和真实资源引用；历史已接受终态不按新 schema 回写，未伪造新验证标记。原生 maxTurns 与并发限制生效；不宣称独立 Token/费用硬上限。 |
| Code Mode / 原生回归 | PASS：真实 QuickJS 多嵌套调用在已提交结果/停车边界关闭并重开 Harness，复用已提交结果，没有重复执行计数副作用。原生工具、审批 memo/停车、Job 信号、REPL、会话历史及恢复回归通过。不能恢复 QuickJS/REPL 任意内存或保证任意命令 exactly-once。 |
| Runtime / Service 协作 | PASS：Context/Memory/Subagent/Policy/Tool Output 为实际原生扩展，主 Runtime 组合装配，未加第二套 loop/scheduler/Task DB。SessionBindingDoc 为 project/session/parent/policy 权威，不再从 workspace Map 推断。新 `register_artifact` 复用现有 Services，让普通代码生成的文件入库/查看/引用；保留登记身份，不伪造 Job 谱系或科学结论。 |
| Web / API / Events | PASS：子任务操作、完整记忆编辑/删除、Context 估算与请求/裁剪/压缩事件、资源分页已联通。事件持久化并增量读取、按 ID 去重；Child 不向主聊天发布整份答案。重试委派保持 requestId，未启动原生会话的预算为空状态。说明集中在 help；宽屏及窄屏没有横向页面溢出。 |
| 来源与范围 | PASS：Pi 固定 1.7.0，来源、固定 revision、源码路径、许可、采用及排除理由见 `docs/upstream/core-*.md` 和 SOURCE_MIGRATION。主线程核实实际 OMP/pruner 源码，不将机制适配称为直接源码移植。没有扩建 Skills/Research/Software Discovery 引擎。 |

## 验证证据

集中工程命令：

```powershell
node --experimental-transform-types --test tests/core-context.test.ts tests/core-subagent.test.ts tests/core-memory.test.ts tests/core-memory-extension.test.ts tests/core-api.test.ts tests/core-codemode-recovery.test.ts tests/context-builder.test.ts tests/agent-runtime.test.ts tests/deep-memory.test.ts tests/memory-configuration.test.ts tests/deep-api.test.ts tests/native-coding.test.ts
```

结果 **53/53 PASS**，约7秒；完整输出 `work/core-verification.log`。之后对 Literature Fresh 默认值及历史终态兼容调整复测受影响 runtime/subagent 19/19 与 subagent 6/6，通过。现有 Skills/资源回归 `tests/agent-resources.test.ts` 另 **3/3 PASS**，合计56个不同工程检查；不将重复复测相加计数。旧 Context 测试改为完整渲染开销/HOT 超预算的实际契约，旧 findings fixture 改为数组；未通过放宽实现来掩盖失败。

- `npm run build`：PASS（含 TypeScript）；`npm run typecheck`：PASS。
- `node tests/core-web.smoke.mjs`：PASS。真实本地生产预览 + Edge headless + 明确 HTTP fixture；提交/失败重试、等待时取消、收取、长记忆完整编辑/删除、资源分页、事件游标、空状态、无浏览器脚本错误，1280/390/320 px 无页面横向溢出。见 `CORE_WEB.md`；主线程已查看截图。
- `python benchmarks/analyze.py benchmarks/fixtures/tiny.vcf work/core-science-smoke`：PASS。仅复用一个小型合成 fixture，6样本/8变异，生成 PCA TSV/SVG 和多样性摘要；`scientific_conclusion=not_assessed`。没有重复全量 Benchmark/消融/复杂科学评估。
- 本机受限工具权限曾拒绝 taskkill/esbuild，正常本机权限下相同检查通过；没有修改产品逻辑来隐藏环境失败。测试遗留的进程已按明确身份清理。

## 尚未实测的外部条件

- 真实模型自主科研：NOT RUN。本机 `/api/status` 返回模型尚未配置；没有发送付费 Provider 推理。配置模型和凭证后使用现有 `npm run acceptance:live -- --help` / opt-in live 入口，不把 fixture 当作真实模型能力。
- 实际 Linux/Docker/GNU Parallel/PLINK/R 服务器：NOT RUN。未安装或改动全局科研环境；保留现有受控路径/独立 Worker/Receipt/Outbox/审批实现和已知边界。可信账号模式不是强沙箱，取消 Child 不等于停止独立科研进程。
- 语义式自动记忆筛选、跨项目 User Memory、全量专业 Skills 内容和复杂科研质量评估不冒称已验收；本轮明确用户保存提取和常规 Memory 工具已完成。

## 工作区与后续

主线程完成实际 diff/源码审核并处理跨模块缺陷；三个 Luna 先并行，Memory 完成后启动第四个 Web 线程。Context/Web 线程末尾遭遇平台额度限制，主线程接管其落盘代码完成余下修复、文档、构建和浏览器验证。

当前源码保留在现有 `codex/evopilot-3` 分支，未重置用户数据，未自动推送 GitHub。应用以实际 `.env` 启动，本机入口 `http://127.0.0.1:3000`，开发预览 `http://127.0.0.1:5173`；最新 PID 及日志在忽略目录 `work/dev-processes.json`、`work/api.*.log`、`work/web.*.log`。模型配置缺失仍如实显示，不降级成演示答案。
