import { BACKGROUND_CONTEXT as CONTEXT, type Context } from '@earendil-works/chord/context';
import { GenerationTask, LiveDoc, NestedCallDoc, ToolTask, UsageDoc, defineExtension, hook, type ConversationId, type Cursor, type EntryRecord, type Harness, type SubmissionId, type TaskId, type UsageState } from '@earendil-works/pi-durable';
import type { Usage } from '@earendil-works/pi-ai';
import type { ConversationBinding } from './harness-policy.ts';
import { readSubagents } from './subagents.ts';

export interface TraceUsage { input:number; output:number; cacheRead:number; cacheWrite:number; totalTokens:number; cost:number|null; costSource:'provider'|'catalog'|'mixed'|'unknown' }
export interface TraceSpan {
 id:string; kind:'run'|'model'|'tool'|'task'|'job'|'approval'|'artifact'|'context'|'memory'; name:string; status:string;
 conversationId:string; runId?:string; rootRunId?:string; parentId?:string; nativeTaskId?:string; nativeEntryId?:string;
 startedAt?:number; endedAt?:number; durationMs?:number; usage:TraceUsage|null;
 attempt?:number;
 usageAttribution?:'compaction_aggregate';
 error?:{category:'model_error'|'tool_error'|'task_error'|'cancelled';code?:string;httpStatus?:number};
}
export interface TraceRun { id:string; requestId?:string; submissionId:string; conversationId:string; rootRunId?:string; status:string; startedAt?:number; endedAt?:number }
export interface UnifiedTrace {
 version:1; conversationId:string; runs:TraceRun[]; spans:TraceSpan[]; links:Array<{from:string;to:string;kind:string}>;
 summary:{modelCalls:number;toolCalls:number;usage:TraceUsage|null;unattributedModelUsage:TraceUsage|null};
}
export interface TraceSubmission { submissionId:string; requestId:string; taskIds?:string[] }
export function traceUsage(usage:Usage|undefined):TraceUsage|null {
 return usage ? {input:usage.input,output:usage.output,cacheRead:usage.cacheRead,cacheWrite:usage.cacheWrite,totalTokens:usage.totalTokens,cost:usage.cost.totalFromProvider||usage.cost.total>0?usage.cost.total:null,costSource:usage.cost.totalFromProvider?'provider':usage.cost.total>0?'catalog':'unknown'} : null;
}
export function sumTraceUsage(items:readonly (TraceUsage|null)[]):TraceUsage|null {
 const known=items.filter((item):item is TraceUsage=>item!==null);
 if(!known.length)return null;
 return known.reduce((sum,item)=>({input:sum.input+item.input,output:sum.output+item.output,cacheRead:sum.cacheRead+item.cacheRead,cacheWrite:sum.cacheWrite+item.cacheWrite,totalTokens:sum.totalTokens+item.totalTokens,cost:sum.cost===null||item.cost===null?null:sum.cost+item.cost,costSource:sum.costSource===item.costSource?sum.costSource:'mixed'}));
}

