# EvoPilot 3.0 验收边界

本项目从方案文档和空目录开始实现。交付目标是实际源码和可运行本地工作空间；不能把本地可信原型称为全部科研服务器验收完成。

| 方案模块 | 当前实现与验证边界 |
|---|---|
| Pi Durable | 官方 1.7.0 原生 Harness/SQLite/Conversation/ToolTask/Signal；测试模型驱动的真实框架验证，不是 live LLM 验证 |
| Web/API/SSE | React 工作空间、Fastify Bearer API、聊天和项目事件 SSE、项目/历史/数据/任务/图表/文献/开发者界面；浏览器测试使用明确测试依赖 |
| Project/Session/Research Context | 业务 SQLite 持久化项目/会话与项目科研状态，Pi 保存原生会话；非独立多项目科研任务调度平台 |
| Skills | 元信息发现、按需正文/参考资源；3 个精简 Skills，ClawBio 适配及 MIT 许可证保留；两处上游网络阻塞，没有虚报全领域素材收集完成 |
| 自主代码执行机制 | 原生 Write/Edit/Bash 实际写改 Python 并执行，真实产物哈希登记；调用由确定性测试模型给出，真实 LLM 自主规划和写代码尚待模型凭证 |
| Dataset/Inspector | VCF/gzip 头、PLINK 配套及维度、BCF 调用 bcftools、受控路径、内容版本指纹；不会把全部基因型读入模型；缺 bcftools 时明确报错 |
| Environment | 查询真实 Node/Python/R/bcftools/PLINK/Parallel；本机没有后四项，未假装安装 |
| Execution/Durable Job | 独立 Node worker、SQLite registry、稳定幂等、日志尾部、回执、查询/取消、启动核对、持久 outbox；实际 API 提交进程退出后计算继续并接管产物 |
| Parallel | 已有 CPU 申请整数/容量及并发预算、原生库线程环境变量；不是硬 CPU 限制；GNU Parallel 软件及 joblog/resume 的真实批次验收未完成 |
| Artifact/Provenance | SHA-256、Job、参数、脚本身份、软件环境和登记时输入哈希；已区分程序成功、文件检查和科学结论。不是 Job 开始时完整不可变快照，自动缓存复用关闭 |
| Memory | Markdown 保存/搜索，跨会话项目召回；无向量库或自动知识进化 |
| Subagent/Context | 原生 Child Conversation、Literature/Analysis/Reviewer profile、原生 Reset/Compaction 接口与按需研究状态；测试模型驱动 Child 和 Reset；真实模型科研审核未验证 |
| Literature/Evidence | Europe PMC 搜索、摘要/开放全文读取、证据与引用登记；本次真实网络请求 HTTP 500/超时，网络边界测试通过不代表在线检索验收通过 |
| Policy/Approval | 回环绑定、Bearer、受控服务路径/软链接检查、敏感宿主执行默认关闭、超额 CPU/内存请求拒绝；没有实现 OS 文件系统/网络/硬 CPU/内存隔离，不能对公网/不可信用户开放宿主执行 |
| Observability/Benchmark | 真事件、工具轨迹、Job日志/回执、上下文与产物引用；Benchmark 保存实际退出码/耗时/环境，Token 无 live 测量时 null，未伪造科学准确率 |

## 环境阻塞与后续验收

1. 在 `.env` 本地配置有效 provider/model/API Key 后，才可验收真实模型 → Skill → 自主代码 → Job → 产物 → Web，以及真实模型 Literature Subagent。不要把密钥粘贴进聊天。
2. 需要实际单 CPU 服务器或受控 Linux 环境，部署已有科研软件并验证 GNU Parallel、多核批次恢复及操作系统级权限/硬资源边界。当前 Windows 主机 WSL 仅有 docker-desktop，Docker Linux daemon 未运行；没有自行安装系统或提升全局环境权限。
3. Europe PMC 的远程可用性恢复后，复查真实检索、开放全文和 Evidence；当前代码保留真实失败，不使用离线编造引用替代。
4. 输入内容指纹的内存有界，但全文件哈希 I/O 时间仍与数据大小成正比；大型数据接入需要结合服务器已授权只读数据目录。当前服务登记限项目 Workspace，外部共享数据目录的安全挂载尚未实现。
5. 深度科学验证、完整 Benchmark/消融、生产级多用户与分布式系统均不属于本次已完成内容。

独立科学审核见 scientific-review.md；独立最终审核和复现见 final-review.md；修复结果及最终运行证据见 TEST_RESULTS.md。上述限制不能以测试通过数量掩盖。
