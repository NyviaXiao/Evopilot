# EvoPilot 3.0

群体遗传学研究 Coding Agent 工作空间。React/Vite + Fastify 模块化后端，直接依赖 Pi Durable 1.7.0；不自建 Agent Loop 或第二套持久化编排。当前开发状态与未通过验收项见 [开发记录](docs/development/STATUS.md)。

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

真实模型推理需明确填写 `EVOPILOT_PROVIDER`、`EVOPILOT_MODEL` 和对应 API Key；支持的实际模型以所固定 Pi AI 版本的提供商目录为准。未配置时，项目、会话、数据/产物浏览仍可使用，模型聊天明确返回不可用，不会降级成演示答案。项目中测试所用 faux provider 仅供确定性框架测试，绝不是科学 Agent 端到端实测。

`EVOPILOT_ALLOW_HOST_EXECUTION=false` 为默认值；开启前必须把服务放在专用可信账号、容器或已受控执行环境内。Pi 原生 Bash/Read/Write/Edit 与独立 Job 在宿主账户权限下执行，工作目录校验不是操作系统沙箱。当前适配器不声称强制隔离网络、文件系统或硬 CPU/内存上限；显式 memoryMb 请求会拒绝。不要在拥有敏感数据和密钥的共享高权限账户里开放任意代码执行。

## 科研使用

1. 创建项目、科研会话。数据位于应用数据目录的 `workspaces/<project-id>/`；网页显示实际项目工作目录。把小型测试输入放到项目内，再通过数据登记入口登记相对路径。不要复制大型基因组数据来迎合前端；受控外部数据目录的服务器部署接入仍需按实际权限完成。
2. 配置模型后，用自然语言提出问题。Agent 可按需发现、读取 Skills、检查环境、读取数据、编写和修改代码，通过原生工具或 Job 执行；长计算通过原生 Parking/Signal 等待。所有结果必须来自实际执行。
3. 查看计算状态、日志、产物、代码、图表和文献证据。开发者视图展示真实事件及状态。文件检查通过不等于科学结论正确。
4. `.env` 的 `EVOPILOT_DATA_DIR` 下有业务 SQLite、Pi SQLite、项目 Workspace 和独立 Job 日志/回执；不要清理仍在运行的 Job 文件。服务重启会核对现存进程与回执，不根据聊天猜测成功，也不盲目重跑不确定任务。

## 验证

```powershell
npm run typecheck
npm run build
npm test
npm run benchmark
```

Benchmark 输出真实子进程的退出状态、耗时、环境和日志到 `benchmarks/results/`。Token 无实测时为 null。`benchmarks/fixtures/tiny.vcf` 是明确标识的原创合成数据；`benchmarks/analyze.py` 对其实际做 LD pruning、NumPy SVD PCA、按位点杂合度和 SVG 绘图，不宣称它是一般生产 VCF pipeline 或真实群体研究证据。

独立进程恢复测试会退出提交 API 子进程，再接管仍运行的真实计算，验证输出、幂等与 outbox。该测试不保证断电后恢复任意程序内存。GNU Parallel、PLINK、bcftools、R 以及 Linux systemd/cgroup 的实测必须在实际安装的服务器上进行，不能用本机 Python 结果替代。

## 代码边界

- `agent/`：Pi 原生 Harness、七类科研 Extensions、Skills/Memory、科研 Context 与 Child Conversation。
- `execution/`：独立科研 Worker、进程回执、查询/取消、核对与完成投递。
- `scientific/`：业务 SQLite、Workspace 受控路径、检查器、产物与 provenance、Europe PMC。
- `server/`、`web/`：鉴权 API、SSE、科研工作空间。
- `contracts/`：共享实体和服务接口；`skills/SOURCES.md`：来源、版本、许可证和取舍。

上游依赖固定在 `package-lock.json`。Pi 为 MIT；选择性适配的 ClawBio 指导保留原许可证，未整体导入其 Runtime、脚本或参考数据。未核实许可证的上游不会导入。
