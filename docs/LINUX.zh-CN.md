# Linux 部署与逐步验收教学

本轮交付是部署准备。尚未连接你的真实 Linux，未在该服务器安装、启动或验证任何内容。Windows 上的源码检查、测试及 Git Bash 语法检查都不能作为 Linux 部署成功证据。**实际教学首轮只执行第 1 步，把脱敏诊断输出交给协作者，确认环境后再走下一步**，不要整篇复制执行。

成功标准分开记录：①非 root 用户、Node 24、构建通过；②只监听 `127.0.0.1`，令牌鉴权通过；③真实 Linux 的 Job/恢复/软件验证通过；④用户账户免费模型实际完成单项验收并经过人工科学审查。前两项通过不能替代后两项。每一阶段保留命令、退出码、时间与日志；失败保留原错误，先解决再继续。

## 1. 首轮只读诊断（现在唯一需要执行的步骤）

**位置：**你已登录真实服务器的普通账号终端；不要在本机 PowerShell 或 Git Bash 中冒充服务器执行。以下不安装软件、不改配置、不停止进程，也不打印环境变量或密钥。

```bash
pwd
uname -srmo
id
getconf _NPROCESSORS_ONLN
free -h
df -h "$HOME" /tmp
command -v git node npm conda mamba python python3 R parallel plink plink2 bcftools samtools curl ss
if command -v node >/dev/null; then node --version; fi
if command -v npm >/dev/null; then npm --version; fi
if command -v conda >/dev/null; then conda env list; fi
if command -v ss >/dev/null; then ss -ltn; fi
```

**作用：**确认系统/架构、当前 UID、CPU、可用内存、家目录与临时盘、软件位置、已有环境及端口占用。CPU 总数不等于你的调度配额；共享服务器还需确认账号配额、可用计算时段和数据位置。不要做压力测试。

**预期与成功标准：**确认是 Linux 且 UID 非 0；知道空间和内存余量；Node 如存在必须是 24.x。暂以至少约 2 GiB 可用内存、数 GiB 空闲磁盘作为小型构建的规划余量，不是性能保证或大型基因组分析容量承诺。大型数据按实际大小另核算。

**常见错误：**`command not found` 记录为缺失即可；`command -v` 因某工具缺失返回非零不代表其他诊断无效。Node 22/25 都不能直接当作 Node 24。没有 Conda/R/PLINK 不影响先判断网页服务能否部署。端口 3000 被占用时记录，不要结束占用者。

**提交诊断：**仅分享上述输出，隐藏用户名、主机名、绝对私有数据路径；不要发 `.env`、令牌、模型 Key、完整 `env` 输出或研究原始数据。到这里停下，等真实诊断结果确认后再继续。

## 2. 确认用户目录、源码与网络

**位置：**真实服务器的普通账号终端。下文统一假设已确认可在 `$HOME/apps/EvoPilot` 放源码，在 `$HOME/.local/share/evopilot` 放应用数据；若已有部署，先确认实际目录，不能覆盖。只使用自己账号的目录。可信执行最好由管理员提供专用账号；不要擅自创建系统用户或更改共享目录权限。

先只读检查网络（不传密钥，不调用模型）：

```bash
curl --head --connect-timeout 10 --max-time 20 https://registry.npmjs.org/
curl --head --connect-timeout 10 --max-time 20 https://nodejs.org/
```

**作用/预期：**检查 DNS、TLS、出站通路；HTTP 200/重定向说明有响应，403/405 说明服务有回应但不证明下载可用。失败时记录 DNS/TLS/代理信息，向管理员确认现有代理或内部镜像，不关闭证书校验、不修改系统网络。

确认仓库地址和要部署的提交后，**把占位值改为真实地址/提交再执行**：

```bash
mkdir -p "$HOME/apps"
cd "$HOME/apps"
git clone <已确认的仓库地址> EvoPilot
cd "$HOME/apps/EvoPilot"
git status --short
git rev-parse HEAD
```

