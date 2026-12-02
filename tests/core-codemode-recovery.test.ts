import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createModels,fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai';
import type {AgentServices} from '../contracts/index.ts';
import {createAgentRuntime} from '../agent/runtime.ts';

test('native Code Mode replay reuses a committed nested result after restart',async()=>{
 const dataDir=await mkdtemp(join(tmpdir(),'evopilot-core-code-replay-'));
 const faux=fauxProvider();const models=createModels();models.setProvider(faux.provider);
 faux.setResponses([
  fauxAssistantMessage(fauxToolCall('codemode',{code:'const before=await tools.search_papers({query:"before-restart"}); const job=await tools.wait_job({jobId:"durable-fixture"}); const after=await tools.search_papers({query:"after-restart"}); return {before,job,after};'}),{stopReason:'toolUse'}),
  fauxAssistantMessage('Recovered nested operations completed.'),
 ]);
 const calls:string[]=[];
 let status:'running'|'succeeded'='running';
 let parked!:()=>void;const waiting=new Promise<void>(resolve=>{parked=resolve;});
 const services:AgentServices={
  workspace:()=>dataDir,inspectDataset:async()=>({}),inspectEnvironment:async()=>({}),
  submitJob:async()=>{throw new Error('Not used by this fixture');},
  getJob:id=>{parked();return {id,projectId:'project',sessionId:'session',status,spec:{projectId:'project',command:'fixture',args:[],cpus:1,idempotencyKey:id},createdAt:new Date(0).toISOString(),logPath:'',receiptPath:''};},
  getJobLogs:async()=>'',cancelJob:async()=>{throw new Error('Not used by this fixture');},
  listArtifacts:()=>[],inspectArtifact:async()=>({}),validateResult:async()=>({}),
  searchPapers:async(_projectId,query)=>{calls.push(query);return [{id:query,operationId:calls.length}];},
  readPaper:async()=>({}),emit:()=>{},
 };
 const options={dataDir,services,models,model:{provider:faux.provider.id,modelId:faux.models[0].id}};
 let first:ReturnType<typeof createAgentRuntime>|undefined;
 let resumed:ReturnType<typeof createAgentRuntime>|undefined;
 try {
  first=createAgentRuntime(options);
  const conversationId=await first.openSession({projectId:'project',sessionId:'session'});
  const pending=first.runAgent({projectId:'project',sessionId:'session',conversationId,prompt:'Perform the recoverable tool program.',requestId:'stable-code-replay'}).then(()=>({completed:true}),error=>({completed:false,error}));
  await Promise.race([waiting,new Promise<never>((_,reject)=>setTimeout(()=>reject(new Error('Code Mode did not reach its nested wait')),5000).unref())]);
  assert.deepEqual(calls,['before-restart']);
  await first.close();first=undefined;await pending;
  resumed=createAgentRuntime({...options,sessions:[{projectId:'project',sessionId:'session',conversationId}]});
  await resumed.start();
  status='succeeded';
  await resumed.signalJobComplete('durable-fixture');
  const result=await resumed.runAgent({projectId:'project',sessionId:'session',conversationId,prompt:'Perform the recoverable tool program.',requestId:'stable-code-replay'});
  assert.equal(result.answer,'Recovered nested operations completed.');
  assert.deepEqual(calls,['before-restart','after-restart'],'committed first operation must not run again');
  const transcript=JSON.stringify((await resumed.history(conversationId,{limit:30})).items);
  assert.ok(transcript.includes('before-restart')&&transcript.includes('after-restart'));
 }finally{if(first)await first.close();if(resumed)await resumed.close();await rm(dataDir,{recursive:true});}
});
