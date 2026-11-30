# 独立最终审核（2026-12-01）

审核对象是当前实际源码（包括未跟踪文件），不是初始提交 f31515f 的空 diff。阅读 AGENTS.md、开发方案第 18/19 节及 Agent / Server / Execution / Scientific 接线。未改生产代码。以下行号对应审核时源码，修复后可能移动。

## 已确认的问题

### P1：重启恢复后的 Agent 答案没有进入 API / Web 历史

- 位置：`agent/runtime.ts:420–445`、`server/bootstrap.ts:37–39`、`server/app.ts:138`。
- `Harness.resume()` 可以恢复原生任务，但业务 `chat.message` 和 `agent.update` 只由原 HTTP 请求所持有的 `runAgent()` 观察/等待过程发出。进程重启后该过程已经不存在。Session GET 只读业务事件，所以原生恢复成功的答案仍不会出现在用户界面。
- 真实 Pi Durable + faux provider 复核：第一运行调用 `wait_job` 并停车；关闭 runtime；用保存的 session 映射创建新 runtime；置 job succeeded 并调用 `signalJobComplete()`。输出为 `signals: 1`，等待 300ms 后 `services.emit` 事件为 `[]`；再显式使用原 requestId 调用 `runAgent()` 才取得原生已保存答案 `Recovered actual answer`。此处没有调用真实 LLM。
- 现有恢复测试通过再次调用旧 requestId 来取得结果，HTTP chat 接口却不接受该 ID，因此该测试不能证明自动恢复的 UI 链路。
- 另一个同源缺口：bootstrap 只调用 execution.reconcile，原生 Harness 是惰性打开的；没有完成 outbox 或新请求触发时，普通未完成推理不会在服务启动时恢复。
- 最小方向：启动时明确打开一个 Harness，并为恢复的根会话持续连接原生 watch；或者让 Session API 从原生 transcript 取答案。业务事件需要用原生 Entry ID 去重，避免与正常 runAgent 重复发消息。不要另建任务运行时。

最小回归测试可直接在现有 `a parked job wait is signaled ...` 测试上改动：

```ts
const recoveredEvents: { type: string; data: unknown }[] = [];
service.emit = (_projectId, _sessionId, type, data) => {
  recoveredEvents.push({ type, data });
};
recovered = createAgentRuntime({ ...runtimeOptions, sessions: [savedSession] });
status = 'succeeded';
await recovered.signalJobComplete('job-1');
// 不调用 runAgent，不重投原请求。等待恢复后的最终业务消息，设置有限超时。
assert.ok(recoveredEvents.some(e => e.type === 'chat.message'));
```

上游原生 API 已核实：`Conversation.watch(context, window?)` 返回 `WatchHandle<ConversationView>`；`call.value` 为 `{ conversation, entries, before?, docs }`。`entries` 是提交的 EntryRecord，`AssistantEntry.is(entry)` 可识别消息，`entry.id` 稳定。默认窗口为最近 50 条、增长至 100 条，恢复历史不能假设窗口包含全部遗漏消息；需要 `conversation.entries(query, limit, cursor, context)` 补读，或复用原生 `ConversationTranscript` 的 gap 机制。类型来源：依赖 `dist/harness/view.d.ts`、`types.d.ts`、`transcript.d.ts`。

### P1：并发首次请求创建多个原生 Harness，只关闭其中一个

- 位置：`agent/runtime.ts:358–370`、`:477–480`。
- `open()` 只检查最终 `harness` 值，而创建前包含多个 await。两个首次请求可以同时通过检查，分别打开 storage 和 Harness；后写入的覆盖前者。close 只能关闭最后一个。
- 实测在新 runtime 上 `Promise.all([openSession(session1), openSession(session2)])` 返回两个有效 ID（8、2），两个随后运行都可完成；调用 runtime.close 后删除临时目录失败：`EBUSY ... unlink ... agent.sqlite`，证明仍有未释放的原生存储句柄。
- 最小修复：共享一次初始化中的 Promise；启动时打开也仍应防止并发初始化。回归验证并发首次 openSession、两次运行和 close 后可完整删除临时数据目录。

### P2：子目录任务的相对产物路径解析错误

- 位置：`execution/service.ts:57–61`、`scientific/services.ts:56–58`。
- execution 在归一化时将 inputs/outputs 相对于项目根目录解析；输出登记服务却明确按 cwd 解析，但此时已经是绝对路径，cwd 不再生效。
- 实测真实 detached Node worker：cwd 为 `<workspace>/analysis`，程序写 `result.txt`，声明 `outputs: ['result.txt']`；任务 succeeded 且 `analysis/result.txt` 内容为 `actual output`，但保存的 outputs 指向 `<workspace>/result.txt`，registerJobOutputs 报 ENOENT。
- 最小修复：相对输入/产物先以已校验 cwd 解析，再执行 workspace 边界检查；或明确制定不同路径契约并保证生产者/消费者一致。普通分析子目录场景应纳入测试。

### P2：测试中的 model: undefined 不能阻止意外真实推理

- 位置：`tests/bootstrap.test.ts:11,17`、`server/bootstrap.ts:35`、`agent/runtime.ts:103–106`。
- 测试认为 model:undefined 表示未配置模型，但两层都回读进程 EVOPILOT_PROVIDER / EVOPILOT_MODEL。用户在正常配置模型和密钥的 shell 中运行测试时，chat 测试可能向真实提供商发送 `Analyze data` 并消耗费用，而不是返回预期 503。readiness 测试也受环境污染。
- 此项由调用链静态确认，未调用任何真实模型去复现费用。
- 最小修复：只在 bootstrap 解析环境配置，runtime 接受明确模型配置；测试需要明确禁用值或隔离环境变量，并断言未触发提供商请求。

## 核实通过的设计及边界

- 使用真实固定版本 Pi Durable 原生持久化、停车/信号、原生子会话，没有自行实现第二套 Agent loop。
- 子会话模型和 cwd 无须再次显式设置：已检查上游 createAgent，task-owned 新会话复制父 agent 配置；profile 再替换 extensions。没有把这一点误报为子会话配置缺失。
- 完成事件与 outbox 在业务 SQLite 事务内登记；返回前校验 workspace 路径及软链接；API 使用 bearer token；SVG 预览带 sandbox/default-src CSP 与 nosniff。
- 宿主执行默认关闭。当前源码明确标识 filesystem/network/memory 为 unsupported，CPU 为 cooperative-only；本审核不将本地可信模式称为安全多用户服务器部署。

## 未作独立结论的项目

- 真实模型端到端研究、Europe PMC 可用性、GNU Parallel / PLINK / R：沿用主开发已登记的环境阻塞，本次不伪报验证。
- Inspector 的大文件有界 IO / 内容身份：由另一位独立审核者检查和修复，本次不重复产生结论。
- 浏览器交互与截图：由产品审核者执行，本次未冒充浏览器验证。
- OS 级执行隔离 / 硬资源限制：明确未实现，属于验收限制；没有提出未经授权扩大主机权限的修复。

## 审核结论

修复并回归验证上述恢复、并发初始化和路径问题后再声明这些链路完成。现有原生框架接线及诚实环境边界可以保留；本审核没有要求新增调度平台或广泛防御性框架。