已有源码则只进入目录执行末两条，核对提交与未提交改动，不自动 `pull`、重置或切换分支。私有仓库使用已有 Git 凭证方案，不能把访问令牌放在 URL 或聊天中。

**成功标准：**源码来自预期提交，目录属当前用户，未覆盖已有部署或数据。**常见错误：**Permission denied 先检查目标路径/凭证；仓库不可达先解决网络；不要加 `sudo` 重试。

## 3. 选择 Node 24 和科研环境

**位置：**真实服务器普通账号终端、源码目录。先复用已有 Node 24；确认 `command -v node` 与 `node --version`。不要 `npm install -g`，不改系统 Node，也不要为本应用升级别人的 Conda 环境。

如果已有可用 Conda/Mamba，可在确认渠道条款和网络可用后创建自己独立前缀（若目标已存在先检查，不覆盖）：

```bash
conda create --prefix "$HOME/.local/share/evopilot-env" -c conda-forge nodejs=24 python=3.12 numpy matplotlib
conda activate "$HOME/.local/share/evopilot-env"
node --version
npm --version
python -c 'import sys,numpy,matplotlib; print(sys.executable); print(numpy.__version__,matplotlib.__version__)'
```

**作用：**运行时和小型科学验证依赖仅放用户前缀；激活只影响当前终端，未运行 `conda init`。`conda activate` 不可用时先核对已有 Conda 安装，再按其实际路径加载 `etc/profile.d/conda.sh`，不要修改系统启动文件。环境求解失败保留错误，核实渠道与架构，不混用系统 pip 强行修补。

