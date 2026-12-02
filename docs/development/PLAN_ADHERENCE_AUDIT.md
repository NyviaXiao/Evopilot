# 深度优化方案执行核对与完成结论纠正

核对日期：2026-12-02。核对对象：用户提供的 `EvoPilot_3.0_Harness_深度优化_Codex开发执行方案.md`，与 `d0ab6a5` / `f6a1ea2` 的已交付实现。本文是源码对照记录，不是新增科研验收报告。

## 结论

已有实质开发按该方案开展，但整份方案尚未完成。此前“主要代码已完成，只剩真实环境验收”的表述过早：存在不依赖模型凭证、服务器或科研软件的 P0 实现缺口。之前的工程测试、构建和界面检查结果仍成立，但不能推导整份方案已完成。原交接中的“冻结/完成”仅说明当时线程停工，不应成为后续停止开发的依据。

## 已有符合要求的实现

- Pi 原生 Harness、Documents、Signal/Parking、Tool Search、QuickJS Code Mode 和编码工具确实参与调用，不是仅创建同名目录；见 `agent/runtime.ts:137`、`agent/runtime.ts:394`、`agent/context.ts`。直接使用固定版本原生能力符合方案第 5 节，并不要求为了显示深度而修改内核。
- 独立 Worker、预审批执行身份、回执、Outbox、项目资源归属，以及前端帮助页和窄屏整理已有实现及相应工程检查。此前的通过记录不撤销，也不升级为真实科研验证。

## 确认的差距

| 方案要求 | 源码证据及实际差距 | 当前分类 |
|---|---|---|
| 第 11 节 Curation，方案第 289 行；重要决策/复杂任务/压缩前的提取、更新、去重和冲突修正 | `agent/runtime.ts:376` 的保存工具仍主要追加；`agent/memory.ts:328` 有显式 upsert API，但不等于已接通完整的记忆整理流程。`agent/runtime.ts:893` 的 compact 路径只同步索引、checkpoint 后调用原生 compact，没有提取未保存的重要事实 | 部分实现，P0 待补 |
| 第 11 节：配置真实 Embedding 后 Agent 检索也应实际使用 Hybrid | 原 `agent/runtime.ts:334` 调用旧 `searchMemory()`；`agent/memory.ts:460` 重新打开无 embedding 配置的 store，并按字面命中筛行，与 ContextBuilder 使用的配置 store 不一致 | 本次已复现并修复这一处接线，整体 Memory 仍未完成 |
| 第 12 节模型预算及递归约束，方案第 307 行 | `agent/subagents.ts` 的 Profile 字段、`server/configuration.ts` 及 `agent/runtime.ts:577` 有并发准入，但没有落实子任务模型消耗预算控制；子级不开放继续委派不等于实现了方案所列可管理的递归/预算能力 | 部分实现，P0 待补 |
| 第 12 节异步交付和父任务查询 | `agent/runtime.ts:623` 仅为 foreground 设置 notify；`agent/runtime.ts:664` 的模型工具只提供委派参数。应用层 `listSubagents` 能查询，后台任务确实能运行，但父模型尚缺少对等的查询/等待/收取结果工具闭环 | 部分实现，P0 待补 |
| 第 8.1 节基础中断重放测试，方案第 198 行 | `tests/agent-runtime.test.ts` 的 Code Mode 用例证明普通沙箱嵌套调用；没有找到针对 Code Mode 中途关闭后恢复、避免重做已完成嵌套操作的专门回归。原生依赖提供重放能力不能代替该项应用验收 | 已接入，所需工程验收未完成；不需真实模型即可补 |
| 第 4 / 15 节成熟实现与科研资源迁移 | `docs/upstream/memory-skills.md`、`runtime.md` 明示多项为本地机制适配；`docs/upstream/science.md:9` 起逐项区分指南、独立 helper、调用包装器和未迁入程序。方案允许有依据的机制适配，但仍须逐项证明保留能力及取舍；“12 Skills”只能说明发现数量，不能证明科研程序和迁移目标均完成 | 已做一部分，不能统称完整深度源码迁移 |
| 第 24 节代表性科研纵向案例，方案第 597 行起 | 现有确定性 provider 预设调用不能证明真实模型自主生成/修改/运行科研程序；真实模型、Linux Docker、PLINK2/GNU Parallel 等验收尚未通过 | 外部条件受阻 / 未验证，与上面的代码缺口分开 |

## 本次实际修复与验证

`search_memory` 现改为复用 Runtime 按配置开启的项目 MemoryStore，保留 Hybrid 命中及来源信息，不再走无配置的旧包装器。

新增回归使用确定性 embedding 向量和真实 Pi/QuickJS 嵌套工具调用：输入查询与记忆正文没有字面重叠，只检查 **toolResult**，避免把系统上下文里的召回内容误算成工具返回。修复前测试失败，修复后与原有 Code Mode 用例一起通过 2/2；未调用付费模型或外部 embedding 服务。命令：

`node --experimental-transform-types --test --test-name-pattern="configured hybrid store|native Code Mode" tests/agent-runtime.test.ts`

`npm run typecheck` 通过。本次没有运行全量测试、Benchmark 或科学质量评测，也没有把这两项通过升级为其余差距已解决。

## 后续顺序

先补不依赖外部环境的 P0：记忆工具/整理生命周期的一致性、子任务预算及异步结果闭环、Code Mode 中断恢复回归，再按固定来源逐项复核迁移保留程度。已验证的底层和前端保持；真实模型与 Linux 科研环境验收单列条件。不得再用“仅待环境验收”或目录/测试数量作为完成结论。
