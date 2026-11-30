import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { Artifact, Dataset, Evidence, Job, Project, Session } from '../contracts/index.js';
import { apiBlob, apiRequest, apiText, streamChat, streamProjectEvents } from './api.ts';

type Status = { ready: boolean; provider?: string; model?: string; message?: string };
type ChatMessage = { role: 'user' | 'assistant'; content: string; createdAt?: string };
type Skill = { name: string; description: string; path: string };
type TraceEvent = { id: number; type: string; data: unknown; createdAt: string; sessionId?: string };
type Tab = 'jobs' | 'artifacts' | 'datasets' | 'evidence' | 'context' | 'traces';

const tabs: Array<{ id: Tab; label: string; icon: string }> = [
  { id: 'jobs', label: '计算任务', icon: '↻' },
  { id: 'artifacts', label: '产物', icon: '▧' },
  { id: 'datasets', label: '数据集', icon: '▤' },
  { id: 'evidence', label: '文献证据', icon: '⌕' },
  { id: 'context', label: '研究上下文', icon: '◉' }
];

export function App() {
  const [tokenInput, setTokenInput] = useState('');
  const [token, setToken] = useState('');
  const [status, setStatus] = useState<Status | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState('');
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionId, setSessionId] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [memory, setMemory] = useState('');
  const [memoryDraft, setMemoryDraft] = useState('');
  const [researchState, setResearchState] = useState<Record<string, unknown>>({});
  const [contextDraft, setContextDraft] = useState('{}');
  const [selectedArtifact, setSelectedArtifact] = useState<Artifact | null>(null);
  const [artifactPreview, setArtifactPreview] = useState<{ url: string; type: string; text?: string } | null>(null);
  const [datasetPreview, setDatasetPreview] = useState<unknown>(null);
  const [selectedSkill, setSelectedSkill] = useState<{ name: string; content: string } | null>(null);
  const [selectedTab, setSelectedTab] = useState<Tab>('jobs');
  const [developerMode, setDeveloperMode] = useState(false);
  const [traces, setTraces] = useState<TraceEvent[]>([]);
  const [draft, setDraft] = useState('');
  const [projectDraft, setProjectDraft] = useState('');
  const [paperQuery, setPaperQuery] = useState('');
  const [paperResults, setPaperResults] = useState<unknown[]>([]);
  const [datasetPath, setDatasetPath] = useState('');
  const [activeJobLogs, setActiveJobLogs] = useState<{ id: string; logs: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [streamLabel, setStreamLabel] = useState('');
  const eventCursor = useRef<Record<string, number>>({});

  const project = useMemo(() => projects.find(item => item.id === projectId) ?? null, [projects, projectId]);
  const session = useMemo(() => sessions.find(item => item.id === sessionId) ?? null, [sessions, sessionId]);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    Promise.all([
      apiRequest<{ agent: Status }>(token, '/status'),
      apiRequest<Project[]>(token, '/projects')
    ]).then(([serviceStatus, projectList]) => {
      setStatus(serviceStatus.agent);
      setProjects(projectList);
      setProjectId(current => projectList.some(item => item.id === current) ? current : projectList[0]?.id ?? '');
      setError('');
    }).catch(reason => setError(reason instanceof Error ? reason.message : '连接失败。'))
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    if (!token || !projectId) {
      setSessions([]);
      setSessionId('');
      return;
    }
    setLoading(true);
    Promise.all([
      apiRequest<Session[]>(token, `/projects/${encodeURIComponent(projectId)}/sessions`),
      apiRequest<Job[]>(token, `/projects/${encodeURIComponent(projectId)}/jobs`),
      apiRequest<Artifact[]>(token, `/projects/${encodeURIComponent(projectId)}/artifacts`),
      apiRequest<Dataset[]>(token, `/projects/${encodeURIComponent(projectId)}/datasets`),
      apiRequest<Evidence[]>(token, `/projects/${encodeURIComponent(projectId)}/evidence`),
      apiRequest<Skill[]>(token, `/projects/${encodeURIComponent(projectId)}/skills`),
      apiRequest<{ content: string }>(token, `/projects/${encodeURIComponent(projectId)}/memory`),
      apiRequest<{ state: Record<string, unknown> }>(token, `/projects/${encodeURIComponent(projectId)}/context`)
    ]).then(([sessionList, jobList, artifactList, datasetList, evidenceList, skillList, memoryData, contextData]) => {
      setSessions(sessionList);
      setSessionId(current => sessionList.some(item => item.id === current) ? current : sessionList[0]?.id ?? '');
      setJobs(jobList);
      setArtifacts(artifactList);
      setDatasets(datasetList);
      setEvidence(evidenceList);
      setSkills(skillList);
      setMemory(memoryData.content);
      setMemoryDraft('');
      setResearchState(contextData.state);
      setContextDraft(JSON.stringify(contextData.state, null, 2));
      setError('');
    }).catch(reason => setError(reason instanceof Error ? reason.message : '无法加载项目资料。'))
      .finally(() => setLoading(false));
  }, [token, projectId]);

  useEffect(() => {
    if (!token || !sessionId) {
      setMessages([]);
      setTraces([]);
      return;
    }
    Promise.all([
      apiRequest<{ messages: ChatMessage[] }>(token, `/sessions/${encodeURIComponent(sessionId)}`),
      apiRequest<TraceEvent[]>(token, `/sessions/${encodeURIComponent(sessionId)}/traces`)
    ]).then(([history, eventList]) => {
      setMessages(history.messages);
      setTraces(eventList);
    }).catch(reason => setError(reason instanceof Error ? reason.message : '无法加载会话记录。'));
  }, [token, sessionId]);

  useEffect(() => {
    if (!token || !projectId) return;
    const controller = new AbortController();
    void streamProjectEvents(token, projectId, controller.signal, eventData => {
      const event = eventData as unknown as TraceEvent;
      eventCursor.current[projectId] = Math.max(eventCursor.current[projectId] ?? 0, event.id);
      if (!event.sessionId || event.sessionId === sessionId) {
        setTraces(current => current.some(item => item.id === event.id) ? current : [event, ...current].slice(0, 300));
      }
      if (event.type.startsWith('job.') || event.type === 'artifact.created') {
        void Promise.all([
          apiRequest<Job[]>(token, `/projects/${encodeURIComponent(projectId)}/jobs`),
          apiRequest<Artifact[]>(token, `/projects/${encodeURIComponent(projectId)}/artifacts`)
        ]).then(([jobList, artifactList]) => { setJobs(jobList); setArtifacts(artifactList); })
          .catch(reason => setError(reason instanceof Error ? reason.message : '无法刷新项目任务。'));
      }
    }, eventCursor.current[projectId] ?? 0).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '项目事件流连接失败。');
    });
    return () => controller.abort();
  }, [token, projectId, sessionId]);

  useEffect(() => {
    let objectUrl = '';
    if (!token || !selectedArtifact) {
      setArtifactPreview(null);
      return;
    }
    const artifactUrl = `/artifacts/${encodeURIComponent(selectedArtifact.id)}/content`;
    const isImage = /\.(svg|png|jpe?g)$/i.test(selectedArtifact.name);
    const request = isImage
      ? apiBlob(token, artifactUrl).then(blob => {
          objectUrl = URL.createObjectURL(blob);
          setArtifactPreview({ url: objectUrl, type: blob.type });
        })
      : apiText(token, artifactUrl).then(text => setArtifactPreview({ url: '', type: 'text/plain', text }));
    request.catch(reason => {
      setArtifactPreview(null);
      setError(reason instanceof Error ? reason.message : '无法预览产物。');
    });
    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [token, selectedArtifact]);

  async function connect(event: FormEvent) {
    event.preventDefault();
    const candidate = tokenInput.trim();
    if (!candidate) return;
    setLoading(true);
    try {
      const result = await apiRequest<{ agent: Status }>(candidate, '/status');
      setStatus(result.agent);
      setToken(candidate);
      setTokenInput('');
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '连接失败。');
    } finally {
      setLoading(false);
    }
  }

  async function createProject(event: FormEvent) {
    event.preventDefault();
    if (!projectDraft.trim()) return;
    setBusy(true);
    try {
      const created = await apiRequest<Project>(token, '/projects', { method: 'POST', body: JSON.stringify({ name: projectDraft.trim() }) });
      setProjects(current => [...current, created]);
      setProjectDraft('');
      setProjectId(created.id);
      setSessionId('');
      setError('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : '项目创建失败。'); }
    finally { setBusy(false); }
  }

  async function createSession() {
    if (!project) return;
    setBusy(true);
    try {
      const created = await apiRequest<Session>(token, `/projects/${encodeURIComponent(project.id)}/sessions`, {
        method: 'POST', body: JSON.stringify({ title: `新研究 ${sessions.length + 1}` })
      });
      setSessions(current => [created, ...current]);
      setSessionId(created.id);
      setMessages([]);
      setError('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : '会话创建失败。'); }
    finally { setBusy(false); }
  }

  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    const message = draft.trim();
    if (!message || !session || !status?.ready || busy) return;
    setDraft('');
    setBusy(true);
    setStreamLabel('正在连接科研 Agent…');
    setError('');
    setMessages(current => [...current, { role: 'user', content: message, createdAt: new Date().toISOString() }]);
    try {
      await streamChat(token, session.id, message, eventData => {
        const eventType = String(eventData.type ?? eventData.event ?? 'event');
        const data = eventData.data as { role?: string; content?: string } | undefined;
        setStreamLabel(eventType === 'chat.message' ? '研究回复已到达' : `实时事件 · ${eventType}`);
        if (eventType === 'chat.message' && data?.role === 'assistant' && data.content) {
          setMessages(current => [...current, { role: 'assistant', content: data.content!, createdAt: String(eventData.createdAt ?? new Date().toISOString()) }]);
        }
      });
      const latest = await apiRequest<{ messages: ChatMessage[] }>(token, `/sessions/${encodeURIComponent(session.id)}`);
      setMessages(latest.messages);
      setStreamLabel('本轮研究已完成');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Agent 请求失败。');
      setStreamLabel('本轮研究未完成');
    } finally { setBusy(false); }
  }

  async function cancelJob(jobId: string) {
    try {
      const updated = await apiRequest<Job>(token, `/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
      setJobs(current => current.map(job => job.id === updated.id ? updated : job));
    } catch (reason) { setError(reason instanceof Error ? reason.message : '取消计算失败。'); }
  }

  async function loadJobLogs(job: Job) {
    try { setActiveJobLogs({ id: job.id, logs: await apiText(token, `/jobs/${encodeURIComponent(job.id)}/logs`) }); }
    catch (reason) { setError(reason instanceof Error ? reason.message : '无法读取任务日志。'); }
  }

  async function inspectDataset(dataset: Dataset) {
    try {
      const result = await apiRequest<unknown>(token, `/datasets/${encodeURIComponent(dataset.id)}/inspect`, { method: 'POST' });
      setDatasetPreview(result);
    } catch (reason) { setError(reason instanceof Error ? reason.message : '数据检查失败。'); }
  }

  async function registerDataset(event: FormEvent) {
    event.preventDefault();
    if (!project || !datasetPath.trim()) return;
    try {
      const dataset = await apiRequest<Dataset>(token, `/projects/${encodeURIComponent(project.id)}/datasets`, {
        method: 'POST', body: JSON.stringify({ path: datasetPath.trim() })
      });
      setDatasets(current => current.some(item => item.id === dataset.id) ? current : [...current, dataset]);
      setDatasetPath('');
      setError('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : '数据登记失败。'); }
  }

  async function controlContext(action: 'compact' | 'reset') {
    if (!session) return;
    try {
      await apiRequest<{ action: string }>(token, `/sessions/${encodeURIComponent(session.id)}/context`, {
        method: 'POST', body: JSON.stringify({ action })
      });
      setError('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : '上下文操作失败。'); }
  }

  async function downloadArtifact(artifact: Artifact) {
    try {
      const blob = await apiBlob(token, `/artifacts/${encodeURIComponent(artifact.id)}/download`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = artifact.name;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (reason) { setError(reason instanceof Error ? reason.message : '下载失败。'); }
  }

  async function saveMemory(event: FormEvent) {
    event.preventDefault();
    if (!project || !memoryDraft.trim()) return;
    try {
      const result = await apiRequest<{ content: string }>(token, `/projects/${encodeURIComponent(project.id)}/memory`, {
        method: 'POST', body: JSON.stringify({ content: memoryDraft.trim() })
      });
      setMemory(result.content);
      setMemoryDraft('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : '保存记忆失败。'); }
  }

  async function saveContext(event: FormEvent) {
    event.preventDefault();
    if (!project) return;
    try {
      const state = JSON.parse(contextDraft) as Record<string, unknown>;
      if (!state || Array.isArray(state) || typeof state !== 'object') throw new Error('上下文必须是 JSON 对象。');
      const result = await apiRequest<{ state: Record<string, unknown> }>(token, `/projects/${encodeURIComponent(project.id)}/context`, {
        method: 'PUT', body: JSON.stringify({ state })
      });
      setResearchState(result.state);
      setContextDraft(JSON.stringify(result.state, null, 2));
    } catch (reason) { setError(reason instanceof Error ? reason.message : '保存研究上下文失败。'); }
  }

  async function searchPapers(event: FormEvent) {
    event.preventDefault();
    if (!project || !paperQuery.trim()) return;
    try {
      const results = await apiRequest<unknown[]>(token, `/projects/${encodeURIComponent(project.id)}/papers/search?query=${encodeURIComponent(paperQuery.trim())}`);
      setPaperResults(results);
    } catch (reason) { setError(reason instanceof Error ? reason.message : '文献检索失败。'); }
  }

  async function openSkill(skill: Skill) {
    if (!project) return;
    try {
      const result = await apiRequest<{ content: string }>(token, `/projects/${encodeURIComponent(project.id)}/skills/${encodeURIComponent(skill.name)}`);
      setSelectedSkill({ name: skill.name, content: result.content });
    } catch (reason) { setError(reason instanceof Error ? reason.message : '技能读取失败。'); }
  }

  function signOut() {
    setToken(''); setStatus(null); setProjects([]); setProjectId(''); setSessions([]); setSessionId(''); setMessages([]);
    setJobs([]); setArtifacts([]); setDatasets([]); setEvidence([]); setTraces([]); setSelectedArtifact(null); eventCursor.current = {}; setError('');
  }

  if (!token) return <main className="connect-page">
    <section className="connect-card">
      <div className="brand-mark">E</div>
      <div className="eyebrow">EVOPILOT · SCIENCE WORKSPACE</div>
      <h1>让每一步研究<br /><span>都有据可循。</span></h1>
      <p>连接本机科研工作区，查看项目、执行任务和可复核的研究产物。</p>
      <form onSubmit={connect} className="connect-form">
        <label htmlFor="api-token">访问令牌</label>
        <input id="api-token" type="password" value={tokenInput} onChange={event => setTokenInput(event.target.value)} placeholder="输入服务配置的 API_TOKEN" autoComplete="current-password" />
        <button className="primary-button" disabled={loading || !tokenInput.trim()}>{loading ? '连接中…' : '连接工作区'} <span>→</span></button>
      </form>
      <div className="connect-note"><span className="status-dot muted" />令牌仅保存在当前页面内存中</div>
      {error && <div className="error-banner">{error}</div>}
    </section>
  </main>;

  return <main className="app-shell">
    <aside className="sidebar">
      <div className="brand-row"><div className="brand-mark small">E</div><div><strong>EvoPilot</strong><small>SCIENCE WORKSPACE</small></div></div>
      <div className="side-section-title"><span>研究项目</span><span className="count-pill">{projects.length}</span></div>
      <div className="project-list">
        {projects.map(item => <button key={item.id} className={`project-row ${projectId === item.id ? 'active' : ''}`} onClick={() => { setProjectId(item.id); setSessionId(''); }}>
          <span className="project-glyph">{item.name.slice(0, 1).toUpperCase()}</span><span className="project-name">{item.name}</span><span className="row-arrow">›</span>
        </button>)}
        {!projects.length && <div className="empty-side">还没有项目</div>}
      </div>
      <form className="new-project" onSubmit={createProject}>
        <input aria-label="新项目名称" value={projectDraft} onChange={event => setProjectDraft(event.target.value)} placeholder="新项目名称" />
        <button type="submit" disabled={busy || !projectDraft.trim()} aria-label="创建项目">＋</button>
      </form>
      <div className="side-divider" />
      <div className="side-section-title"><span>历史会话</span><button className="icon-button" onClick={createSession} disabled={!project || busy} aria-label="新建会话">＋</button></div>
      <div className="session-list">
        {sessions.map(item => <button key={item.id} className={`session-row ${sessionId === item.id ? 'active' : ''}`} onClick={() => setSessionId(item.id)}>
          <span className="session-icon">◌</span><span>{item.title}</span>
        </button>)}
        {project && sessions.length === 0 && <div className="empty-side">创建会话开始研究</div>}
      </div>
      <div className="sidebar-bottom">
        <div className="sidebar-project-meta"><span className="status-dot" />本机科研空间<span className="local-chip">LOCAL</span></div>
        <button className="account-row" onClick={signOut}><span className="avatar">研</span><span><strong>已授权访问</strong><small>退出连接</small></span><span className="logout-mark">↗</span></button>
      </div>
    </aside>

    <section className="workspace">
      <header className="topbar">
        <div className="breadcrumbs"><span>工作区</span><span className="crumb-sep">/</span><strong>{project?.name ?? '选择一个项目'}</strong>{session && <><span className="crumb-sep">/</span><span>{session.title}</span></>}</div>
        <div className="topbar-actions">
          <button className={`developer-toggle ${developerMode ? 'on' : ''}`} onClick={() => { setDeveloperMode(value => !value); if (!developerMode) setSelectedTab('traces'); }}>{developerMode ? '开发者模式 · 开' : '开发者模式'}</button>
          <div className={`provider-chip ${status?.ready ? 'ready' : 'unavailable'}`}><span className="status-dot" />{status?.ready ? `${status.provider ?? 'Agent'}${status.model ? ` · ${status.model}` : ''}` : '模型未就绪'}</div>
        </div>
      </header>

      {!status?.ready && <div className="provider-banner"><span className="banner-icon">!</span><div><strong>科研 Agent 尚未就绪</strong><p>{status?.message ?? '请在服务环境中配置模型服务商及凭证后重新连接。'}</p></div></div>}
      {error && <div className="error-banner inline-error"><span>!</span>{error}<button onClick={() => setError('')} aria-label="关闭错误">×</button></div>}

      <div className="main-grid">
        <section className="chat-column">
          <div className="chat-heading">
            <div><div className="eyebrow">RESEARCH SESSION</div><h1>{session?.title ?? '开始一项新研究'}</h1><p>{project ? `项目空间 · ${project.workspace}` : '先在左侧创建或选择一个研究项目'}</p></div>
            {session && <div className="session-live"><span className="status-dot" />会话已保存</div>}
          </div>

          <div className="conversation" aria-live="polite">
            {messages.length === 0 && <div className="welcome-state">
              <div className="welcome-orbit"><span>✳</span><i /></div>
              <div className="eyebrow">OPEN RESEARCH</div>
              <h2>{session ? '从一个科学问题开始' : '研究从这里开始'}</h2>
              <p>描述你的研究目标、数据或想验证的假设。Agent 会基于实际数据和工具开展工作。</p>
              {!session && project && <button className="outline-button" onClick={createSession}>创建研究会话 <span>→</span></button>}
            </div>}
            {messages.map((message, index) => <article key={`${message.createdAt ?? 'message'}-${index}`} className={`message-row ${message.role}`}>
              <div className={`message-avatar ${message.role}`}>{message.role === 'user' ? '研' : 'E'}</div>
              <div className="message-content"><div className="message-meta"><strong>{message.role === 'user' ? '你' : 'EvoPilot'}</strong><span>{message.createdAt ? new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</span></div><div className="message-bubble">{message.content}</div></div>
            </article>)}
            {busy && <div className="agent-working"><span className="pulse-dot" /><span>{streamLabel || 'Agent 正在处理…'}</span><span className="working-rule" /></div>}
          </div>

          {developerMode && <div className="developer-strip"><div className="dev-title"><span className="dev-mark">⌘</span><div><strong>实时事件</strong><small>{traces.length} 条已记录事件</small></div><button onClick={() => setSelectedTab('traces')}>查看轨迹 →</button></div><div className="dev-events">{traces.slice(0, 3).map(event => <span key={`${event.id}-${event.type}`}><i />{event.type}</span>)}</div></div>}

          <form className="composer" onSubmit={sendMessage}>
            <textarea value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} placeholder={status?.ready ? '描述你的研究问题…' : '配置模型服务后即可开始研究'} disabled={!status?.ready || !session || busy} rows={3} />
            <div className="composer-footer"><div className="composer-hint"><span>↵</span>发送　 <span>⇧↵</span>换行 <span className="composer-sep">·</span> 输出与执行状态来自真实工作区</div><button type="submit" className="send-button" disabled={!draft.trim() || !session || !status?.ready || busy}>发送 <span>↑</span></button></div>
          </form>
        </section>

        <aside className="inspector">
          <div className="inspector-heading"><div><div className="eyebrow">PROJECT INSPECTOR</div><h2>研究面板</h2></div><span className="inspector-status">{loading ? '同步中' : '实时数据'}</span></div>
          <nav className="inspector-tabs" aria-label="研究面板分类">
            {tabs.map(tab => <button key={tab.id} className={selectedTab === tab.id ? 'active' : ''} onClick={() => setSelectedTab(tab.id)}><span>{tab.icon}</span>{tab.label}</button>)}
            {developerMode && <button className={selectedTab === 'traces' ? 'active' : ''} onClick={() => setSelectedTab('traces')}><span>⌘</span>事件轨迹</button>}
          </nav>
          <div className="inspector-body">
            {!project && <div className="panel-empty"><span>＋</span><strong>还没有研究项目</strong><p>创建一个项目后，任务、数据和研究记录会显示在这里。</p></div>}
            {project && selectedTab === 'jobs' && <JobsPanel jobs={jobs} logs={activeJobLogs} onCancel={cancelJob} onLogs={loadJobLogs} />}
            {project && selectedTab === 'artifacts' && <ArtifactsPanel artifacts={artifacts} selected={selectedArtifact} preview={artifactPreview} onSelect={setSelectedArtifact} onDownload={downloadArtifact} />}
            {project && selectedTab === 'datasets' && <DatasetsPanel datasets={datasets} path={datasetPath} onPath={setDatasetPath} onRegister={registerDataset} preview={datasetPreview} onInspect={inspectDataset} />}
            {project && selectedTab === 'evidence' && <EvidencePanel evidence={evidence} query={paperQuery} results={paperResults} onQuery={setPaperQuery} onSearch={searchPapers} />}
            {project && selectedTab === 'context' && <ContextPanel contextDraft={contextDraft} memory={memory} memoryDraft={memoryDraft} hasAgentContext={Boolean(session?.conversationId)} onContextChange={setContextDraft} onMemoryChange={setMemoryDraft} onSaveContext={saveContext} onSaveMemory={saveMemory} onControlContext={controlContext} />}
            {project && selectedTab === 'traces' && developerMode && <TracesPanel traces={traces} skills={skills} selectedSkill={selectedSkill} onSkill={openSkill} />}
          </div>
          <div className="inspector-footer"><span className="footer-pulse" />数据来自当前项目记录</div>
        </aside>
      </div>
    </section>
  </main>;
}

function JobsPanel({ jobs, logs, onCancel, onLogs }: { jobs: Job[]; logs: { id: string; logs: string } | null; onCancel(id: string): void; onLogs(job: Job): void }) {
  return <div className="panel-section">
    <div className="panel-intro"><div><h3>执行队列</h3><p>由真实科研进程返回状态</p></div><span className="count-pill">{jobs.length}</span></div>
    {!jobs.length && <EmptyMessage title="暂无计算任务" text="提交分析后，后台任务及运行状态会出现在这里。" />}
    <div className="resource-list">{jobs.map(job => <div className="job-card" key={job.id}>
      <div className="job-card-top"><span className={`job-status ${job.status}`}>{job.status}</span><span className="job-time">{new Date(job.createdAt).toLocaleDateString()}</span></div>
      <strong className="job-name">{job.spec.command} {job.spec.args.join(' ')}</strong><div className="job-meta">{job.id} <span>·</span> {job.spec.cpus} CPU</div>
      <div className="job-actions"><button onClick={() => onLogs(job)}>查看日志</button>{job.status === 'running' || job.status === 'pending' ? <button className="danger-link" onClick={() => onCancel(job.id)}>取消任务</button> : null}</div>
    </div>)}</div>
    {logs && <div className="inline-detail"><div className="detail-heading"><strong>任务日志 · {logs.id}</strong></div><pre>{logs.logs || '日志为空'}</pre></div>}
  </div>;
}

function ArtifactsPanel({ artifacts, selected, preview, onSelect, onDownload }: { artifacts: Artifact[]; selected: Artifact | null; preview: { url: string; type: string; text?: string } | null; onSelect(artifact: Artifact): void; onDownload(artifact: Artifact): void }) {
  const imagePreview = preview && preview.type.startsWith('image/') ? preview : null;
  return <div className="panel-section">
    <div className="panel-intro"><div><h3>科研产物</h3><p>图表、报告与分析文件</p></div><span className="count-pill">{artifacts.length}</span></div>
    {!artifacts.length && <EmptyMessage title="还没有产物" text="真实任务生成的图表、表格和报告会在这里登记。" />}
    <div className="resource-list">{artifacts.map(artifact => <button key={artifact.id} className={`artifact-row ${selected?.id === artifact.id ? 'active' : ''}`} onClick={() => onSelect(artifact)}>
      <span className={`file-icon ${artifact.name.toLowerCase().endsWith('.png') || artifact.name.toLowerCase().endsWith('.svg') ? 'image' : ''}`}>{artifact.name.toLowerCase().endsWith('.png') || artifact.name.toLowerCase().endsWith('.svg') ? '◩' : '≡'}</span><span className="file-info"><strong>{artifact.name}</strong><small>{artifact.validation} · {artifact.id}</small></span><span className="row-arrow">›</span>
    </button>)}</div>
    {selected && <div className="artifact-preview">
      <div className="detail-heading"><div><strong>{selected.name}</strong><small>SHA-256 · {selected.sha256.slice(0, 12)}…</small></div><button className="download-button" onClick={() => onDownload(selected)}>下载 ↓</button></div>
      {imagePreview && <div className="image-preview"><img src={imagePreview.url} alt={selected.name} /></div>}
      {preview?.text !== undefined && <pre className="artifact-text">{preview.text}</pre>}
      {!preview && <div className="preview-loading">载入产物预览…</div>}
      <details><summary>来源与溯源</summary><pre>{JSON.stringify(selected.provenance, null, 2)}</pre></details>
    </div>}
  </div>;
}

function DatasetsPanel({ datasets, path, onPath, onRegister, preview, onInspect }: { datasets: Dataset[]; path: string; onPath(value: string): void; onRegister(event: FormEvent): void; preview: unknown; onInspect(dataset: Dataset): void }) {
  return <div className="panel-section">
    <div className="panel-intro"><div><h3>登记数据</h3><p>只显示已登记的项目数据</p></div><span className="count-pill">{datasets.length}</span></div>
    <form className="dataset-register" onSubmit={onRegister}><label>项目空间内的数据路径</label><input value={path} onChange={event => onPath(event.target.value)} placeholder="data/cohort.vcf" /><button disabled={!path.trim()}>登记并检查 <span>→</span></button></form>
    {!datasets.length && <EmptyMessage title="暂无登记数据" text="项目内已登记并检查的数据会显示在这里。" />}
    <div className="resource-list">{datasets.map(dataset => <div className="dataset-card" key={dataset.id}>
      <div className="dataset-top"><span className="data-icon">▤</span><span className="dataset-version">{dataset.version}</span></div><strong>{dataset.name}</strong><small className="dataset-path">{dataset.path}</small><button className="full-width-button" onClick={() => onInspect(dataset)}>检查数据结构 <span>→</span></button>
    </div>)}</div>
    {preview !== null && <div className="inline-detail"><div className="detail-heading"><strong>数据检查结果</strong></div><pre>{JSON.stringify(preview, null, 2)}</pre></div>}
  </div>;
}

function EvidencePanel({ evidence, query, results, onQuery, onSearch }: { evidence: Evidence[]; query: string; results: unknown[]; onQuery(value: string): void; onSearch(event: FormEvent): void }) {
  return <div className="panel-section">
    <div className="panel-intro"><div><h3>文献与证据</h3><p>保留来源链接和引用信息</p></div><span className="count-pill">{evidence.length}</span></div>
    <form className="search-form" onSubmit={onSearch}><input value={query} onChange={event => onQuery(event.target.value)} placeholder="搜索方法或主题" /><button aria-label="搜索文献">⌕</button></form>
    {results.map((result, index) => <div className="evidence-card search-result" key={index}><span className="evidence-mark">↗</span><pre>{JSON.stringify(result, null, 2)}</pre></div>)}
    {!evidence.length && !results.length && <EmptyMessage title="尚无已保存证据" text="搜索文献后，找到的来源会显示在这里。" />}
    {evidence.map(item => <a className="evidence-card" key={item.id} href={item.url} target="_blank" rel="noreferrer"><span className="evidence-mark">↗</span><div><strong>{item.title}</strong><small>{item.source}{item.doi ? ` · DOI ${item.doi}` : ''}</small>{item.abstract && <p>{item.abstract}</p>}</div></a>)}
  </div>;
}

function ContextPanel({ contextDraft, memory, memoryDraft, hasAgentContext, onContextChange, onMemoryChange, onSaveContext, onSaveMemory, onControlContext }: { contextDraft: string; memory: string; memoryDraft: string; hasAgentContext: boolean; onContextChange(value: string): void; onMemoryChange(value: string): void; onSaveContext(event: FormEvent): void; onSaveMemory(event: FormEvent): void; onControlContext(action: 'compact' | 'reset'): void }) {
  return <div className="panel-section context-panel">
    <div className="panel-intro"><div><h3>研究上下文</h3><p>项目记录会在后续研究中继续使用</p></div><span className="context-icon">◉</span></div>
    <form onSubmit={onSaveContext} className="context-form"><label>科研状态 JSON</label><textarea value={contextDraft} onChange={event => onContextChange(event.target.value)} rows={9} spellCheck={false} /><button className="full-width-button">保存研究上下文 <span>↗</span></button></form>
    <div className="context-controls"><strong>会话上下文</strong><small>Pi Durable 原生操作</small><div><button type="button" disabled={!hasAgentContext} onClick={() => onControlContext('compact')}>整理上下文</button><button type="button" disabled={!hasAgentContext} onClick={() => onControlContext('reset')}>重置上下文</button></div></div>
    <div className="memory-section"><div className="memory-heading"><div><strong>项目记忆</strong><small>MEMORY.md</small></div><span>⌁</span></div><div className="memory-content">{memory || <span className="muted-text">当前没有已保存的项目记忆。</span>}</div><form onSubmit={onSaveMemory}><textarea value={memoryDraft} onChange={event => onMemoryChange(event.target.value)} rows={3} placeholder="记录一条需要保留的研究决策…" /><button className="full-width-button" disabled={!memoryDraft.trim()}>保存到项目记忆 <span>＋</span></button></form></div>
  </div>;
}

function TracesPanel({ traces, skills, selectedSkill, onSkill }: { traces: TraceEvent[]; skills: Skill[]; selectedSkill: { name: string; content: string } | null; onSkill(skill: Skill): void }) {
  return <div className="panel-section trace-panel">
    <div className="panel-intro"><div><h3>开发者轨迹</h3><p>Agent、工具与上下文的持久事件</p></div><span className="count-pill">{traces.length}</span></div>
    <div className="trace-stream">{traces.map((event, index) => <div className="trace-event" key={`${event.id}-${index}`}><span className="trace-line" /><div className="trace-event-head"><span className="trace-id">#{event.id}</span><strong>{event.type}</strong><time>{new Date(event.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time></div><pre>{JSON.stringify(event.data, null, 2)}</pre></div>)}{!traces.length && <EmptyMessage title="暂无事件轨迹" text="Agent 开始运行后，真实生命周期事件会显示在这里。" />}</div>
    <div className="skills-section"><div className="detail-heading"><div><strong>可用 Skills</strong><small>来自项目工作区</small></div><span className="count-pill">{skills.length}</span></div>{skills.map(skill => <button className="skill-row" key={skill.name} onClick={() => onSkill(skill)}><span className="skill-glyph">✳</span><span><strong>{skill.name}</strong><small>{skill.description}</small></span><span className="row-arrow">›</span></button>)}{selectedSkill && <div className="skill-content"><strong>{selectedSkill.name}</strong><pre>{selectedSkill.content}</pre></div>}</div>
  </div>;
}

function EmptyMessage({ title, text }: { title: string; text: string }) {
  return <div className="empty-panel"><span className="empty-symbol">＋</span><strong>{title}</strong><p>{text}</p></div>;
}