没有 Conda 也可只部署 Node：使用 [Node 官方下载](https://nodejs.org/en/download)中适配服务器架构与 libc 的 **24.x Linux 压缩包**，核对官方校验信息后解压到自己确认的空用户目录，例如 `$HOME/.local/opt/node24`；当前终端 `export PATH="$HOME/.local/opt/node24/bin:$PATH"`。具体包名/架构/校验值等第 1 步结果后确定。不要远程脚本管道到 shell，不安装全局系统包。没有 Conda 时科研环境安装另行制定，不能声称 Python/R 已配好。

优先复用已有科研环境的可执行文件，必要时在自己的环境安装最小依赖。R、GNU Parallel、PLINK/PLINK2、bcftools、samtools 均按任务需要选择，不能一键升级整个共享软件栈。已有调度器/Environment Modules 按管理员规范使用。

```bash
command -v python python3 R parallel plink plink2 bcftools samtools
python -c 'import sys; print(sys.executable)'
# 以下仅运行已确认存在的工具
R --version
parallel --version
plink2 --version
bcftools --version
samtools --version
```

**成功标准：**Node 24.x、npm 可用，所选 Python 的 NumPy/matplotlib 能导入；记录每个科研工具的真实版本和路径。**常见错误：**在某个终端激活环境不代表另一个 SSH 终端也激活；重启服务前需重新选择同一环境。不要用 Windows 的安装结果填 Linux 软件清单。

## 4. 安装项目依赖、构建与只读检查

**位置：**`$HOME/apps/EvoPilot`，Node 24 已在 PATH。仅这里运行项目本地安装：

```bash
cd "$HOME/apps/EvoPilot"
bash scripts/linux-check.sh
npm ci
npm run typecheck
npm run build
test -f dist/index.html
```

**作用：**脚本只读报告环境，拒绝非 Linux、root、错误 Node；`npm ci` 按锁文件安装项目依赖并执行依赖声明的安装过程；构建生成 `dist`。不修改全局 npm。

**预期/成功标准：**所有命令退出 0，出现 `dist/index.html`。**常见错误：**`npm ci` 锁文件冲突不改成无锁安装；网络失败保留日志并核对代理；构建内存不足先确认配额；`Permission denied` 检查源码属主，不递归修改共享目录。脚本不自动安装缺失软件。

## 5. 创建私有配置和数据目录

**位置：**源码目录，继续用当前普通用户。仅首次且没有 `.env` 时复制，已有文件先核对而不覆盖：

```bash
umask 077
test ! -e .env && cp .env.example .env
mkdir -p "$HOME/.local/share/evopilot"
chmod 700 "$HOME/.local/share/evopilot"
chmod 600 .env
node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))'
```

用服务器本地编辑器编辑 `.env`，把刚生成的随机串填为 `EVOPILOT_API_TOKEN`；`EVOPILOT_DATA_DIR` 填**实际绝对路径**，例如 `/home/你的账号/.local/share/evopilot`，不要把 `$HOME` 原样放到 env 中指望 shell 展开。`PORT=3000`，占用则选已确认空闲的其他非特权端口，并同步后续访问地址。

首次只验证网页时保留 `EVOPILOT_ALLOW_HOST_EXECUTION=false`、空模型 ID 和空 Key。需要科研执行时才配置 `EVOPILOT_CONFIG=./work/linux/evopilot.local.yaml`，文件放入已被 Git 忽略的 `work/` 目录：

```bash
mkdir -p work/linux
test ! -e work/linux/evopilot.local.yaml && cp environments/evopilot.example.yaml work/linux/evopilot.local.yaml
chmod 600 work/linux/evopilot.local.yaml
stat -c '%a %U %n' .env work/linux/evopilot.local.yaml "$HOME/.local/share/evopilot"
git check-ignore .env work/linux/evopilot.local.yaml
```

**作用/成功标准：**当前用户拥有 `.env` 且权限 600，数据目录 700，配置不入 Git。数据目录容纳业务/Pi SQLite、工作区、Job 日志与回执；需足够持久空间，不放 `/tmp`，不删除运行中的 Job 文件，不使用临时盘当持久化保障。

`execution.mode: disabled` 最安全地先验证服务；`trusted-dedicated` 仅在专用可信账号下启用，可使用该账号已有环境，与 Bash 同等权限，不是 OS 沙箱。CPU 是协作配额，不能承诺硬限制，显式内存限制会拒绝。只读共享根必须是真实只读授权，不要为通过检查把原始数据改权限；Docker 才提供项目实现的 cgroup/只读挂载/禁网，但需要管理员已提供 Linux daemon、可用权限及已安装镜像，本教学不安装 Docker、不自动拉镜像。REPL 仅支持 trusted-dedicated，可在 `.env` 用 `EVOPILOT_PYTHON=/实际环境/bin/python` 固定解释器。

**常见错误：**不要 `source .env`（它是数据文件）；不要把模型 Key 填网页、YAML、命令行参数或 Git。服务继承当前账号与环境中的权限，不会代你激活另一个 Conda 环境。

## 6. 启动、日志和鉴权检查

**位置：**源码目录、正确 Node/科研环境的终端。脚本不会安装软件、不会停止已有服务，不更改防火墙。

```bash
bash scripts/linux-start.sh
cat work/linux/api.pid
tail -n 60 work/linux/api.log
ss -ltn
```

**作用：**通过 Node 24 直接运行源码入口；构建后的页面由同一服务提供，不需要另开 Vite。`nohup` 脱离 SSH 输入，追加日志，PID 记录在 `work/linux/api.pid`。脚本成功只表示已发起进程，不代表监听、数据库或模型健康。服务端源码固定监听 `127.0.0.1`。

用 Node 加载私有 env 并在 HTTP 请求中带令牌，避免把密钥放在命令行/历史里：

```bash
node --env-file=.env --input-type=module -e '
const r=await fetch(`http://127.0.0.1:${process.env.PORT||3000}/api/status`,{headers:{authorization:`Bearer ${process.env.EVOPILOT_API_TOKEN}`},signal:AbortSignal.timeout(5000)});
if(!r.ok)throw Error(`HTTP ${r.status}`); console.log(await r.json());'
curl --max-time 5 -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/api/status
```

**成功标准：**日志无启动异常，预期端口仅为 `127.0.0.1:3000`，带令牌状态请求 200、无令牌 401。`agent.ready=false` 在尚无模型时符合预期，不能写成模型已就绪。网页应能使用项目管理。

**常见错误：**EADDRINUSE 选端口或核对已有部署，不能 kill 占用者；PID 文件存在时脚本拒绝重启，走第 8 步核对身份；日志出现 Node/配置错误先修原因；不要删数据库解决启动错误。若 shell 设置了同名环境变量，它们可能优先于 env 文件，核对配置来源但不要公开打印密钥。

## 7. 从本机安全访问

**位置：**你自己的电脑终端。服务器 API 仍只绑定回环，使用已有 SSH 账号和主机地址，将示例替换成实际值：

```bash
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:13000:127.0.0.1:3000 你的账号@服务器
```

**作用/预期：**保持此终端打开，在本机浏览器访问 `http://127.0.0.1:13000`，输入应用访问令牌。SSH 转发不会把 3000 开到公网；本机转发也只监听回环。

**成功标准：**网页从 SSH 隧道加载，数据和状态可查询。**常见错误：**本机 13000 被占用就换本机端口；隧道失败检查 SSH 账号和服务是否在运行；服务器改了端口时同步修改转发远端端口。关闭隧道终端只停止该连接，不停止科研服务或 Worker。

## 8. 停止与重启：只处理本部署 API

**位置：**服务器源码目录。先停止提交新聊天，记录活动 Job ID 和正在观察的 live runner 报告路径。服务关闭会断开 HTTP/SSE 连接，无需先关闭浏览器；观察者断开后使用原报告继续查询。不要按名称终止所有 Node/Python，也不要向进程组发信号。独立科研 Worker 可能继续计算；停止 API 不等于取消 Job。

以下核对 PID、所属用户、cwd 和完整参数，确认只有当前目录的 `server/main.ts` 才发 TERM。直接运行的 Node PID 才匹配，科研 Worker 不匹配：

```bash
cd "$HOME/apps/EvoPilot"
(
  set -euo pipefail
  pid=$(cat work/linux/api.pid)
  [[ "$pid" =~ ^[1-9][0-9]*$ ]]
  test "$(stat -c %u "/proc/$pid")" = "$(id -u)"
  test "$(readlink -f "/proc/$pid/cwd")" = "$(pwd -P)"
  mapfile -d '' -t argv <"/proc/$pid/cmdline"
  test "${#argv[@]}" -eq 4
  test "${argv[0]}" = node
  test "${argv[1]}" = --env-file=.env
  test "${argv[2]}" = --experimental-transform-types
  test "${argv[3]}" = server/main.ts
  ps -p "$pid" -o pid,ppid,user,lstart,args
  kill -TERM "$pid"
  for attempt in {1..30}; do
    if ! test -d "/proc/$pid"; then
      rm -- work/linux/api.pid
      printf 'API exited; PID record removed.\n'
      exit 0
    fi
    sleep 1
  done
  printf 'API has not exited; retain PID record and inspect logs.\n' >&2
  exit 1
)
```

**成功标准：**核对全部通过，目标 API 正常退出、PID 文件只在退出后删除；科研 Worker 未被停止。Fastify 配置 `forceCloseConnections: true`，关闭时会断开 HTTP/SSE 连接；仍以实际进程退出为准。若 30 秒未退出，保留 PID 和日志反馈排查，不强杀、不反复启动。不能声称“收到 TERM 一定已完成关闭”。

**常见错误：**`/proc` 不存在、权限不符、参数不符时不要发送信号；PID 已重用时尤其不能杀。若启动失败只剩旧 PID 文件，先检查日志并确认该 PID 不存在或确属另一进程、无旧 API 监听，才人工删除**这一份** `work/linux/api.pid`。不要删除 `workspace`、数据目录或 Job 回执。PID/cwd/参数检查降低误停风险，不是对管理员并发操作的原子保证。

重启前重新激活同一环境，回到相同源码目录，使用相同数据目录和配置，运行第 6 步。核对 SQLite、项目、会话、Job 和回执仍在；不要为了“恢复”重新创建项目或重复提交命令。日志追加保存，部署升级/日志轮转应等无活动写入时另行安排，不能边运行边覆盖。

## 9. Linux 原生工程验证（不调用模型）

**位置：**服务器源码目录，数据备份策略和环境确认后执行。测试创建临时数据与自己的计算进程，不接管现有科研任务；仍需预留资源。

```bash
node --experimental-transform-types --test tests/linux-deployment.test.ts
node --experimental-transform-types --test tests/recovery.test.ts tests/deep-execution-recovery.test.ts tests/execution-service.test.ts tests/execution-paths.test.ts
node --experimental-transform-types --test tests/core-codemode-recovery.test.ts tests/unified-trace.test.ts tests/python-repl.test.ts
npm run benchmark -- work/linux-fixtures --only api-process-exit-and-independent-worker-recovery,job-idempotency-and-cancellation
```

**作用/预期：**分别检查部署约束、独立 Worker/回执/outbox、同幂等键不重复、Pi Parking/Signal 和原生 Code Mode 重放、Trace、REPL 生命周期。fixture provider 是明确的工程测试，不是真实模型科研。结果以真实测试退出码和报告为准，不复制本机通过数字。

**成功标准：**相应测试通过且 benchmark 日志存在；独立 Worker 在提交 API 退出后仍完成、回执与产物重新登记、完成投递不重复。不能推论断电后任意程序继续、任意外部命令 exactly-once 或 REPL 内存恢复。Python REPL 的源码单元格保留，但内存不跨服务重启，正式成果需转成独立可重跑脚本。

**常见错误：**Python 缺模块时确认测试使用的 PATH/解释器；权限、计时、工具缺失需真实报告，不能跳过后称全通过。Job 状态 unknown 时核对进程身份与回执，不凭聊天内容标记成功。

## 10. GNU Parallel 的实际 joblog/resume

**位置：**服务器源码目录；只有实际安装 GNU Parallel 后执行。此例只启动 3 个短小合成计算，不运行真实研究。第一次使用须阅读并遵守软件许可/引用提示。本例不代表 EvoPilot 自动替任何软件实现检查点。

```bash
mkdir -p work/linux/parallel-demo
cd work/linux/parallel-demo
test ! -e joblog.tsv
parallel --jobs 1 --joblog joblog.tsv 'printf "%s\n" {} > result-{}.txt' ::: 1 2 3
cat joblog.tsv
parallel --jobs 1 --joblog joblog.tsv --resume 'printf "%s\n" {} > result-{}.txt' ::: 1 2 3
wc -l joblog.tsv
cat result-1.txt result-2.txt result-3.txt
cd ../../..
```

**作用/成功标准：**joblog 有表头和 3 条成功记录，第二次命令保持同一参数/顺序/输入/目录并跳过已记录任务，不追加重复成功记录。实际中断恢复要另做可控实验并保留原 joblog；失败任务重试使用 GNU Parallel 对应 `--resume-failed` 语义，不能混淆。`--resume` 不恢复程序内存，也不检查科学结果正确性；进程已退出但未写完输出等不确定边界需人工核对，不能盲目重跑有副作用的任务。

**常见错误：**GNU Parallel 未装就记 NOT RUN；集群已有同名 `parallel` 需用 `--version` 确认是 GNU；不要删除真实任务 joblog 来“清理”。示例目录已有文件就换一个新的自有测试目录，不能覆盖。

## 11. 模型免费资格、真实验收与 Artifact/Trace

**位置：**先在用户自己的模型控制台确认账户资格，再在服务器本地编辑配置。参考 [模型说明](MODELS.zh-CN.md)与 YAML 示例中完整国内 Flash 条目。模型名称含 Flash 或配置中的成本字段为 0 不能证明账户免费；需核对免费文本模型、实际 endpoint、限额/并发及是否有付费搜索/Embedding。没有明确免费资格或付费授权时，**不执行带 `--run` 的命令，不发送测试提示**。本轮没有调用任何真实模型。

网络仅检查确认过的服务域名 TLS/HTTP 可达；不要用 Key 做 `curl` 探测，也不把 Key 发给协作者。配置好 `ZHIPU_API_KEY` 等服务端密钥后按第 8/6 步重启。不要开启 Embedding、联网付费插件或付费 fallback。

先看帮助与无调用预演：

```bash
npm run acceptance:live -- --help
npm run acceptance:live -- inspection --out work/live-plan
```

**预期：**生成 `NOT RUN` 计划，没有 API/模型请求。**仅账户免费权限已确认且用户明确同意真实调用后**，从单项开始：

```bash
npm run acceptance:live -- inspection --out work/live-inspection --run
```

命令由 package 中的 Node env 加载器读取 `.env`。审批必须在网页核对具体操作后处理，runner 不自动批准。`AUTOMATIC PASS; REVIEW REQUIRED` 只说明结构/数值检查通过，引用真实性、方法选择、统计解释仍需人工盲审。

真实恢复验收另选 `recovery`：在独立 Job 运行/停车期间记录原 Job/session/request ID，按第 8 步只停止 API，再启动同一数据目录，等完成后读取原报告：

```bash
npm run acceptance:live -- --resume-report work/live-recovery/report.json --out work/live-recovery-observed
```

这里 `work/live-recovery/report.json` 必须来自先前经授权实际运行的 `recovery --out work/live-recovery --run`，不是凭空创建。10 秒任务可能来不及操作；若重启前任务已完成就不能声称测到运行中恢复。`--resume-report` 只重新观察旧会话/产物，不重新提交聊天。停止观察者、超时、断开 SSH 均不等于取消独立 Job，需在 API/网页核对真实状态。成功证据包括同一 Job ID、receipt、产物及 Signal/Trace 关联，没有重复副作用；一次普通完成不能称恢复成功。

查看产物与 Trace 时先把以下 ID 替换为实际项目/会话 ID；这里 GET 不触发新的推理。只保存到私有用户目录，导出内容可能包含研究信息：

```bash
mkdir -p work/linux/evidence
node --env-file=.env --input-type=module -e '
import {writeFile} from "node:fs/promises";
const projectId="替换为真实项目ID", sessionId="替换为真实会话ID";
for(const [path,name] of [[`/projects/${projectId}/artifacts`,"artifacts.json"],[`/sessions/${sessionId}/unified-trace?format=json`,"trace.json"],[`/sessions/${sessionId}/unified-trace?format=csv`,"trace.csv"]]) {
const r=await fetch(`http://127.0.0.1:${process.env.PORT||3000}/api${path}`,{headers:{authorization:`Bearer ${process.env.EVOPILOT_API_TOKEN}`},signal:AbortSignal.timeout(15000)});
if(!r.ok)throw Error(`HTTP ${r.status}: ${path}`); await writeFile(`work/linux/evidence/${name}`,await r.text(),{mode:0o600}); }'
```

**成功标准：**Trace JSON/CSV 可读，run/模型请求/工具/审批/Job/Artifact 的关联来自真实记录，usage 未测就保持 null；产物对应实际文件和参数，登记/检查通过不能替代科学审查。409 表示会话尚未启动原生科研运行；401 先查令牌，404 先查 ID，不能伪造空 trace 补齐。公开分享前检查导出内容、日志、路径和数据隐私。

## 12. 交付记录

逐项填写真实结果：Linux/架构/账号权限、Node 与软件版本、提交 ID、构建退出码、监听地址、鉴权、测试日志、Job/Signal/幂等证据、Parallel joblog、REPL 边界、Artifact/Trace 路径、模型账户资格及单项报告。尚未执行的一律写 **NOT RUN**，失败记录原因。真实服务器诊断尚未提供时，整份部署状态仍为“准备完成，服务器未配置/未验证”。
