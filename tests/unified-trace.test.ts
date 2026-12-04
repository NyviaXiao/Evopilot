import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxProvider, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import type { AgentServices } from '../contracts/index.ts';
import { createAgentRuntime } from '../agent/runtime.ts';
import { traceUsage, sumTraceUsage, type TraceSubmission } from '../agent/trace.ts';
import { traceCsv } from '../server/trace.ts';
import { createDependencies } from '../server/bootstrap.ts';
import { createApp } from '../server/app.ts';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createModelConfiguration } from '../server/model-configuration.ts';

test('native trace deduplicates replayed Code Mode receipts and retains actual Usage after reopen',async()=>{
 const dataDir=await mkdtemp(join(tmpdir(),'evopilot-unified-trace-'));
 const faux=fauxProvider();const models=createModels();models.setProvider(faux.provider);
 const usage={input:12,output:7,cacheRead:4,cacheWrite:2,totalTokens:25,cost:{input:0.1,output:0.2,cacheRead:0.01,cacheWrite:0.02,total:0.33,totalFromProvider:true}};
 faux.setResponses([
  {...fauxAssistantMessage(fauxToolCall('codemode',{code:'const a=await tools.search_papers({query:"secret-token-fixture"}); await tools.wait_job({jobId:"fixture"}); return a;'}),{stopReason:'toolUse'}),usage},
  {...fauxAssistantMessage('Done'),usage},
 ]);
 const identities:TraceSubmission[]=[];let searches=0;let completed=false;
 let parked!:()=>void;const waiting=new Promise<void>(resolve=>{parked=resolve;});
 const services:AgentServices={workspace:()=>dataDir,inspectDataset:async()=>({}),inspectEnvironment:async()=>({}),
  submitJob:async()=>{throw new Error('unused');},getJob:id=>{parked();return {id,projectId:'p',sessionId:'s',status:completed?'succeeded':'running',spec:{projectId:'p',command:'fixture',args:[],cpus:1,idempotencyKey:id},createdAt:new Date(0).toISOString(),logPath:'',receiptPath:''};},getJobLogs:async()=>'',cancelJob:async()=>{throw new Error('unused');},listArtifacts:()=>[],inspectArtifact:async()=>({}),validateResult:async()=>({}),searchPapers:async()=>{searches++;return {privateMemory:'PRIVATE-MEMORY-FIXTURE'};},readPaper:async()=>({}),
  emit:(_p,_s,type,data)=>{if(type==='trace.submission')identities.push(data as TraceSubmission);},
 };
 const options={dataDir,services,models,model:{provider:faux.provider.id,modelId:faux.models[0].id}};
 let first:ReturnType<typeof createAgentRuntime>|undefined;let resumed:ReturnType<typeof createAgentRuntime>|undefined;
 try{
  first=createAgentRuntime(options);const conversationId=await first.openSession({projectId:'p',sessionId:'s'});
  const pending=first.runAgent({projectId:'p',sessionId:'s',conversationId,prompt:'PROMPT-SECRET-FIXTURE',requestId:'request-stable'}).then(()=>({status:'done'}),error=>({status:'closed',error}));
  await Promise.race([waiting,new Promise<never>((_,reject)=>setTimeout(()=>reject(new Error('native nested wait did not park')),5000).unref())]);
  await first.close();first=undefined;await pending;
  resumed=createAgentRuntime({...options,sessions:[{projectId:'p',sessionId:'s',conversationId}]});await resumed.start();completed=true;await resumed.signalJobComplete('fixture');
  await resumed.runAgent({projectId:'p',sessionId:'s',conversationId,prompt:'PROMPT-SECRET-FIXTURE',requestId:'request-stable'});
  const trace=await resumed.trace(conversationId,identities);const again=await resumed.trace(conversationId,identities);
  assert.equal(searches,1);assert.equal(trace.runs.length,1);assert.equal(trace.runs[0].requestId,'request-stable');
  const nativeUsage=(await resumed.history(conversationId,{limit:100})).items.flatMap(entry=>entry.model??[]).filter(message=>message.role==='assistant').map(message=>traceUsage(message.usage));
  assert.equal(trace.summary.modelCalls,2);assert.ok(trace.summary.usage!.totalTokens>0);assert.deepEqual(trace.summary.usage,sumTraceUsage(nativeUsage));
  assert.equal(trace.summary.usage?.cost,null);assert.equal(trace.summary.usage?.costSource,'unknown');
  assert.deepEqual(again.summary,trace.summary);assert.equal(new Set(trace.spans.map(span=>span.id)).size,trace.spans.length);
  const nested=trace.spans.find(span=>span.name==='search_papers');const codemode=trace.spans.find(span=>span.name==='codemode');assert.equal(nested?.parentId,codemode?.id);
  assert.ok(trace.spans.filter(span=>span.kind==='model').every(span=>span.runId===trace.runs[0].id));
  assert.ok(trace.spans.filter(span=>span.kind==='tool').every(span=>span.startedAt!==undefined&&span.endedAt!==undefined));
  const exported=JSON.stringify(trace)+traceCsv(trace);for(const secret of ['PROMPT-SECRET-FIXTURE','secret-token-fixture','PRIVATE-MEMORY-FIXTURE'])assert.ok(!exported.includes(secret));
 }finally{if(first)await first.close();if(resumed)await resumed.close();await rm(dataDir,{recursive:true});}
});

