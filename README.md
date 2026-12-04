# EvoPilot 3.0

群体遗传学研究 Coding Agent 工作空间。React/Vite + Fastify 模块化后端，直接依赖 Pi Durable 1.7.0；不自建 Agent Loop 或第二套持久化编排。本轮交付与真实验证范围见 [最终工程记录](docs/development/FINAL_ENGINEERING.md)。此前 [核心开发记录](docs/development/CORE_STATUS.md)、[深度开发记录](docs/development/DEEP_STATUS.md)保留；上游版本和迁移方式见 [来源账本](docs/upstream/SOURCE_MIGRATION.md)。

模型接入与免费 GLM 示例见 [模型配置](docs/MODELS.zh-CN.md)，观测与导出见 [调用轨迹](docs/TRACE.zh-CN.md)，16 项科研任务及评分见 [Benchmark](docs/BENCHMARK.zh-CN.md)，服务器操作见 [中文 Linux 分步部署](docs/LINUX.zh-CN.md)。

## 本地启动

要求 Node.js 24（使用 `node:sqlite` 和原生 TypeScript 转换）、npm；科学 smoke analysis 需要 Python、NumPy、matplotlib。不要修改共享服务器全局环境，生产科研软件放在现有或专用 Conda/Mamba 环境内。

```powershell
npm ci
# 仅首次且尚无 .env 时复制；当前本地开发已生成带随机访问令牌的 .env
Copy-Item .env.example .env
# 在本地编辑 .env：至少设置高强度随机 EVOPILOT_API_TOKEN
npm run dev
# 另一个终端
npm run web
```

打开 http://127.0.0.1:5173，输入与 `.env` 相同的应用访问令牌。不要把模型密钥填在网页中，也不要提交 `.env`。Vite 将 `/api` 代理到本地 3000 端口。后端默认只监听回环地址；请不要直接暴露带任意代码执行能力的服务到公网。

部署本地生产构建时运行 `npm run build` 后再运行 `npm run dev`，后端会同时提供 `dist` 页面和 API，访问 http://127.0.0.1:3000。此时不需要另开 Vite。远程服务器应使用实际受控账号/容器和已配置 TLS 的访问入口，不能直接开放宿主执行权限。

真实模型推理需通过 YAML 的 `model` 或成对的 `EVOPILOT_PROVIDER`、`EVOPILOT_MODEL` 明确选择，并配置对应服务端 API Key。支持原生目录及完整声明的 GLM / OpenAI-compatible 模型；成对环境选择覆盖 YAML，使用 YAML 自定义模型时应清空旧选择变量。未配置时，项目、会话、数据/产物浏览仍可使用，模型聊天明确返回不可用，不会降级成演示答案。项目中测试所用 faux provider 仅供确定性框架测试，绝不是科学 Agent 端到端实测。

默认禁止执行。通过 `EVOPILOT_CONFIG` 指向服务器配置文件（示例为 `environments/evopilot.example.yaml`），选择 `execution.mode`、共享只读数据根、模型、上下文预算及子线程 Profile。模型密钥仍由提供商环境变量读取，不写入配置文件。

记忆检索默认使用本地关键词搜索。可在服务器 YAML 显式设置 `memory.embeddings` 开启 OpenAI 或兼容服务的混合检索；此时记忆文本与查询会发送至所选服务，凭证从配置的服务器环境变量读取。服务端请求或响应错误会直接报告，不会静默退回关键词模式。

`trusted-dedicated` 在专用可信账号权限下运行原生编码工具与独立 Job，路径检查不等于操作系统隔离；CPU 仅协作分配，显式 `memoryMb` 请求拒绝。`docker` 使用实际 Linux Docker daemon 和已安装镜像，配置 `execution.image`，以只读根文件系统、工作区可写挂载、共享数据只读挂载、禁网及 cgroup CPU/内存运行。应用不会自动安装或拉取镜像。Windows 本机尚未实测 Linux Docker 后端。旧环境变量 `EVOPILOT_ALLOW_HOST_EXECUTION=true` 对应 `trusted-dedicated`；配置文件中的执行模式优先。

## 科研使用

