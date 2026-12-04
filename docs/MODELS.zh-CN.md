# 模型与向量服务配置

服务端固定使用 Pi AI / Durable 1.7.0。没有新增 Agent Loop。同时设置 `EVOPILOT_PROVIDER` 和 `EVOPILOT_MODEL` 时，两者覆盖 YAML 的模型选择；仅当选择与 YAML 完全相同时沿用 YAML 的地址和元数据。使用 YAML 配置免费 GLM 或兼容服务时，请清空这两个选择变量，避免旧配置覆盖。凭证仅由服务器环境读取。未选模型时仍可使用项目管理；推理明确不可用。配置不会自动发起测试推理，不读取网页输入的模型密钥。

原生目录模型仅需 `provider` 和 `modelId`，例如 `openai`、`anthropic`、`zai`。实际 ID 由安装版本的原生目录决定；不存在的 ID 会直接报错。注册使用 `builtinProviders()`、`createModels().setProvider()`；请求仍由 Pi 原生 Provider 执行。stream、工具参数增量、usage、Code Mode、子会话与 compaction 均沿用同一个 Models 接口，没有模拟答案或备用提供商。

## 智谱免费文本模型

2026-12-04 核查[官方模型概览](https://docs.bigmodel.cn/cn/guide/start/model-overview)：`glm-4.7-flash` 标注为免费文本模型。[模型说明](https://docs.bigmodel.cn/cn/guide/models/free/glm-4.7-flash)列出文本输入、200K 上下文、128K 最大输出、思考、流式及 Function Calling。[官方 OpenAI 兼容说明](https://docs.bigmodel.cn/cn/guide/develop/openai/introduction)使用 `https://open.bigmodel.cn/api/paas/v4/`。账户可用性、并发及限流须查看自己的控制台；没有核实特定账户资格，也没有进行任何真实调用。免费模型不代表 Embedding、联网搜索或其他产品免费。

安装的 Pi 目录不含 `glm-4.7-flash`。原生 `zai` 的默认地址是国际 Coding `https://api.z.ai/api/coding/paas/v4`，`zai-coding-cn` 默认地址是国内 Coding `https://open.bigmodel.cn/api/coding/paas/v4`，两者均不能充当国内免费通用接口。请复制 [YAML 示例](../environments/evopilot.example.yaml) 的完整 Flash 配置，显式指定国内通用地址及 `ZHIPU_API_KEY`。该配置使用原生 Z.AI thinking/tool-stream 协议，并通过原生 `createProvider()` 添加明确声明的模型元数据。示例将单次输出限制为 32768；不是模型最大输出能力的声明。

## 自定义兼容服务

`provider: openai-compatible` 使用原生 `openAICompletionsApi()`，不是 OpenAI Responses。必须同时设置 `modelId`、`baseURL`、`keyEnv`、`contextWindow`、`maxTokens`、`input: [text]`（可含 image）、`reasoning` 和 `tools: true`。数值和能力必须取自该服务官方资料；配置声明不证明模型实际具备能力。EvoPilot 需要工具调用，明确拒绝 `tools: false`。原生已知模型允许覆盖 URL、凭证环境变量和这些元数据，同时保留其原生 API 协议。

自定义条目的成本字段以 0 作为 Pi 必需的未知价格占位，不代表免费或费用实测；token usage 来自响应。不要根据该占位估算账单。不同兼容服务可能有额外协议差异；当前 generic 配置只覆盖标准 Chat Completions，不承诺任意厂商扩展都兼容。

`maxRetries` 默认 2，允许 0–5；`maxRetryDelayMs` 默认 10000，必须为正整数。实际调用复用 Pi 的 provider retry，OpenAI adapter 关闭 SDK 自身重试，从而避免双重重试。408/409/429/5xx 及其服务端 retry headers 按原生策略处理，超过服务端等待上限即失败；没有静默换模型、无限重试或部分输出重放。其他原生厂商是否支持这些选项以该原生 adapter 为准。未额外增加并发限流器，子任务并发继续由现有 Harness 配置限制。

## 记忆 Embedding

默认不配置 `memory.embeddings`，使用本地关键词。开启后记忆文本和查询会发送到所选向量服务。`provider: openai` 保留 `text-embedding-3-small`、OpenAI baseURL 和 `OPENAI_API_KEY` 默认值；`provider: openai-compatible` 必须显式填写 `model`、`baseURL`、`keyEnv`。请求发送到 `<baseURL>/embeddings`；网络、HTTP 和非法向量直接报错，不退回关键词。向量索引身份包含自定义地址和模型，避免不同服务同名模型混用缓存。向量请求没有应用层自动重试。

## 验证与来源

`node --experimental-transform-types --test tests/provider-configuration.test.ts tests/memory-configuration.test.ts`：本地确定性 HTTP fixture 验证真实 Pi adapter 的文本流、工具 JSON 增量、usage、429 后恢复和持续 429 的有限重试，以及兼容 Embedding 地址与请求。fixture 使用自有临时测试键，无外网推理。它证明接线与协议行为，不证明真实 GLM 的科研表现、Code Mode 质量或账号免费额度。原生 Harness 的 Code Mode、子会话、压缩回归仍见核心测试及开发记录。

源码依据：安装的 `@earendil-works/pi-ai/dist/models.js`、`providers/all.js`、`providers/zai.js`、`providers/zai-coding-cn.js`、`providers/data/zai.json`、`api/openai-completions.js`、`utils/provider-retry.js`（1.7.0，MIT）。没有修改依赖或升级上游。