test('Usage preserves cache buckets and distinguishes billed cost from unknown zero catalog placeholders',()=>{
 const usage={input:12,output:7,cacheRead:4,cacheWrite:2,totalTokens:25,cost:{input:0.1,output:0.2,cacheRead:0.01,cacheWrite:0.02,total:0.33,totalFromProvider:true}};
 assert.deepEqual(sumTraceUsage([traceUsage(usage),traceUsage(usage)]),{input:24,output:14,cacheRead:8,cacheWrite:4,totalTokens:50,cost:0.66,costSource:'provider'});
 assert.equal(traceUsage({...usage,cost:{...usage.cost,total:0,totalFromProvider:false}})?.cost,null);
 assert.equal(traceUsage({...usage,cost:{...usage.cost,total:0,totalFromProvider:true}})?.cost,0);
});

test('authenticated trace export links native background children and omits private event payloads',async()=>{
 const dataDir=await mkdtemp(join(tmpdir(),'evopilot-trace-api-'));
 const faux=fauxProvider();const models=createModels();models.setProvider(faux.provider);
 const answer=JSON.stringify({findings:['completed'],evidence_refs:[],recommendations:[],uncertainties:[]});
 faux.setResponses([fauxAssistantMessage(fauxToolCall('subagent',{profile:'literature',task:'child-trace-fixture',mode:'background',contextMode:'fresh'}),{stopReason:'toolUse'}),fauxAssistantMessage(answer),fauxAssistantMessage(answer)]);
 const context=await createDependencies({dataDir,apiToken:'trace-fixture',models,model:{provider:faux.provider.id,modelId:faux.models[0].id},allowHostExecution:false});
 const app=createApp(context.dependencies);const headers={authorization:'Bearer trace-fixture'};
 try{
  const project=context.registry.createProject('trace');const session=context.registry.createSession(project.id,'trace');
  const conversationId=await context.runtime.openSession({projectId:project.id,sessionId:session.id});context.registry.setSessionConversationId(session.id,conversationId);
  await context.runtime.runAgent({projectId:project.id,sessionId:session.id,conversationId,prompt:'parent-trace-fixture',requestId:'parent-request'});
  const children=await context.runtime.listSubagents(conversationId);assert.equal(children.length,1);await context.runtime.waitSubagents(conversationId,children.map(child=>child.conversationId));
  context.registry.appendEvent(project.id,session.id,'memory.searched',{content:'PRIVATE-MEMORY-EVENT',environment:{API_KEY:'API-KEY-FIXTURE'}});
  const url=`/api/sessions/${session.id}/unified-trace`;
  assert.equal((await app.inject({url})).statusCode,401);
  const response=await app.inject({url,headers});assert.equal(response.statusCode,200);
  const trace=response.json() as Awaited<ReturnType<typeof context.runtime.trace>>;
  assert.equal(trace.runs.length,2);const parent=trace.runs.find(run=>run.requestId==='parent-request')!;const child=trace.runs.find(run=>run.conversationId===children[0].conversationId)!;
  assert.equal(child.rootRunId,parent.id);assert.ok(trace.links.some(link=>link.to===child.id&&link.kind==='delegates'));
  assert.equal(trace.spans.find(span=>span.id===child.id)?.parentId,undefined);
  assert.ok(trace.spans.filter(span=>span.kind==='model').every(span=>span.rootRunId===parent.id));
  assert.equal(trace.spans.find(span=>span.name==='memory.searched')?.runId,undefined);
  const csv=await app.inject({url:url+'?format=csv',headers});assert.equal(csv.statusCode,200);assert.match(csv.headers['content-type']!,/text\/csv/);
  for(const secret of ['parent-trace-fixture','child-trace-fixture','PRIVATE-MEMORY-EVENT','API-KEY-FIXTURE'])assert.ok(!(response.body+csv.body).includes(secret));
  faux.appendResponses([fauxAssistantMessage(answer)]);
  const fork=await context.runtime.delegateSubagent({conversationId,profile:'literature',task:'Fork trace accounting',mode:'foreground',contextMode:'fork',requestId:'fork-accounting'});
  await context.runtime.waitSubagents(conversationId,[fork.conversationId]);
  const forked=await context.runtime.trace(conversationId);
  assert.ok(!forked.spans.some(span=>span.conversationId===fork.conversationId&&span.usageAttribution==='compaction_aggregate'),'fork UsageDoc must start fresh and never inherit parent model spend');
  const forkUsage=(await context.runtime.history(fork.conversationId,{limit:100})).items.filter(entry=>String(entry.conversationId)===fork.conversationId).flatMap(entry=>entry.model??[]).flatMap(message=>message.role==='assistant'?[message.usage.totalTokens]:[]).reduce((sum,value)=>sum+value,0);
  assert.equal(forked.summary.usage!.totalTokens-trace.summary.usage!.totalTokens,forkUsage);
 }finally{await app.close();await context.close();await rm(dataDir,{recursive:true});}
});

