import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from './api.ts';
import { HelpLink } from './HelpPage.tsx';

interface Approval { id: string; status: string; operation: unknown; reason?: string }
interface ResearchProfile { name: string; description: string; contextMode: 'fresh' | 'selective' | 'fork'; readOnly?: boolean; maxTurns?: number }
interface ResearchChild {
  conversationId: string;
  profile: string;
  task: string;
  mode: 'foreground' | 'background' | 'parallel';
  contextMode: 'fresh' | 'selective' | 'fork';
  status: 'starting' | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  result?: Record<string, unknown>;
  answer?: string;
  error?: string;
  contextRefs?: string[];
}
interface ContextProjection {
  estimated: true;
  modelWindowTokens: number;
  messageTokens: number;
  toolTokens: number;
  baseTokens: number;
  reserveTokens: number;
  researchBudgetTokens: number;
  selectedTokens: number;
  capacityShortfallTokens: number;
  selected: Array<{ id: string; title: string; layer: string; resourceRef?: string; estimatedTokens: number }>;
  omitted: Array<{ id: string; title: string; resourceRef?: string; estimatedTokens: number; reason: string }>;
}
interface MemoryHit {
  id: string;
  path: string;
  text: string;
  startLine: number;
  endLine: number;
  scope: string;
  score: number;
  mode: 'keyword' | 'hybrid';
  source: { origin?: string; sessionId?: string; observedAt: string };
}
interface TraceEvent { id: number; type: string; createdAt: string; data: Record<string, unknown> }
interface ResourcePage { ref: string; offset: number; nextOffset?: number; eof: boolean; content: string }
interface HarnessData { approvals: Approval[]; profiles: ResearchProfile[]; subagents: ResearchChild[]; context: ContextProjection | { state: Record<string, unknown>; budget: null; reason: string } | null }

const profileNames: Record<string, string> = { literature: '文献研究', analysis: '数据分析', reviewer: '独立审查' };
const statusNames: Record<ResearchChild['status'], string> = { starting: '准备中', queued: '排队中', running: '研究中', succeeded: '已完成', failed: '失败', cancelled: '已取消' };
const eventNames: Record<string, string> = { 'context.selected': '请求上下文', 'context.pruned': '裁剪记录', 'context.compacting': '压缩记录' };