/** Reads native receipts; Registry events carry identity only, never prompt or tool arguments. */
export function createTraceService(options:{getHarness():Promise<Harness>;binding(id:ConversationId,context:Context):Promise<ConversationBinding>;emit(projectId:string,sessionId:string,type:string,data:unknown):void}) {
 const extension=defineExtension({name:'evopilot-trace',hooks:[hook(GenerationTask,{
  beforeRequest:async(_request,api,context)=>{
   const binding=await options.binding(api.conversationId,context);
   const live=await api.snapshot(LiveDoc,api.conversationId,context);
   options.emit(binding.projectId,binding.sessionId,'trace.request',{conversationId:String(api.conversationId),taskId:String(api.taskId),submissionIds:live?.run?.inputs.map(String)??[],...(live?.generation?{attempt:live.generation.attempt}:{}),observedAt:api.now()});
   return undefined;
  },
 })]});
 return {
  extension,
  recordSubmission(input:{projectId:string;sessionId:string;conversationId:string;submissionId:string;requestId:string}) {
   options.emit(input.projectId,input.sessionId,'trace.submission',{conversationId:input.conversationId,submissionId:input.submissionId,requestId:input.requestId});
  },
  async snapshot(conversationId:string,submissions:TraceSubmission[]=[]):Promise<UnifiedTrace> {
   const harness=await options.getHarness();
   const spans=new Map<string,TraceSpan>();const runs:TraceRun[]=[];const links:UnifiedTrace['links']=[];const runAliases=new Map<string,string>();
   const children:Array<{parent:string;child:string;requestId?:string}>=[];
   const visit=async(id:string,requests:TraceSubmission[])=>{
    const nativeId=Number(id) as ConversationId;
    const conversation=await harness.conversation(nativeId,CONTEXT);
    if(!conversation)throw new Error(`Pi conversation was not found: ${id}`);
    const hasUsage=(await harness.snapshot(UsageDoc,nativeId,CONTEXT))!==undefined;
    const {records,entries,usage}=await harness.commit(async tx=>{
     const result:Array<Awaited<ReturnType<typeof tx.scanTasks>>['items'][number]>=[];let next:Cursor|undefined;
     do {const page=await tx.scanTasks({conversationId:nativeId},100,next);result.push(...page.items);next=page.next;}while(next);
     const entries:EntryRecord[]=[];let cursor:Cursor|undefined;
     do {const page=await tx.scanEntries({conversationId:nativeId,order:'ascending'},100,cursor);entries.push(...page.items.filter(entry=>String(entry.conversationId)===id));cursor=page.next;}while(cursor);
     // Existing pi.usage and own entries are read on the same Session line. Merely
     // opening an empty trace must not create a UsageDoc or count a concurrent entry twice.
     const usage=hasUsage?JSON.parse(JSON.stringify(await tx.doc(UsageDoc,nativeId))) as UsageState:undefined;
     return {records:result,entries,usage};
    },CONTEXT);
    const byEntry=new Map(entries.map(entry=>[Number(entry.id),entry]));
    for(const record of records){
     const taskId=String(record.id);
     const input=record.input as {kind?:string;parent?:number;call?:{name:string};assistant?:number;callId?:string;key?:string};
     const assistant=input.assistant===undefined?undefined:byEntry.get(input.assistant)?.model?.find(message=>message.role==='assistant');
     const call=assistant?.content.find(block=>block.type==='toolCall'&&block.id===input.callId);
     const isTool=record.kind===ToolTask.definition.name;
     const isRun=record.kind===GenerationTask.definition.name;
     const status='outcome' in record.state&&record.state.outcome?record.state.outcome.status:record.state.status;
     const span:TraceSpan={id:`task:${taskId}`,kind:isRun?'run':isTool?'tool':'task',name:isTool?(input.call?.name??(call?.type==='toolCall'?call.name:record.kind)):record.kind,status,conversationId:id,nativeTaskId:taskId,usage:null,
      ...(record.owner?{parentId:`task:${record.owner}`} : {}),...(record.startedAt===undefined?{}:{startedAt:record.startedAt}),...(record.endedAt===undefined?{}:{endedAt:record.endedAt}),
      ...(record.startedAt!==undefined&&record.endedAt!==undefined?{durationMs:record.endedAt-record.startedAt}:{}),};
     if(['failed','faulted','orphaned','aborted'].includes(status))span.error={category:status==='aborted'?'cancelled':isTool?'tool_error':'task_error',code:status};
     if(input.kind==='nested'&&input.parent){
      span.parentId=`task:${input.parent}`;
      const nested=await harness.snapshot(NestedCallDoc,input.parent as TaskId,input.key!,CONTEXT);
      if(nested?.result){span.usage=traceUsage(nested.result.usage);if(nested.result.isError){span.status='failed';span.error={category:'tool_error'};}}
     }
     spans.set(span.id,span);
    }
    for(const entry of entries)for(const message of entry.model??[]){
     if(message.role==='assistant'){
      const span:TraceSpan={id:`entry:${entry.id}`,kind:'model',name:`${message.provider}/${message.model}`,status:message.stopReason==='error'?'failed':message.stopReason==='aborted'?'aborted':message.stopReason==='deferred'?'deferred':'succeeded',conversationId:id,nativeEntryId:String(entry.id),...(entry.byTaskId?{parentId:`task:${entry.byTaskId}`,nativeTaskId:String(entry.byTaskId)}:{}),startedAt:message.timestamp,...(message.durationMs===undefined?{}:{durationMs:message.durationMs,endedAt:message.timestamp+message.durationMs}),usage:traceUsage(message.usage)};
      if(message.stopReason==='error'||message.stopReason==='aborted'){
       const status=message.errorMessage?.match(/^(?:Error:\s*)?([45]\d\d)\b|\b(?:HTTP(?: status)?|status(?: code)?)[:\s]+([45]\d\d)\b/i);
       span.error={category:message.stopReason==='aborted'?'cancelled':'model_error',code:message.stopReason,...(status?{httpStatus:Number(status[1]??status[2])}:{})};
      }
      spans.set(span.id,span);
     }else if(message.role==='toolResult'&&entry.byTaskId){
      const span=spans.get(`task:${entry.byTaskId}`);
      if(span){span.nativeEntryId=String(entry.id);span.usage=traceUsage(message.usage);if(message.isError){span.status='failed';const diagnostics=entry.data as {diagnostics?:Array<{code?:string}>}|undefined;const code=diagnostics?.diagnostics?.map(item=>item.code).find(code=>code&&/^(tool_unavailable|invalid_arguments|blocked|interrupted|restart_limit|aborted|abandoned|missing_result|invalid_park)$/.test(code));span.error={category:'tool_error',...(code?{code}:{})};}}
     }
    }
    for(const [model,total] of Object.entries(usage?.models??{})){
     // Pi 1.7 records only assistant entries and compaction attempts in this bucket.
     // The residual is exact model spend, but has no per-attempt or run attribution.
     const reported=entries.flatMap(entry=>entry.model??[]).flatMap(message=>message.role==='assistant'&&`${message.provider}/${message.model}`===model?[message.usage]:[]);
     const residual={...total,cost:{...total.cost}};
     for(const item of reported){
      for(const key of ['input','output','cacheRead','cacheWrite','totalTokens'] as const)residual[key]-=item[key];
      residual.cost.total-=item.cost.total;
     }
     if(residual.input||residual.output||residual.cacheRead||residual.cacheWrite||residual.totalTokens||residual.cost.total>1e-12){
      const projected=traceUsage(residual)!;
      // UsageDoc.addUsage preserves the first record's billing flag, so it cannot
      // establish the residual's billed-versus-catalog provenance.
      projected.costSource='unknown';
      projected.cost=residual.cost.total>1e-12?residual.cost.total:null;
      spans.set(`usage:${id}:${model}`,{id:`usage:${id}:${model}`,kind:'model',name:`${model} · compaction`,status:'recorded',conversationId:id,usageAttribution:'compaction_aggregate',usage:projected});
     }
    }
    const live=await harness.snapshot(LiveDoc,nativeId,CONTEXT);
    for(const request of new Map(requests.map(item=>[item.submissionId,item])).values()){
     const submission=await harness.submission(Number(request.submissionId) as SubmissionId,CONTEXT);
     if(!submission)throw new Error(`Pi submission was not found: ${request.submissionId}`);
     const state=await submission.status(CONTEXT);
     if(String(state.conversationId)!==id)throw new Error('Trace submission belongs to another conversation');
     // Pi hands a logical run between generation tasks after tool rounds. The native
     // submission entry/answer bounds identify all of them without timing guesses.
     const active=live?.run?.inputs.some(input=>String(input)===request.submissionId);
     const generationIds=request.taskIds?.length?request.taskIds.map(id=>Number(id) as TaskId):state.entry===undefined||(!state.answer&&!active)?[]:[...new Set(entries.filter(entry=>Number(entry.id)>=Number(state.entry)&&(state.answer===undefined||Number(entry.id)<=Number(state.answer))).map(entry=>entry.byTaskId).filter((taskId):taskId is TaskId=>taskId!==undefined&&records.some(record=>record.id===taskId&&record.kind===GenerationTask.definition.name)))];
     const taskId=generationIds[0]??(live?.run?.inputs.some(input=>String(input)===request.submissionId)?live.run.taskId:undefined);
     const runId=taskId?`task:${taskId}`:`submission:${request.submissionId}`;
     const span=spans.get(runId);
     for(const generationId of generationIds)runAliases.set(`task:${generationId}`,runId);
     const endTimes=generationIds.map(taskId=>spans.get(`task:${taskId}`)?.endedAt).filter((time):time is number=>time!==undefined);
     runs.push({id:runId,requestId:request.requestId,submissionId:request.submissionId,conversationId:id,status:state.status,...(span?.startedAt===undefined?{}:{startedAt:span.startedAt}),...((state.status==='done'||state.status==='unanswered')&&endTimes.length?{endedAt:Math.max(...endTimes)}:{})});
    }
    for(const child of await readSubagents(harness,nativeId,CONTEXT)){
     children.push({parent:id,child:child.conversationId,requestId:child.requestId});
     await visit(child.conversationId,child.submissionId?[{submissionId:child.submissionId,requestId:child.requestId??''}]:[]);
    }
   };
   await visit(conversationId,submissions);
   for(const span of spans.values()){
    let current:TraceSpan|undefined=span;
    while(current&&current.kind!=='run')current=current.parentId?spans.get(current.parentId):undefined;
    if(current)span.runId=runAliases.get(current.id)??current.id;
   }
   for(const relation of children){
    // A background conversation is a linked run, never a fictional owned child task.
    const source=relation.requestId?.startsWith('tool:')?spans.get(`task:${relation.requestId.slice(5)}`):undefined;
    for(const run of runs.filter(run=>run.conversationId===relation.child)){
     if(source){links.push({from:source.id,to:run.id,kind:'delegates'});run.rootRunId=source.runId;}
    }
   }
   for(const run of runs){
    let root=run;while(root.rootRunId&&root.rootRunId!==root.id){const parent=runs.find(item=>item.id===root.rootRunId);if(!parent)break;root=parent;}
    run.rootRunId=root.rootRunId??root.id;
   }
   for(const span of spans.values())span.rootRunId=runs.find(run=>run.id===span.runId)?.rootRunId;
   const items=[...spans.values()];
   return {version:1,conversationId,runs,spans:items,links,summary:{modelCalls:items.filter(span=>span.kind==='model'&&!span.usageAttribution).length,toolCalls:items.filter(span=>span.kind==='tool').length,usage:sumTraceUsage(items.filter(span=>span.kind==='model').map(span=>span.usage)),unattributedModelUsage:sumTraceUsage(items.filter(span=>span.usageAttribution==='compaction_aggregate').map(span=>span.usage))}};
  },
 };
}