1. 创建项目、科研会话。数据位于应用数据目录的 `workspaces/<project-id>/`；网页显示实际项目工作目录。把小型测试输入放到项目内，再通过数据登记入口登记相对路径。大型数据可登记在 `sharedReadOnlyRoots` 下；可信账号模式要求实际只读权限，Docker 模式使用只读挂载，无需复制大型基因组数据。
2. 配置模型后，用自然语言提出问题。Agent 可按需发现、读取 Skills、检查环境、读取数据、编写和修改代码，通过原生工具或 Job 执行；长计算通过原生 Parking/Signal 等待。所有结果必须来自实际执行。
3. 查看计算状态、日志、产物、代码、图表和文献证据。开发者视图展示真实事件及状态。文件检查通过不等于科学结论正确。
4. `.env` 的 `EVOPILOT_DATA_DIR` 下有业务 SQLite、Pi SQLite、项目 Workspace 和独立 Job 日志/回执；不要清理仍在运行的 Job 文件。服务重启会核对现存进程与回执，不根据聊天猜测成功，也不盲目重跑不确定任务。
5. Harness 面板展示真实审批、上下文、子任务和记忆检索。Agent 提交/取消 Job 时可持久化等待审批；批准绑定具体操作及提交前输入/脚本身份。聊天历史读取原生 Pi 记录，项目事件支持断线后按游标补读。大型工具输出保留完整资源，可分页读取。

## 验证

```powershell
npm run typecheck
npm run build
npm test
npm run benchmark
```

Benchmark 输出真实子进程的退出状态、耗时、环境和日志到 `work/final-benchmark/`，历史 `benchmarks/results/` 保留。可用 `npm run benchmark:core` 单跑核心工程组。`npm run benchmark:plan` 默认仅生成 16 项科研任务的 NOT RUN 报告，无模型调用；真实调用必须显式 `--run`。JSON/CSV/Markdown 分开记录工程 fixture 与真实模型结果，未测量的值为 null。`benchmarks/fixtures/tiny.vcf` 是明确标识的原创合成数据；`benchmarks/analyze.py` 对其实际做 LD pruning、NumPy SVD PCA、按位点杂合度和 SVG 绘图，不宣称它是一般生产 VCF pipeline 或真实群体研究证据。

独立进程恢复测试会退出提交 API 子进程，再接管仍运行的真实计算，验证输出、幂等与 outbox。该测试不保证断电后恢复任意程序内存。GNU Parallel、PLINK、bcftools、R 以及 Linux systemd/cgroup 的实测必须在实际安装的服务器上进行，不能用本机 Python 结果替代。

`npm run acceptance:live -- --help` 查看真实模型科研验收入口。该入口调用实际本地 API，要求已配置模型和受控执行环境；不会自动批准操作。工程 fixture 测试不代表真实模型已完成科研验收。

探索性 Python REPL 通过 deferred `python_repl` 工具提供，仅在 `trusted-dedicated` 下启用；变量按 Pi conversation 共享，支持执行、reset 和 close。每个单元格源码保存到项目 `.evopilot/python-repl/<conversation-id>/`，但依赖前序变量的单元格不等同于独立脚本；正式结果仍需整理为有顺序、可重跑的脚本和参数。Python 进程内存不跨服务重启恢复。`disabled` 与 `docker` 模式会明确报告不可用：当前 Docker Backend 每次命令创建并删除容器，尚无持久容器接口。REPL 在专用可信 OS 账号下运行，与 Bash 共享相同信任边界，不提供额外隔离。

## 代码边界

- `agent/`：Pi 原生 Harness、科研 Extensions、Skills/Memory、科研 Context、Child Conversation 与 trusted-dedicated Python REPL。
- `execution/`：独立科研 Worker、进程回执、查询/取消、核对与完成投递。
- `scientific/`：业务 SQLite、Workspace 受控路径、检查器、产物与 provenance、Europe PMC。
- `server/`、`web/`：鉴权 API、SSE、科研工作空间。
- `contracts/`：共享实体和服务接口；`skills/SOURCES.md`：来源、版本、许可证和取舍。

上游依赖固定在 `package-lock.json`。Pi 为 MIT；选择性适配的 ClawBio 指导保留原许可证，未整体导入其 Runtime、脚本或参考数据。未核实许可证的上游不会导入。

深度架构、状态权威及新增接口见 [架构说明](docs/development/DEEP_ARCHITECTURE.md)。科研来源和适用范围见 [Skills 来源](skills/SOURCES.md)。