export function HarnessPanel({ token, projectId, sessionId }: { token: string; projectId: string; sessionId: string }) {
  const [data, setData] = useState<HarnessData>({ approvals: [], profiles: [], subagents: [], context: null });
  const [events, setEvents] = useState<TraceEvent[]>([]);
  const traceCursor = useRef(0);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<MemoryHit[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [profile, setProfile] = useState('');
  const [task, setTask] = useState('');
  const [mode, setMode] = useState<'foreground' | 'background' | 'parallel'>('background');
  const [contextMode, setContextMode] = useState<'fresh' | 'selective' | 'fork'>('selective');
  const [contextRefs, setContextRefs] = useState('');
  const [launching, setLaunching] = useState(false);
  const launchRequest = useRef<{ signature: string; id: string } | null>(null);
  const [pendingActions, setPendingActions] = useState<string[]>([]);
  const [resourceRef, setResourceRef] = useState('');
  const [resourcePages, setResourcePages] = useState<ResourcePage[]>([]);
  const [reading, setReading] = useState(false);
  const [memoryEdit, setMemoryEdit] = useState<{ id: string; content: string } | null>(null);
  const [memoryBusy, setMemoryBusy] = useState(false);

  const refresh = useCallback(async () => {
    const [harness, traceList] = await Promise.all([
      apiRequest<HarnessData>(token, `/projects/${projectId}/harness?sessionId=${encodeURIComponent(sessionId)}`),
      sessionId ? apiRequest<TraceEvent[]>(token, `/sessions/${encodeURIComponent(sessionId)}/traces?after=${traceCursor.current}`) : Promise.resolve([]),
    ]);
    setData(harness);
    if (traceList.length) {
      traceCursor.current = Math.max(traceCursor.current, ...traceList.map(event => event.id));
      setEvents(current => [...new Map([...current,...traceList.filter(event=>eventNames[event.type])].map(event=>[event.id,event])).values()].sort((a,b)=>a.id-b.id).slice(-20));
    }
  }, [token, projectId, sessionId]);

  useEffect(() => {
    const update = () => { void refresh().catch(reason => setError(String(reason))); };
    update();
    const timer = setInterval(update, 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (profile || !data.profiles.length) return;
    setProfile(data.profiles[0]!.name);
    setContextMode(current => current === 'selective' ? data.profiles[0]!.contextMode : current);
  }, [profile, data.profiles]);

  async function decide(id: string, decision: 'approved' | 'rejected') {
    try {
      await apiRequest(token, `/projects/${projectId}/approvals/${id}`, { method: 'POST', body: JSON.stringify({ decision }) });
      setError('');
      await refresh();
    } catch (reason) { setError(String(reason)); }
  }

  async function actOnChild(child: ResearchChild, action: 'wait' | 'cancel' | 'collect' | 'get') {
    const actionKey = `${child.conversationId}:${action}`;
    setPendingActions(current => [...current, actionKey]);
    setError('');
    try {
      const result = action === 'get'
        ? await apiRequest<ResearchChild>(token, `/sessions/${sessionId}/subagents/${encodeURIComponent(child.conversationId)}`)
        : await apiRequest<ResearchChild>(token, `/sessions/${sessionId}/subagents/${encodeURIComponent(child.conversationId)}/actions`, { method: 'POST', body: JSON.stringify({ action }) });
      setData(current => ({ ...current, subagents: current.subagents.map(item => item.conversationId === child.conversationId ? result : item) }));
      setNotice(action === 'collect' ? '已收取子任务结果' : '子任务状态已更新');
    } catch (reason) { setError(String(reason)); }
    finally { setPendingActions(current => current.filter(key => key !== actionKey)); }
  }

  async function launch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLaunching(true);
    setError('');
    setNotice('');
    try {
      const input={profile,task:task.trim(),mode,contextMode,contextRefs:contextRefs.split(/\r?\n/).map(ref=>ref.trim()).filter(Boolean)};
      const signature=JSON.stringify(input);
      if(launchRequest.current?.signature!==signature)launchRequest.current={signature,id:crypto.randomUUID()};
      await apiRequest(token, `/sessions/${encodeURIComponent(sessionId)}/subagents`, {
        method: 'POST',
        body: JSON.stringify({...input,requestId:launchRequest.current!.id}),
      });
      launchRequest.current=null;
      setTask('');
      setContextRefs('');
      setNotice('子任务已启动');
      await refresh();
    } catch (reason) { setError(String(reason)); }
    finally { setLaunching(false); }
  }

  async function searchMemory(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMemoryEdit(null);
    setError('');
    try {
      setMatches(await apiRequest<MemoryHit[]>(token, `/projects/${projectId}/memory/search?query=${encodeURIComponent(query.trim())}`));
    } catch (reason) { setError(String(reason)); }
  }

  async function editMemory(hit: MemoryHit) {
    setMemoryBusy(true);
    setMemoryEdit({ id: hit.id, content: '' });
    setError('');
    try {
      const record = await apiRequest<{ id: string; content: string }>(token, `/projects/${projectId}/memory/items/${encodeURIComponent(hit.id)}`);
      setMemoryEdit({ id: record.id, content: record.content });
    } catch (reason) { setMemoryEdit(null); setError(String(reason)); }
    finally { setMemoryBusy(false); }
  }

  async function saveMemory() {
    if (!memoryEdit) return;
    setMemoryBusy(true);
    setError('');
    try {
      await apiRequest(token, `/projects/${projectId}/memory/items/${encodeURIComponent(memoryEdit.id)}`, { method: 'PUT', body: JSON.stringify({ content: memoryEdit.content }) });
      setNotice('记忆已保存');
      setMemoryEdit(null);
      if (query.trim()) setMatches(await apiRequest<MemoryHit[]>(token, `/projects/${projectId}/memory/search?query=${encodeURIComponent(query.trim())}`));
    } catch (reason) { setError(String(reason)); }
    finally { setMemoryBusy(false); }
  }

  async function deleteMemory(hit: MemoryHit) {
    setMemoryBusy(true);
    setError('');
    try {
      await apiRequest(token, `/projects/${projectId}/memory/items/${encodeURIComponent(hit.id)}`, { method: 'DELETE' });
      setMatches(current => current?.filter(item => item.id !== hit.id) ?? null);
      if (memoryEdit?.id === hit.id) setMemoryEdit(null);
      setNotice('记忆已删除');
    } catch (reason) { setError(String(reason)); }
    finally { setMemoryBusy(false); }
  }

  async function readResource(ref = resourceRef.trim(), offset = 0) {
    setReading(true);
    setError('');
    try {
      const page = await apiRequest<ResourcePage>(token, `/projects/${projectId}/resources?ref=${encodeURIComponent(ref)}&offset=${offset}&limit=8192`);
      setResourcePages(current => offset === 0 ? [page] : [...current, page]);
    } catch (reason) { setError(String(reason)); }
    finally { setReading(false); }
  }

  const contextEstimate = data.context && 'estimated' in data.context ? data.context : null;
  const hasNativeContext = Boolean(sessionId && contextEstimate);
  const currentPage = resourcePages.at(-1);

  return <section className="panel-section harness-panel">
    <div className="panel-intro"><h3>能力与审批 <HelpLink section="research" label="能力与审批" /></h3><button onClick={() => { setError(''); void refresh().catch(reason => setError(String(reason))); }}>刷新</button></div>
    {error && <div role="alert" className="error-banner">{error}</div>}
    {notice && <p role="status" className="harness-notice">{notice}</p>}

    <h4>待确认操作 <HelpLink section="research" label="待确认操作" /></h4>
    {!data.approvals.length && <p className="panel-empty-inline">暂无待确认操作</p>}
    {data.approvals.map(item => <div className="inline-detail" key={item.id}>
      <strong>{item.reason ?? '待确认操作'} · {({ pending: '待确认', approved: '已批准', rejected: '已拒绝' } as Record<string, string>)[item.status] ?? '状态未知'}</strong>
      <details><summary>查看操作详情</summary><pre>{JSON.stringify(item.operation, null, 2)}</pre></details>
      {item.status === 'pending' && <div className="approval-actions"><button onClick={() => void decide(item.id, 'approved')}>批准</button><button onClick={() => void decide(item.id, 'rejected')}>拒绝</button></div>}
    </div>)}

    <h4>委派研究 <HelpLink section="research" label="委派研究" /></h4>
    {!sessionId && <p className="panel-empty-inline">选择一个会话后再启动子任务</p>}
    {sessionId && !hasNativeContext && <p className="panel-empty-inline">先在此会话发送一条研究消息，再启动子任务</p>}
    <form onSubmit={event => void launch(event)}>
      <label>研究角色<select aria-label="研究角色" value={profile} onChange={event => {
        const next = data.profiles.find(item => item.name === event.target.value);
        setProfile(event.target.value);
        if (next) setContextMode(next.contextMode);
      }}>
        <option value="" disabled>选择研究角色</option>
        {data.profiles.map(item => <option key={item.name} value={item.name}>{profileNames[item.name] ?? item.name}</option>)}
      </select></label>
      {data.profiles.find(item => item.name === profile)?.readOnly && <p className="profile-note">只读角色</p>}
      <label>子任务目标<textarea aria-label="子任务目标" value={task} onChange={event => setTask(event.target.value)} placeholder="描述希望完成的研究工作" rows={3} /></label>
      <label>执行方式<select aria-label="执行方式" value={mode} onChange={event => setMode(event.target.value as typeof mode)}>
        <option value="background">后台执行</option><option value="foreground">等待完成</option><option value="parallel">并行执行</option>
      </select></label>
      <label>任务上下文<select aria-label="子任务上下文" value={contextMode} onChange={event => setContextMode(event.target.value as typeof contextMode)}>
        <option value="fresh">Fresh · 仅任务与必要约束</option><option value="selective">Selective · 相关研究信息</option><option value="fork">Fork · 从当前会话分支</option>
      </select></label>
      <details className="harness-secondary"><summary>选择带入的资源</summary><label>每行填写一个资源引用<textarea aria-label="可带入的资源引用" value={contextRefs} onChange={event => setContextRefs(event.target.value)} placeholder={'dataset://…\nartifact://…'} rows={2} /></label></details>
      <button disabled={launching || !hasNativeContext || !data.profiles.some(item => item.name === profile) || !task.trim()}>{launching ? '正在启动…' : '启动子任务'}</button>
    </form>

    <h4>子任务 <HelpLink section="research" label="子任务" /></h4>
    {!data.subagents.length && <p className="panel-empty-inline">暂无子任务</p>}
    {data.subagents.map(child => {
      const active = ['starting', 'queued', 'running'].includes(child.status);
      const isPending = (action: string) => pendingActions.includes(`${child.conversationId}:${action}`);
      return <article className="inline-detail child-task" key={child.conversationId}>
        <strong>{profileNames[child.profile] ?? child.profile} · {statusNames[child.status]}</strong>
        <p>{child.task}</p>
        <small>{child.mode === 'background' ? '后台' : child.mode === 'parallel' ? '并行' : '等待完成'} · {child.contextMode === 'fresh' ? 'Fresh' : child.contextMode === 'selective' ? 'Selective' : 'Fork'}</small>
        {child.error && <p role="alert">{child.error}</p>}
        {(child.answer || child.result) && <details><summary>查看研究结果</summary>{child.result ? <pre>{JSON.stringify(child.result, null, 2)}</pre> : <p>{child.answer}</p>}</details>}
        <div className="harness-actions">
          <button disabled={isPending('get')} onClick={() => void actOnChild(child, 'get')}>{isPending('get') ? '查询中…' : '查询状态'}</button>
          {active && <button disabled={isPending('wait')} onClick={() => void actOnChild(child, 'wait')}>{isPending('wait') ? '等待中…' : '等待结果'}</button>}
          {active && <button className="harness-danger" disabled={isPending('cancel')} onClick={() => void actOnChild(child, 'cancel')}>{isPending('cancel') ? '取消中…' : '取消子任务'}</button>}
          {child.status === 'succeeded' && <button disabled={isPending('collect')} onClick={() => void actOnChild(child, 'collect')}>{isPending('collect') ? '收取中…' : '收取结果'}</button>}
        </div>
      </article>;
    })}

    <details className="harness-secondary context-details"><summary>上下文估算与最近请求 <HelpLink section="context" label="上下文估算与最近请求" /></summary>
      {contextEstimate ? <>
        <dl className="context-estimate">
          <div><dt>窗口估算（tokens）</dt><dd>{contextEstimate.modelWindowTokens.toLocaleString()}</dd></div>
          <div><dt>会话消息（tokens）</dt><dd>{contextEstimate.messageTokens.toLocaleString()}</dd></div>
          <div><dt>工具说明（tokens）</dt><dd>{contextEstimate.toolTokens.toLocaleString()}</dd></div>
          <div><dt>研究预算（tokens）</dt><dd>{contextEstimate.researchBudgetTokens.toLocaleString()}</dd></div>
          <div><dt>选入内容（tokens）</dt><dd>{contextEstimate.selectedTokens.toLocaleString()}</dd></div>
          <div><dt>输出预留（tokens）</dt><dd>{contextEstimate.reserveTokens.toLocaleString()}</dd></div>
        </dl>
        {!!contextEstimate.capacityShortfallTokens && <p>必要内容超出预算约 {contextEstimate.capacityShortfallTokens.toLocaleString()} tokens。</p>}
        <details><summary>已选内容（{contextEstimate.selected.length}）</summary><ul>{contextEstimate.selected.map(item => <li key={item.id}>{item.title} · 估算 {item.estimatedTokens.toLocaleString()} tokens{item.resourceRef && <code>{item.resourceRef}</code>}</li>)}</ul></details>
        <details><summary>因预算省略（{contextEstimate.omitted.length}）</summary><ul>{contextEstimate.omitted.map(item => <li key={item.id}>{item.title} · 估算 {item.estimatedTokens.toLocaleString()} tokens{item.resourceRef && <code>{item.resourceRef}</code>}</li>)}</ul></details>
      </> : <p className="panel-empty-inline">发送一条研究消息后可查看上下文估算</p>}
      <details><summary>最近请求与压缩记录</summary>
        {!events.length && <p className="panel-empty-inline">暂无记录</p>}
        {events.slice(-8).reverse().map(item => <article className="trace-summary" key={item.id}>
          <strong>{eventNames[item.type]}</strong><small>{new Date(item.createdAt).toLocaleString()}</small>
          {item.type === 'context.selected' && <p>选入 {Array.isArray(item.data.selected) ? item.data.selected.length : 0} 项 · 预算为估算 tokens</p>}
          {item.type === 'context.pruned' && <p>裁剪 {Array.isArray(item.data.resources) ? item.data.resources.length : 0} 项</p>}
          {item.type === 'context.compacting' && <p>原生压缩 · {String(item.data.reason ?? '')} · 保留引用 {Array.isArray(item.data.resourceRefs) ? item.data.resourceRefs.length : 0} 项</p>}
          <details><summary>记录详情</summary><pre>{JSON.stringify(item.data, null, 2)}</pre></details>
        </article>)}
      </details>
    </details>

    <h4>检索项目记忆 <HelpLink section="context" label="检索项目记忆" /></h4>
    <form className="harness-search" onSubmit={event => void searchMemory(event)}>
      <input aria-label="记忆检索词" value={query} onChange={event => setQuery(event.target.value)} placeholder="关键词" />
      <button disabled={!query.trim()}>检索</button>
    </form>
    {matches !== null && (matches.length === 0 ? <p className="panel-empty-inline">未找到匹配记忆</p> : <div className="memory-search-results">
      {matches.map((hit, index) => <article className="memory-hit" key={`${hit.path}-${hit.startLine}-${index}`}>
        <p>{hit.text.length > 280 ? `${hit.text.slice(0, 280)}…` : hit.text}</p>
        <small>{hit.path} · 第 {hit.startLine}–{hit.endLine} 行</small>
        <details><summary>匹配详情</summary><small>{hit.mode === 'hybrid' ? '语义与关键词' : '关键词'} · 相关度 {hit.score.toFixed(3)} · {hit.scope}</small><small>{hit.source.origin ?? '未知来源'} · {hit.source.observedAt}</small></details>
        <div className="harness-actions"><button disabled={memoryBusy} onClick={() => void editMemory(hit)}>编辑这条记忆</button><button className="harness-danger" disabled={memoryBusy} onClick={() => void deleteMemory(hit)}>删除记忆</button></div>
      </article>)}
    </div>)}
    {memoryEdit && <div className="memory-editor"><label>记忆内容<textarea aria-label="记忆内容" value={memoryEdit.content} onChange={event => setMemoryEdit({ ...memoryEdit, content: event.target.value })} rows={8} /></label><div className="harness-actions"><button disabled={memoryBusy} onClick={() => void saveMemory()}>{memoryBusy ? '保存中…' : '保存记忆'}</button><button onClick={() => setMemoryEdit(null)}>关闭</button></div></div>}

    <details className="harness-secondary resource-reader"><summary>按需读取资源 <HelpLink section="context" label="按需读取资源" /></summary>
      <label>资源引用<input aria-label="资源引用" value={resourceRef} disabled={reading} onChange={event => { setResourceRef(event.target.value); setResourcePages([]); }} placeholder="dataset://… 或 artifact://…" /></label>
      <button disabled={!resourceRef.trim() || reading} onClick={() => { setResourcePages([]); void readResource(resourceRef.trim()); }}>{reading ? '读取中…' : '读取资源'}</button>
      {resourcePages.length > 0 && <>
        <pre className="resource-content">{resourcePages.map(page => page.content).join('')}</pre>
        <small>已读取 {resourcePages.length} 页{currentPage?.eof ? ' · 已到末尾' : ''}</small>
        {currentPage?.nextOffset !== undefined && <button disabled={reading} onClick={() => void readResource(currentPage.ref, currentPage.nextOffset)}>{reading ? '读取中…' : '继续读取'}</button>}
      </>}
    </details>
  </section>;
}
