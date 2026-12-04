import type { FastifyInstance } from 'fastify';
import type { ApprovalRequest, Job } from '../contracts/index.ts';
import type { TraceSubmission, UnifiedTrace, TraceSpan } from '../agent/trace.ts';
import type { AppRegistry } from './app.ts';

export interface TraceApi {
 trace(conversationId:string,submissions:TraceSubmission[]):Promise<UnifiedTrace>;
 jobs(projectId:string):Job[];
 approvals(projectId:string):ApprovalRequest[];
}
export function traceCsv(trace:UnifiedTrace):string {
 const columns=['id','kind','name','status','conversationId','runId','rootRunId','parentId','attempt','usageAttribution','startedAt','endedAt','durationMs','input','output','cacheRead','cacheWrite','totalTokens','cost','costSource','errorCategory','errorCode','httpStatus'];
 const quote=(value:unknown)=>`"${String(value??'').replaceAll('"','""')}"`;
 return [columns.join(','),...trace.spans.map(span=>columns.map(key=>quote(key==='errorCategory'?span.error?.category:key==='errorCode'?span.error?.code:key==='httpStatus'?span.error?.httpStatus:key in span?span[key as keyof TraceSpan]:span.usage?.[key as keyof NonNullable<TraceSpan['usage']>])).join(','))].join('\r\n');
}
export function registerTraceApi(app:FastifyInstance,registry:AppRegistry,api:TraceApi) {
 app.get<{Params:{sessionId:string};Querystring:{format?:'json'|'csv'}}>('/api/sessions/:sessionId/unified-trace',{
  schema:{querystring:{type:'object',additionalProperties:false,properties:{format:{enum:['json','csv']}}}},
 },async(request,reply)=>{
  const session=registry.getSession(request.params.sessionId);
  if(!session.conversationId)throw Object.assign(new Error('Start a native research session first'),{statusCode:409});
  const events=registry.listEvents(session.projectId).filter(event=>event.sessionId===session.id);
  const observations=events.filter(event=>event.type==='trace.request').map(event=>event.data as {taskId:string;submissionIds?:string[];conversationId:string;attempt?:number});
  const submissions=events.filter(event=>event.type==='trace.submission').map(event=>event.data as TraceSubmission&{conversationId:string}).filter(item=>item.conversationId===session.conversationId).map(item=>({...item,taskIds:[...new Set(observations.filter(observation=>observation.conversationId===item.conversationId&&observation.submissionIds?.includes(item.submissionId)).map(observation=>observation.taskId))]}));
  const trace=await api.trace(session.conversationId,submissions);
  for(const run of trace.runs){
   const taskIds=new Set(observations.filter(item=>item.conversationId===run.conversationId&&item.submissionIds?.includes(run.submissionId)).map(item=>`task:${item.taskId}`));
   for(const span of trace.spans)if(span.runId&&taskIds.has(span.runId)){span.runId=run.id;span.rootRunId=run.rootRunId;}
  }
  const modelTasks=new Set(trace.spans.filter(span=>span.kind==='model').map(span=>span.nativeTaskId));
  for(const taskId of modelTasks){
   const attempts=[...new Set(observations.filter(item=>item.taskId===taskId&&item.attempt!==undefined).map(item=>item.attempt!))];
   const responses=trace.spans.filter(span=>span.kind==='model'&&span.nativeTaskId===taskId);
   // Only a complete one-to-one native observation sequence is attributable.
   if(attempts.length===responses.length)responses.forEach((span,index)=>{span.attempt=attempts[index];});
  }
  const attach=(span:TraceSpan,taskId?:string)=>{
   const task=taskId?trace.spans.find(item=>item.id===`task:${taskId}`):undefined;
   if(task){span.runId=task.runId;span.rootRunId=task.rootRunId;trace.links.push({from:task.id,to:span.id,kind:'references'});}
   trace.spans.push(span);
  };
  for(const event of events.filter(event=>event.type.startsWith('context.')||event.type.startsWith('memory.'))){
   const data=event.data as {conversationId?:string;taskId?:string;nativeTaskId?:string};
   const taskId=data.nativeTaskId??data.taskId;
   attach({id:`event:${event.id}`,kind:event.type.startsWith('context.')?'context':'memory',name:event.type,status:'observed',conversationId:data.conversationId??session.conversationId,startedAt:Date.parse(event.createdAt),usage:null,...(taskId?{nativeTaskId:taskId}:{})},taskId);
  }
  for(const job of api.jobs(session.projectId).filter(job=>job.sessionId===session.id))attach({id:`job:${job.id}`,kind:'job',name:job.id,status:job.status,conversationId:job.spec.nativeContext?.conversationId??session.conversationId,startedAt:Date.parse(job.createdAt),...(job.finishedAt?{endedAt:Date.parse(job.finishedAt),durationMs:Date.parse(job.finishedAt)-Date.parse(job.createdAt)}:{}),usage:null},job.spec.nativeContext?.toolTaskId);
  for(const approval of api.approvals(session.projectId).filter(approval=>approval.sessionId===session.id))attach({id:`approval:${approval.id}`,kind:'approval',name:approval.id,status:approval.status,conversationId:approval.operation.nativeContext?.conversationId??session.conversationId,startedAt:Date.parse(approval.createdAt),...(approval.resolvedAt?{endedAt:Date.parse(approval.resolvedAt),durationMs:Date.parse(approval.resolvedAt)-Date.parse(approval.createdAt)}:{}),usage:null},approval.operation.nativeContext?.toolTaskId);
  for(const artifact of registry.listArtifacts(session.projectId)){
   const context=artifact.provenance.registrationContext as {conversationId:string;toolTaskId:string}|undefined;
   const job=artifact.jobId?trace.spans.find(item=>item.id===`job:${artifact.jobId}`):undefined;
   if(!job&&!trace.spans.some(item=>item.nativeTaskId===context?.toolTaskId))continue;
   const span:TraceSpan={id:`artifact:${artifact.id}`,kind:'artifact',name:artifact.name,status:artifact.validation,conversationId:context?.conversationId??job!.conversationId,usage:null};
   attach(span,context?.toolTaskId);
   if(job){span.runId=job.runId;span.rootRunId=job.rootRunId;trace.links.push({from:job.id,to:span.id,kind:'produces'});}
  }
  if(request.query.format==='csv')return reply.header('content-disposition','attachment; filename="trace.csv"').type('text/csv; charset=utf-8').send(traceCsv(trace));
  return reply.header('content-disposition','inline; filename="trace.json"').send(trace);
 });
}
