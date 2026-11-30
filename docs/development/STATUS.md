# 开发执行记录

方案：EvoPilot_3.0_Codex_开发执行方案.md。
初始环境：Windows，Node 24.18.0，npm 11.16.0，Python 3.13.12；目录仅方案和 AGENTS.md，无既有 Git/代码。
分支：codex/evopilot-3。用户指定当前目录，直接在当前目录初始化开发，不另建工作树。
并发限制：总计 4 个活动 agent（主线程 + 3 个子线程）；第四组任务轮换执行。模型采用方案指定且平台支持的 gpt-6-luna/xhigh。
共享边界：contracts/index.ts；主线程负责契约、科学服务集成和最终验收；子线程各自目录内编码，不修改其他线程文件或提交共享工作区。
验收：类型、单元/API、浏览器、真实科学程序及产物、幂等与恢复；真实模型调用和 Linux 专有能力必须有实测才标记通过。
未发现独立更细实施 spec；根目录方案为唯一需求依据。

## 已运行的阶段验证

- 官方 Pi Durable/Pi AI/chord/pi-schema 均固定 npm 1.7.0，安装完成；package-lock 保存完整来源与 integrity。git HEAD 查得 8d91521bf51a18cb362bfc651ea483bcc92a6914 仅作调研，不宣称与 npm release 相同。
- 数据/产物/Skills/Memory 的 9 项测试通过；合成 VCF 的真实 NumPy LD-pruned PCA、杂合度和 SVG 产物测试另 1 项通过。
- Fastify 的 3 项 API 测试已通过，使用明确标识测试依赖，不等于真实模型 E2E。
- Europe PMC 两次真实网络调用分别 HTTP 500 和连接超时，未标记真实检索验收通过。错误处理单元测试已通过。
- 可用 Python NumPy/matplotlib；Rscript、GNU Parallel、bcftools、PLINK 未在 PATH；WSL 默认权限返回 Wsl/E_ACCESSDENIED。
- Skills：ClawBio PCA MIT 内容已精简适配并保留许可证；BioMate PCA 与 CC-BY-4.0 已阅读但不导入；另外两仓库请求失败，未假称完成审查。
- 未发现配置好的项目模型凭证，真实模型推理/自主代码/模型 Subagent 需要凭证后才能验收。

## 已完成的本地开发范围

- runtime：原生 Harness、7 类 Extensions、Coding Tools、Parking/Signal、Memory、Child、Context/Reset、持久观察和启动恢复已接线；faux provider 驱动的真实框架测试通过，非 live LLM。
- execution：业务 SQLite、独立 worker、取消、CPU申请预算、幂等、回执、恢复和 outbox 通过真实进程测试；硬资源隔离不支持。
- product：React 工作空间、Fastify 鉴权 REST、聊天与项目 SSE、数据/任务/产物/文献/Context/Memory/Trace、静态构建服务已接通。Playwright 用现有 Edge 实际验证，无需假造浏览器结果。
- scientific_review：内容身份和有界读取修复及来源审核完成，科学边界回归测试通过。
- final_review：4 项实质问题有独立复现，已逐一修复并通过回归；原始问题和修复证据分别保留。
- main：共享契约、科学服务、生产接线、真实合成 VCF 计算、全量测试、基准、文档、Diff审核与本地版本记录。

## 最终本地验证（后续状态覆盖上文阶段快照）

- `npm test`：40/40 通过，0 skipped；完整证据 test-output.log。
- `npm run build`：类型与生产构建通过；证据 build-output.log。
- `npm run benchmark`：12/12 场景通过；证据 benchmark-output.log 与 benchmarks/results/。
- 本地访问：http://127.0.0.1:5173（Vite）或已构建静态页面 http://127.0.0.1:3000；仅回环监听。应用访问令牌已随机生成在被忽略的本地 .env，不记入此文档。
- 合成数据验收项目 ID：680d8108-bf2a-4885-b038-8c5160f4220d；真实 Job job_86f370754689e0479382a7f8，4 个实际产物已由 API 自动登记，项目明确标识非真实科研结果。截图 screenshots/live-workspace.png。
- 后台服务：API PID 80348，Vite PID 70460；实际跟踪文件 work/dev-processes.json，日志 work/api.*.log / work/web.*.log。PID 可能随重新启动变化，应先核对跟踪文件和服务状态，不盲目重复启动。
- Git 初始提交 f31515f；已验证实现提交 1fdc212，位于 codex/evopilot-3；产品补充证据单独文档提交，无远程推送。
- 已清理本次早期受限取消测试遗留的 6 组明确可识别测试进程树，保留 API/Vite 服务。最终静态首页 HTTP 200；未授权 API HTTP 401；模型 ready=false、hostExecutionEnabled=false。

## 继续开发 / 外部阻塞

当前不能宣称方案全部完成。详见 ACCEPTANCE.md：live 模型凭证未配置；实际 Linux 科研服务器未提供，GNU Parallel/PLINK/bcftools/R 没有安装；Docker daemon 未运行。OS 文件系统/网络/硬 CPU/内存隔离和外部共享只读数据目录接入尚未实现。Europe PMC 真调用失败待复查。

收到模型配置/服务器条件后，从真实纵向链路、Linux 执行与共享数据接入继续，不重做已通过的本地模块。不要使用 fictitious provider / mock / 测试输出宣称完成真实模型科研验收。模型额度不足时本地服务/已启动计算可继续，但模型线程没有不受额度限制的自动唤醒保证；本次未创建自动恢复任务。
