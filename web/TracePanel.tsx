import { useEffect, useState } from 'react';
import { apiBlob, apiRequest } from './api.ts';
import type { UnifiedTrace, TraceSpan } from '../agent/trace.ts';
import { HelpLink } from './HelpPage.tsx';

export function TracePanel({token,sessionId,revision}:{token:string;sessionId:string;revision?:number}) {
 const [trace,setTrace]=useState<UnifiedTrace>();const [error,setError]=useState('');const [view,setView]=useState<'tree'|'timeline'>('tree');
 const [refresh,setRefresh]=useState(0);
 useEffect(()=>{let active=true;apiRequest<UnifiedTrace>(token,`/sessions/${encodeURIComponent(sessionId)}/unified-trace`).then(value=>{if(active){setTrace(value);setError('');}},error=>{if(active)setError(String(error.message));});return()=>{active=false;};},[token,sessionId,revision,refresh]);
 const download=async(format:'json'|'csv')=>{
  try {const blob=await apiBlob(token,`/sessions/${encodeURIComponent(sessionId)}/unified-trace?format=${format}`);const url=URL.createObjectURL(blob);const anchor=document.createElement('a');anchor.href=url;anchor.download=`trace.${format}`;anchor.click();URL.revokeObjectURL(url);}catch(error){setError(error instanceof Error?error.message:String(error));}
 };
 const depth=(span:TraceSpan)=>{let level=0;let parent=span.parentId;while(parent){const item=trace!.spans.find(item=>item.id===parent);if(!item)break;level++;parent=item.parentId;}return level;};
 const spans=trace?[...trace.spans].sort((a,b)=>view==='timeline'?(a.startedAt??Infinity)-(b.startedAt??Infinity):0):[];
 const ordered:TraceSpan[]=[];
 const append=(span:TraceSpan)=>{ordered.push(span);for(const child of spans.filter(item=>item.parentId===span.id))append(child);};
 if(view==='tree')for(const span of spans.filter(item=>!item.parentId||!spans.some(parent=>parent.id===item.parentId)))append(span);
 else ordered.push(...spans);
 return <section className="panel-section trace-panel" aria-label="统一调用轨迹">
  <div className="panel-intro"><h3>调用轨迹 <HelpLink section="developer" label="调用轨迹" /></h3><button onClick={()=>setRefresh(value=>value+1)}>刷新</button></div>
  <div className="trace-toolbar"><button aria-pressed={view==='tree'} onClick={()=>setView('tree')}>调用树</button><button aria-pressed={view==='timeline'} onClick={()=>setView('timeline')}>时间轴</button><button onClick={()=>void download('json')}>导出 JSON</button><button onClick={()=>void download('csv')}>导出 CSV</button></div>
  {error&&<p role="alert">{error}</p>}
  {trace&&<><p>{trace.summary.modelCalls} 次模型调用 · {trace.summary.toolCalls} 次工具调用 · {trace.summary.usage?`${trace.summary.usage.totalTokens} tokens · ${trace.summary.usage.cost===null?'费用未报告':`${({provider:'提供方报告',catalog:'目录估算',mixed:'混合来源',unknown:'费用来源未报告'})[trace.summary.usage.costSource]} $${trace.summary.usage.cost.toPrecision(3)}`}`:'用量未报告'}</p>
   {trace.summary.unattributedModelUsage&&<p>未归属用量 {trace.summary.unattributedModelUsage.totalTokens} tokens</p>}
   <div className="trace-stream">{ordered.map(span=><details key={span.id} style={{marginLeft:view==='tree'?Math.min(depth(span),6)*12:0,padding:'8px 0',overflowWrap:'anywhere'}}><summary><strong>{span.name}</strong> · {span.status}{span.error && <span> · {span.error.code ?? span.error.category}{span.error.httpStatus ? ` HTTP ${span.error.httpStatus}` : ''}</span>} · {span.durationMs===undefined?'耗时未报告':`${span.durationMs} ms`}</summary><p>{span.id}{span.runId?` · ${span.runId}`:''}</p>{span.startedAt!==undefined&&<time>{new Date(span.startedAt).toLocaleString()}</time>}{span.usage&&<p>输入 {span.usage.input} · 输出 {span.usage.output} · 缓存读取 {span.usage.cacheRead} · 缓存写入 {span.usage.cacheWrite}</p>}{trace.links.filter(link=>link.from===span.id||link.to===span.id).map(link=><p key={`${link.from}:${link.to}:${link.kind}`}>{link.kind} · {link.from} → {link.to}</p>)}</details>)}</div>
   {!ordered.length&&<p>暂无原生调用记录</p>}
  </>}
 </section>;
}
