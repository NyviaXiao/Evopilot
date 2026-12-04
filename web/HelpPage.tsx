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
      <a href="#developer">开发者模式</a>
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
        <p>“上下文估算”按模型窗口、会话消息、工具说明、研究资料和输出预留估算 tokens；它不是模型提供方报告的实际用量。最近请求记录来自持久化事件，可能与当前估算不同。</p>
        <p>Fresh 只带入任务与必要约束；Selective 带入相关研究信息；Fork 从当前会话分支。可附加项目中的资源引用，子任务仍按自身角色能力和资源权限读取。</p>
        <p>按需读取资源会逐页显示内容，并按服务返回的下一偏移继续读取。记忆编辑会读取整条记录；保存修改会保留旧版本历史。</p>
      </section>
      <section id="research">
        <h2>能力与审批</h2>
        <p>委派前选择研究角色、执行方式和上下文范围。后台子任务可查询状态、等待、取消或收取结果。取消只取消子 Agent；已经提交的独立科研计算任务仍需在“计算任务”中单独管理。</p>
        <p>需要确认的操作会列在“待确认操作”中；先展开操作详情，再批准或拒绝。记忆检索结果可直接编辑或删除。删除会移除当前记忆记录。</p>
        <p>每个角色只开放其配置的能力；Reviewer 为只读角色。资源引用由服务端按项目和角色权限检查，引用本身不会授予文件访问权。</p>
      </section>
      <section id="developer">
        <h2>开发者模式</h2>
        <p>开发者模式提供调用树、时间轴、用量汇总及 JSON/CSV 导出；“原始事件与技能”可展开查看。普通研究无需开启。</p>
        <p>调用树来自原生任务关系，后台子任务、审批、计算和产物通过关联边连接。Token 来自原生模型记录；工具用量不重复加入模型汇总。原生压缩只保留按模型累计的用量，因此单列为未归属用量，计入会话总量，不猜测所属请求或调用次数。费用未报告不等于免费，提供方报告也不等同于最终账单。</p>
        <p>导出只包含身份、状态、用量、计时与资源关联，不包含完整模型输入、工具正文或密钥。失败和恢复保留原生记录，同一已提交结果不会因刷新再次统计。</p>
      </section>
    </div>
  </main>;
}

export function HelpLink({ section, label }: { section: string; label: string }) {
  return <a className="help-link" href={`/help#${section}`} target="_blank" rel="noopener noreferrer" aria-label={`帮助：${label}`}>?</a>;
}