test('local HTTP provider drives native Code Mode and foreground child with measured response Usage',async()=>{
 const dataDir=await mkdtemp(join(tmpdir(),'evopilot-trace-http-'));let requests=0;let fail=false;let summaryRequests=0;let streamedResponseEnded=false;let sawLivePartial=false;let continuedWithSummary=false;
 const server=createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);requests++;
  assert.equal(req.headers.authorization,'Bearer local-fixture-only');
  if(fail){res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:'PRIVATE-HTTP-ERROR-FIXTURE?api_key=secret-value'}}));return;}
  const child=body.messages.some((message:{role:string;content:unknown})=>message.role==='user'&&message.content==='CHILD_HTTP_FIXTURE');
  const summary=body.messages.some((message:{role:string;content:unknown})=>message.role==='system'&&JSON.stringify(message.content).includes('context summarization assistant'));
  if(summary){summaryRequests++;assert.match(JSON.stringify(body.messages),/COMPACT_EARLIER_/);}
  if(JSON.stringify(body.messages).includes('CONTINUE_AFTER_MANUAL_COMPACT'))continuedWithSummary=JSON.stringify(body.messages).includes('HTTP native compacted summary.');
  const tool= requests===1;
  const content=summary?'HTTP native compacted summary.':child?JSON.stringify({findings:['checked'],evidence_refs:[],recommendations:[],uncertainties:[]}):'HTTP fixture complete';
  const delta=tool?{role:'assistant',tool_calls:[{index:0,id:'http_codemode',type:'function',function:{name:'codemode',arguments:JSON.stringify({code:'return await tools.subagent({profile:"literature", task:"CHILD_HTTP_FIXTURE", mode:"foreground", contextMode:"fresh"});'})}}]}:{role:'assistant',content};
  res.writeHead(200,{'content-type':'text/event-stream'});
  res.write(`data: ${JSON.stringify({id:`http-${requests}`,object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:null}]})}\n\n`);
  if(!tool&&!child&&!summary){
   await new Promise(resolve=>setTimeout(resolve,300));
   res.write(`data: ${JSON.stringify({id:`http-${requests}`,object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:{content:' · streamed suffix'},finish_reason:null}]})}\n\n`);
   streamedResponseEnded=true;
  }
  res.end(`data: ${JSON.stringify({id:`http-${requests}`,object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:{},finish_reason:tool?'tool_calls':'stop'}],usage:{prompt_tokens:12,completion_tokens:8,total_tokens:20}})}\n\ndata: [DONE]\n\n`);
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const prior=process.env.EVOPILOT_TRACE_HTTP_KEY;process.env.EVOPILOT_TRACE_HTTP_KEY='local-fixture-only';
 const modelConfig=createModelConfiguration({model:{provider:'openai-compatible',modelId:'fixture',baseURL:`http://127.0.0.1:${(server.address() as {port:number}).port}/v1`,keyEnv:'EVOPILOT_TRACE_HTTP_KEY',contextWindow:128000,maxTokens:1024,tools:true,reasoning:false,input:['text'],maxRetries:0}});
 let context:Awaited<ReturnType<typeof createDependencies>>|undefined;
 try{
  context=await createDependencies({dataDir,apiToken:'fixture',models:modelConfig.models,model:modelConfig.model,allowHostExecution:false});
  const project=context.registry.createProject('HTTP trace');const session=context.registry.createSession(project.id,'HTTP trace');
  const conversationId=await context.runtime.openSession({projectId:project.id,sessionId:session.id});context.registry.setSessionConversationId(session.id,conversationId);
  await context.runtime.runAgent({projectId:project.id,sessionId:session.id,conversationId,prompt:'Run the delegated HTTP fixture',requestId:'http-request',onEvent:event=>{if(event.type==='agent.partial'&&(event.data as {content:string}).content.includes('HTTP fixture complete')&&!streamedResponseEnded)sawLivePartial=true;}});
  assert.ok(sawLivePartial,'native partial must arrive before the HTTP response finishes');
  assert.ok(!context.registry.listEvents(project.id).some(event=>event.type==='agent.partial'),'partial text must not be persisted as a Registry trace');
  const app=createApp(context.dependencies);
  try{
   const response=await app.inject({url:`/api/sessions/${session.id}/unified-trace`,headers:{authorization:'Bearer fixture'}});assert.equal(response.statusCode,200);
   const trace=response.json() as Awaited<ReturnType<typeof context.runtime.trace>>;
   assert.equal(requests,3);assert.equal(trace.summary.modelCalls,3);assert.equal(trace.summary.usage?.totalTokens,60);assert.equal(trace.summary.usage?.input,36);assert.equal(trace.summary.usage?.output,24);
   assert.equal(trace.summary.usage?.cost,null);assert.equal(trace.runs.length,2);
   const parent=trace.runs.find(run=>run.requestId==='http-request')!;assert.ok(trace.spans.filter(span=>span.kind==='model').every(span=>span.rootRunId===parent.id));
   assert.ok(trace.spans.filter(span=>span.kind==='model').every(span=>span.attempt===1&&span.durationMs!==undefined));
   const nested=trace.spans.find(span=>span.name==='subagent')!;assert.equal(trace.spans.find(span=>span.id===nested.parentId)?.name,'codemode');
   fail=true;await assert.rejects(context.runtime.runAgent({projectId:project.id,sessionId:session.id,conversationId,prompt:'PRIVATE-FAILED-PROMPT',requestId:'http-failed'}),/without an answer/);
   fail=false;await context.runtime.runAgent({projectId:project.id,sessionId:session.id,conversationId,prompt:'next request',requestId:'http-next'});
   const afterFailure=await app.inject({url:`/api/sessions/${session.id}/unified-trace`,headers:{authorization:'Bearer fixture'}});
   const failedTrace=afterFailure.json() as typeof trace;const failedRun=failedTrace.runs.find(run=>run.requestId==='http-failed')!;
   assert.equal(failedRun.status,'unanswered');
   const failedModels=failedTrace.spans.filter(span=>span.kind==='model'&&span.runId===failedRun.id);assert.equal(failedModels.length,1);assert.equal(failedModels[0].error?.category,'model_error');assert.equal(failedModels[0].error?.code,'error');assert.equal(failedModels[0].error?.httpStatus,400);
   assert.ok(!afterFailure.body.includes('PRIVATE-HTTP-ERROR-FIXTURE'));assert.ok(!afterFailure.body.includes('secret-value'));assert.ok(!afterFailure.body.includes('PRIVATE-FAILED-PROMPT'));
   await context.runtime.runAgent({projectId:project.id,sessionId:session.id,conversationId,prompt:'COMPACT_EARLIER_'+ 'A'.repeat(90000),requestId:'compact-earlier'});
   await context.runtime.runAgent({projectId:project.id,sessionId:session.id,conversationId,prompt:'COMPACT_RECENT_'+ 'B'.repeat(90000),requestId:'compact-recent'});
   await context.runtime.contextControl({conversationId,action:'compact'});
   const deadline=Date.now()+5000;
   while(!(await context.runtime.history(conversationId,{limit:100})).items.some(entry=>entry.kind==='pi.compaction')){
    if(Date.now()>deadline)throw new Error('Native manual compaction did not place its summary');
    await new Promise(resolve=>setTimeout(resolve,10));
   }
   await context.runtime.runAgent({projectId:project.id,sessionId:session.id,conversationId,prompt:'CONTINUE_AFTER_MANUAL_COMPACT',requestId:'compact-continue'});
   assert.equal(summaryRequests,1);assert.ok(continuedWithSummary,'continued native request must include the HTTP-generated compaction summary');
   assert.ok(context.registry.listEvents(project.id).some(event=>event.type==='context.compacting'&&(event.data as {reason:string}).reason==='manual'));
   const withCompaction=await context.runtime.trace(conversationId);
   const compactUsage=withCompaction.spans.filter(span=>span.usageAttribution==='compaction_aggregate');
   assert.equal(compactUsage.length,1);assert.equal(compactUsage[0].usage?.totalTokens,20);assert.equal(compactUsage[0].runId,undefined);assert.equal(compactUsage[0].rootRunId,undefined);
   assert.equal(withCompaction.summary.unattributedModelUsage?.totalTokens,20);
   const entryTokens=withCompaction.spans.filter(span=>span.kind==='model'&&!span.usageAttribution).reduce((total,span)=>total+(span.usage?.totalTokens??0),0);
   assert.equal(withCompaction.summary.usage?.totalTokens,entryTokens+20);
   await context.close();
   context=await createDependencies({dataDir,apiToken:'fixture',models:modelConfig.models,model:modelConfig.model,allowHostExecution:false});await context.runtime.start();
   const recovered=await context.runtime.trace(conversationId);
   assert.deepEqual(recovered.summary,withCompaction.summary);assert.deepEqual(recovered.spans.filter(span=>span.usageAttribution),compactUsage);
   assert.equal(summaryRequests,1,'reopening and re-reading must not re-run or double-count compaction');
  }finally{await app.close();}
 }finally{
  if(context)await context.close();if(prior===undefined)delete process.env.EVOPILOT_TRACE_HTTP_KEY;else process.env.EVOPILOT_TRACE_HTTP_KEY=prior;
  server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));await rm(dataDir,{recursive:true});
 }
});
