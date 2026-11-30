# EvoPilot 产品验收证据

日期：2026-12-01

## 本机 Web 工作区

通过 Vite 页面 `http://127.0.0.1:5173` 连接 Fastify API `http://127.0.0.1:3000`。Bearer 令牌由页面临时持有，测试过程未将令牌写入 URL、截图或输出。

使用项目 **合成数据验收 · 非真实科研结果** 检查真实项目记录：

- 页面显示 Pi AI 模型尚未配置，因此没有向模型提交对话。
- 项目数据列表显示 `tiny.vcf`。
- 产物列表显示真实执行任务登记的 `pca.svg`、`pca.tsv`、`summary.json` 和 `README.md`；验证状态为 `file_integrity_passed`。
- 右侧预览从项目 Workspace 读取并渲染实际 `pca.svg`。图中标注为合成测试数据，不能作为科研结论。
- 主机代码执行权限保持关闭。

![合成 PCA 验收工作区](screenshots/live-workspace.png)

截图文件：[live-workspace.png](screenshots/live-workspace.png)

## 自动检查

主开发记录的最新结果：完整测试 **40/40 通过**，生产构建通过。API 覆盖 Bearer 鉴权、项目和会话、SSE 聊天及项目事件、任务控制、数据登记、产物预览边界、Memory、Skills、Evidence 和上下文操作；浏览器覆盖登录、建项目、发起会话、SSE 回复及项目数据登记。

## 验收边界

本次 Web 验收确认了真实 API 持久化记录的读取、事件展示和实际产物预览。当前环境没有配置 Pi AI 模型和凭证，因此模型驱动的对话流程尚未在本机浏览器中执行。截图中的 PCA 来自明确标注的合成验收数据。
