export function HelpPage() {
  return <main className="help-page">
    <header className="help-header">
      <span className="help-back">EvoPilot</span>
      <h1>使用帮助</h1>
    </header>
    <nav className="help-nav" aria-label="帮助目录">
      <a href="#access">访问与项目</a>
      <a href="#chat">会话与模型</a>
      <a href="#datasets">数据与任务</a>
      <a href="#artifacts">产物与文献</a>
      <a href="#context">研究记录</a>
      <a href="#research">能力与审批</a>
    </nav>
    <div className="help-content">
      <section id="access">
        <h2>访问与项目</h2>
        <p>输入服务端配置的访问令牌连接工作区。令牌只保存在当前页面内存中；刷新页面后需要重新连接。左侧用于创建项目和会话。</p>
      </section>
      <section id="chat">
        <h2>会话与模型</h2>
        <p>选择会话后，在底部输入研究问题并发送。按 Enter 发送，Shift+Enter 换行。模型未就绪时，需由服务端配置模型提供方、模型名称和凭证；此时不会发送研究请求。</p>
      </section>
      <section id="datasets">
        <h2>数据与任务</h2>
        <p>登记项目工作区内的相对路径，例如 <code>data/cohort.vcf</code>；也可使用服务端配置的共享只读路径。登记会检查文件并显示结构。分析任务完成后会出现在“计算任务”中；可查看日志，运行中的任务可取消。</p>
      </section>
      <section id="artifacts">
        <h2>产物与文献</h2>
        <p>选择产物可预览支持的图表和文本文件，或下载原文件。“来源与溯源”显示产物的记录信息。文献搜索结果来自外部文献服务，打开条目可查看来源页面。</p>
      </section>
      <section id="context">
        <h2>研究记录</h2>
        <p>没有原生会话记录时，编辑项目初始状态；会话建立后，编辑当前会话的研究状态。项目记忆用于长期保留研究决策。整理会压缩当前会话的消息历史；重置只清除该会话的消息上下文，不会删除项目状态、任务或产物。</p>
      </section>
      <section id="research">
        <h2>能力与审批</h2>
        <p>后台研究子任务会按所选角色执行并显示结果。需要确认的操作会列在“待确认操作”中；先展开操作详情，再批准或拒绝。长期记忆可按关键词检索，也可展开管理已保存条目。</p>
      </section>
      <section id="developer">
        <h2>开发者模式</h2>
        <p>开发者模式显示事件轨迹和工作区技能，供检查运行过程使用。普通研究无需开启。</p>
      </section>
    </div>
  </main>;
}

export function HelpLink({ section, label }: { section: string; label: string }) {
  return <a className="help-link" href={`/help#${section}`} target="_blank" rel="noopener noreferrer" aria-label={`帮助：${label}`}>?</a>;
}
