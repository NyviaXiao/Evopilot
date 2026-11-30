# 最终验证记录

日期：2026-12-01，Asia/Shanghai。Node.js 24.18.0；Pi Durable/Pi AI/chord/pi-schema 均为实际安装的 1.7.0。没有调用 live LLM。

## 已执行且通过

- `npm run build`：TypeScript 严格检查和 Vite 生产构建通过，日志 `build-output.log`。
- `npm test`：40/40 通过，0 fail、0 skip；包含真实 Playwright 浏览器交互。日志 `test-output.log`。
- `npm run benchmark`：12/12 场景通过；实际退出码、耗时和环境见 `../../benchmarks/results/latest.json`，每个场景的完整日志在同目录。报告的 Token 字段为 null，不能据此宣称模型性能。
- Native Pi：真实 Harness/SQLite、Conversation、Child、Reset、Write/Edit/Bash/Python、Tool Parking/Signal；推理输入由明确的 faux provider 给出，未替代真实模型验收。
- 执行恢复：提交 API 子进程退出，独立计算继续；重启关联、幂等请求、日志回执、outbox、取消进程树及产物登记通过。
- 科研程序：合成 VCF 的真实 LD pruning、NumPy SVD PCA、杂合度统计和 SVG，非真实群体科研结论。
- 实际运行中的 API/Web：保留了明确标识的“合成数据验收 · 非真实科研结果”项目，真实 Python Job 产生 PCA SVG、坐标、summary 和说明；4 项产物由实际 API 完成事件登记，均有真实 SHA-256 和 provenance。网页仍明确显示模型未配置，不含伪造聊天结果。截图 `screenshots/live-workspace.png`。

Windows 进程树取消和浏览器验证需要当前用户的进程控制权限。默认受限测试身份下 taskkill 曾被操作系统拒绝；最终全量测试和 Benchmark 在获准的用户上下文中执行，未关闭应用安全策略，也未改变 `.env` 的宿主执行开关。

## 独立审核发现及修复

1. 恢复完成的原生答案未进入业务历史：增加启动前原生持久观察，按 nativeEntryId 持久去重；新测试不再重投 runAgent，而直接验证恢复后 emit。RED 为旧实现无 start，GREEN 为无需旧请求即可出现答案。
2. 首次并发 openSession 打开多个 Harness：初始化共享 Promise；RED 实测 SQLite EBUSY，GREEN 验证并发创建、关闭及目录删除。
3. 子目录输入/产物解析错误：以已验证 cwd 解析相对路径再检查项目边界；路径与产物登记测试 RED→GREEN。
4. 测试意外继承环境模型配置：模型只由 bootstrap 解析，model:null 明确禁用；用不存在的 ambient provider 安全复现 RED→GREEN，没有用真实调用来试错。
5. 程序退出成功但未产出声明文件：保留 artifact.validation_failed 真实错误事件，仍交付 Job 完成通知；不把 exit 0 当成产物验证成功，回归测试通过。
6. 科学审核修复内容版本身份、输入登记时哈希、VCF/JSON/论文响应读取上限；具体方法与限制见 scientific-review.md。

所有 Important 审核问题均已有对应修复及本次通过的测试；没有合并到其他分支或推送远端。原始审核复现保留在 final-review.md，没有改写为“从未有问题”。

## 不能标记通过的项目

有效模型凭证缺失；本次 Europe PMC 真调用 HTTP 500/连接超时；本机无 GNU Parallel/PLINK/bcftools/R，Docker Linux daemon 未运行。OS 级文件系统/网络/硬 CPU/内存隔离及受控外部共享数据目录接入未实现。完整验收矩阵与继续条件见 ACCEPTANCE.md；不能把这些核心环境/实现缺口称为仅性能优化。
