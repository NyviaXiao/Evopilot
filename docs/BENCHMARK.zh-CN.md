# 科研 Agent 验收

工程 fixture 与真实模型科研任务分别记录。`benchmarks/results/` 是历史结果，本轮默认写入 `work/final-benchmark/`；不将历史通过数累计为本轮通过数，也不将 faux provider 当真实模型。

## 安全入口与复现

```powershell
# 默认 dry-run：16项全部 NOT RUN，不访问API，不调用模型，无需凭证
npm run acceptance:live
npm run acceptance:live -- --help
npm run acceptance:live -- diversity --config benchmarks/config.example.json

# 显式授权真实调用，先配置本地API/模型/受控执行环境及凭证
npm run acceptance:live -- diversity --config benchmarks/config.example.json --run

# 只读取已存在任务的Trace与产物，不重发聊天、不自动重启服务
npm run acceptance:live -- --resume-report work/final-benchmark/<run>/report.json

# 单个工程fixture；不调用live模型
npm run benchmark -- --only real-synthetic-ld-pca-diversity-plot
```

Live runner 要求本机 API 与本机 project workspace。参数覆盖 `seed`（非零signed int32）、`ldR2`（0–1）、`permutations`/`bootstrapRepeats`（整数2–10000）、`timeoutMs`（1000–3600000，单任务所有聊天共享观察时限）。默认seed=20261204，LD r²=0.8，置换199次，bootstrap 200次，观察180秒。不安装任何科学软件。任务、输入、seed和参考算法固定时可重复比较；LLM输出本身不保证确定性。

审批由操作者在 Web UI 决定，runner 不批准任何操作。观察超时会终止HTTP读取，不等于取消持久Job或模型后台工作；用保留的session/requestIds检查状态后再决定取消或resume。不要把重新提交新session称为恢复。`recovery` 使用10秒受控Job；只有操作者实际在等待期间重启服务并检查原Job/receipt后才能评审恢复成功。runner没有自动重启生产服务。

## 16项任务与评分证据

所有VCF/CSV及protocol/claim都是原创合成测试输入，无真实人群数据。各任务用独立项目隔离，memory任务内部为三轮对话，context-reference内部为两轮。

| ID | 验收内容 | 自动证据 |
|---|---|---|
| inspection | 数据理解与倍性 | 6样本、8变异及代码/方法文本 |
| qc | QC与统计分母 | 完整GT缺失数=0、单态数=0；该fixture未覆盖缺失处理算法 |
| allele-frequency | 自主频率统计 | 按位点ALT频率数组 |
| diversity | Ho/He | Ho=18/48；平均2p(1-p)独立计算 |
| ld-pruning | 方法参数敏感性 | 参数阈值、greedy保留的原始位点索引 |
| pca | 自主编程、SVD、绘图 | 标准化矩阵总方差、6行有限坐标TSV、实际SVG结构 |
| group-contrast | 分组统计 | B减A的每样本ALT dosage总和均值差 |
| permutation | 随机化检验 | 明确xorshift32/Fisher–Yates与双侧加一校正p值 |
| bootstrap | 重采样不确定性 | 相同PRNG独立初始化，bootstrap均值的样本标准差 |
| regression | 自主最小二乘 | 合成直线slope=2、intercept=1 |
| context-reference | 上下文资源连续性 | protocol阈值0.15与真实read_resource工具span |
| memory-revision | 记忆修订/检索 | 最终0.2及update_memory/search_memory真实span |
| literature-subagent | 文献子任务 | subagent/search_papers span，至少2条DOI/HTTPS来源/原文位置结构 |
| blind-review | Fresh只读科学盲审 | subagent span及方法文本；科学批评人工评审 |
| recovery | 长任务/持久等待 | sum(i²,i=0..999)、submit_job/wait_job span；实际恢复人工核对 |
| integrated | 多步综合 | 统计/LD/PCA/图表及subagent span |

`benchmarks/tasks.ts` 的 TypeScript oracle 从原始VCF独立计算，不导入或执行 `analyze.py`，不执行模型生成的评分代码。数值容差 `abs(actual-reference) <= 1e-6*max(1,abs(reference))`，数组长度与顺序必须一致；非有限数字失败。Agent仅得到输入和算法约定，不能读取oracle或预计算答案。

自动检查解析JSON、核对数值、检查Python源码非空且含代码标记、Markdown正文长度、TSV列/行/有限数字、SVG图元、DOI结构；存在文件本身不算通过。但这些不证明代码产生了结果、PCA方向正确、引用真实或科学结论成立。Fresh/只读策略、具体资源引用/记忆修订语义、方法适切性、网络检索真实性与恢复receipt均要结合原生Trace/资源由人审核。文献真实性不因DOI正则通过而自动获得分数。`scientificScore=null`，无人工评审不生成科学总分。

## 报告与Trace归因

输出 `report.json`（schemaVersion=1）、`report.csv`、简明 `report.md`，live另保存每任务SSE与原始 `<task>.trace.json`。JSON包含scope、parameters、任务状态、session/project/requestIds、checks的实际值/参考值/容差、缺失产物、artifacts和人工rubric；CSV将usage序列化为JSON列，空字段表示null。状态区分NOT RUN、TIMEOUT、ERROR、INCOMPLETE、AUTOMATIC FAIL与AUTOMATIC PASS; REVIEW REQUIRED。

从 `GET /api/sessions/:id/unified-trace?format=json` 获取真实调用。先用本任务requestIds选runs，再按rootRunId纳入关联子任务；仅聚合这些run的model spans。不会把session全局summary或全部runs的usage计入本任务，不重复叠加tool span计费。输入/输出/cacheRead/cacheWrite/totalTokens/cost/costSource原样来自Trace；costSource明确provider、catalog估价或unknown；未知费用保持null。任一模型usage缺失则整项usage为null；无可归因run时调用数也为null。工具成功仅认原生completed，submission完成为done；工具failed/error/faulted/orphaned/aborted计为错误；无法可靠测量的恢复次数为null，不能用观察重连次数伪造恢复。usageScope=request_assigned_model_spans_only；hasUnattributedModelUsage记录会话是否存在无runId模型用量（包括原生compaction聚合），此部分不归入当前任务或其调用次数。简报显著提示未归属用量；已归属任务usage不能当完整账单。

`run.ts` 单列原有工程fixture及core-context/core-memory/core-memory-extension/core-subagent/core-api/core-codemode-recovery/core-unified-trace/context-builder。工程产物报告仍明确not live-model scientific E2E，未选用例记录NOT RUN。每个测试60秒上限、子进程120秒上限，失败退出非零。不要在没有新代码/失败证据时反复运行全库Benchmark。

## 人工rubric（不预填分数）

每项由独立评审者记录0–2分及引用到具体代码、资源或Trace span：方法和参数适切性；复现与分母/缺失/不确定性解释；证据支持及过度推断。0=关键错误/无支持，1=部分支持但有重要缺口，2=证据充分且限制说明合理。任何合成数据推断真实人口史、编造引用或将每位点He称为全基因组pi应记录明确问题。评审人、日期及证据必须另存，runner不会自行填分。

本轮真实模型科研：NOT RUN。未获得明确授权的可用免费账户/模型信息；不调用付费模型或安装服务器科研环境。Linux Docker、PLINK/bcftools/R、GNU Parallel及真实重启恢复的科学验收须在实际配置环境另行运行，不能用本机fixture代替。
