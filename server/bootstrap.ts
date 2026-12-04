import {resolve} from 'node:path';
import type {AgentServices} from '../contracts/index.ts';
import {Registry} from '../scientific/registry.ts';
import {ExecutionService} from '../execution/service.ts';
import {createScientificServices} from '../scientific/services.ts';
import {createAgentRuntime} from '../agent/runtime.ts';
import type {Models} from '@earendil-works/pi-ai';
import type {AppDependencies} from './app.ts';
import {loadAppConfiguration,type AppConfiguration} from './configuration.ts';
import {openMemoryStore} from '../agent/memory.ts';
import {createExecutionEnv} from '../execution/environment.ts';
import {AssistantEntry,UserEntry,type JsonObject,type Cursor} from '@earendil-works/pi-durable';
import {publicJob,publicApproval} from './projection.ts';
import {createMemoryStoreOptions} from './memory-configuration.ts';
import {createModelConfiguration} from './model-configuration.ts';

export interface BootstrapOptions {
 dataDir?:string;
 apiToken?:string;
 allowHostExecution?:boolean;
 model?:{provider:string;modelId:string}|null;
 models?:Models;
 execution?:AppConfiguration['execution'];
}
export async function createDependencies(options:BootstrapOptions={}) {
 const configuration=await loadAppConfiguration(process.env.EVOPILOT_CONFIG);
 const memoryOptions=createMemoryStoreOptions(configuration);
 const apiToken=options.apiToken??process.env.EVOPILOT_API_TOKEN;
 if(!apiToken)throw new Error('Set EVOPILOT_API_TOKEN in .env before starting the local server.');
 const dataDir=resolve(options.dataDir??process.env.EVOPILOT_DATA_DIR??'workspace');
 const allowHostExecution=options.allowHostExecution??process.env.EVOPILOT_ALLOW_HOST_EXECUTION==='true';
 const executionOptions=options.execution??configuration.execution??{mode:allowHostExecution?'trusted-dedicated' as const:'disabled' as const,sharedReadOnlyRoots:[]};
 const registry=new Registry(dataDir);
 const execution=new ExecutionService(registry,async event=>{
  const job=execution.get((event.data as {jobId:string}).jobId);
  try {
   await services.registerJobOutputs(job);
  } catch(error) {
   registry.appendEvent(job.projectId,job.sessionId,'artifact.validation_failed',{jobId:job.id,outputs:job.spec.outputs,error:error instanceof Error?error.message:String(error),scientificConclusion:'not_assessed'});
  }
  await runtime.signalJobComplete(job.id);
 },{...executionOptions,dockerImage:executionOptions.image??process.env.EVOPILOT_EXECUTION_IMAGE});
 const services=createScientificServices(registry,execution,{sharedReadOnlyRoots:executionOptions.sharedReadOnlyRoots,requireOsReadonly:executionOptions.mode!=='docker'});
 const protectedServices:AgentServices & {listJobs:typeof services.listJobs}={...services,getJob:id=>publicJob(services.getJob(id)),listJobs:id=>services.listJobs(id).map(publicJob),cancelJob:async(id,approvalId)=>publicJob(await services.cancelJob(id,approvalId)),async submitJob(spec){
  if(executionOptions.mode==='disabled')throw Object.assign(new Error('Scientific execution is disabled. Configure a controlled backend before execution.'),{statusCode:403});
  return publicJob(await services.submitJob(spec));
 }};
 const selectedModel=options.model===null?null:options.model??(process.env.EVOPILOT_PROVIDER&&process.env.EVOPILOT_MODEL?{...(configuration.model?.provider===process.env.EVOPILOT_PROVIDER&&configuration.model.modelId===process.env.EVOPILOT_MODEL?configuration.model:{}),provider:process.env.EVOPILOT_PROVIDER,modelId:process.env.EVOPILOT_MODEL}:configuration.model);
 const configured=options.models?{model:selectedModel??undefined,models:options.models}:createModelConfiguration(configuration,selectedModel);
 const {model,models}=configured;
 const sessions=registry.listProjects().flatMap(project=>registry.listSessions(project.id)).filter(session=>session.conversationId!==undefined).map(session=>({projectId:session.projectId,sessionId:session.id,conversationId:session.conversationId!}));
 const runtime=createAgentRuntime({dataDir:resolve(dataDir,'agent'),services:protectedServices,registerArtifact:services.registerArtifact,allowHostExecution:executionOptions.mode!=='disabled',model,models,sessions,researchState:projectId=>registry.getResearchState(projectId),listJobs:projectId=>registry.listJobs(projectId),resourceCatalog:{datasets:projectId=>registry.listDatasets(projectId),evidence:projectId=>registry.listEvidence(projectId)},contextReserveTokens:configuration.contextReserveTokens,maxConcurrentSubagents:configuration.maxConcurrentSubagents,subagentProfiles:configuration.subagentProfiles,memoryOptions,pythonReplMode:executionOptions.mode,executionEnv:cwd=>createExecutionEnv({cwd,mode:executionOptions.mode,sharedReadOnlyRoots:executionOptions.sharedReadOnlyRoots,dockerImage:executionOptions.image??process.env.EVOPILOT_EXECUTION_IMAGE}),approvals:{createApprovalRequest:async input=>registry.createApprovalRequest({...input,operation:input.operation.command==='evopilot.cancel_job'?input.operation:await execution.prepareApprovalOperation(input.operation)}),getApprovalRequest:id=>registry.getApprovalRequest(id)}});
 const dependencies:AppDependencies={apiToken,registry,services:protectedServices,agent:runtime,trace:{trace:(id,submissions)=>runtime.trace(id,submissions),jobs:id=>protectedServices.listJobs(id),approvals:id=>registry.listApprovalRequests(id)},deep:{
  approvals:projectId=>registry.listApprovalRequests(projectId).map(publicApproval),
  async resolveApproval(projectId,id,decision){const approval=registry.getApprovalRequest(id);if(!approval)throw Object.assign(new Error('Approval not found'),{statusCode:404});if(approval.projectId!==projectId)throw Object.assign(new Error('Approval belongs to another project'),{statusCode:403});const result=registry.resolveApprovalRequest(id,decision);await runtime.signalApprovalResolved(id);return publicApproval(result);},
  profiles:()=>runtime.getProfiles(),subagents:conversationId=>runtime.listSubagents(conversationId),
  subagent:(conversationId,childConversationId,action)=>{
   if(action==='wait')return runtime.waitSubagents(conversationId,[childConversationId]).then(items=>items[0]);
   if(action==='cancel')return runtime.cancelSubagent(conversationId,childConversationId);
   if(action==='collect')return runtime.collectSubagent(conversationId,childConversationId);
   return runtime.getSubagent(conversationId,childConversationId);
  },
  context:async(projectId,conversationId)=>conversationId?runtime.getContext(conversationId):{state:registry.getResearchState(projectId),budget:null,reason:'Native conversation has not started'},
  async searchMemory(projectId,query){const store=await openMemoryStore(services.workspace(projectId),memoryOptions);try{return await store.search(query);}finally{await store.close();}},
  async memoryItem(projectId,id){const store=await openMemoryStore(services.workspace(projectId),memoryOptions);try{const item=await store.get(id);if(!item)throw Object.assign(new Error('Memory item not found'),{statusCode:404});return item;}finally{await store.close();}},
  async updateMemory(projectId,id,content){const store=await openMemoryStore(services.workspace(projectId),memoryOptions);try{if(content===null)await store.delete(id);else if(await store.get(id))await store.update({id,content,source:{origin:'owner'}});else await store.upsert({id,content,source:{origin:'owner'}});}finally{await store.close();}services.emit(projectId,undefined,'memory.updated',{id,deleted:content===null});},
  researchState:id=>runtime.getResearchState(id),updateResearchState:async(id,state)=>{await runtime.updateResearchState(id,state as JsonObject);return runtime.getResearchState(id);},
  resources:(projectId,ref,offset,limit)=>runtime.readResource(projectId,ref,offset,limit),
  async history(id,cursor){
   let nativeCursor:Cursor|undefined;
   if(cursor){
    try{nativeCursor=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8')) as Cursor;}
    catch(error){if(error instanceof SyntaxError)throw Object.assign(new Error('Invalid history cursor'),{statusCode:400});throw error;}
    if(!nativeCursor||typeof nativeCursor!=='object'||Array.isArray(nativeCursor))throw Object.assign(new Error('Invalid history cursor'),{statusCode:400});
   }
   const page=await runtime.history(id,{limit:100,cursor:nativeCursor});
   return {messages:page.items.filter(entry=>UserEntry.is(entry)||AssistantEntry.is(entry)).reverse().map(entry=>({role:UserEntry.is(entry)?'user':'assistant',nativeEntryId:String(entry.id),content:(entry.model??[]).map(message=>{if(!('content' in message))return '';const value=message.content;return typeof value==='string'?value:Array.isArray(value)?value.filter(block=>block.type==='text').map(block=>'text' in block?block.text:'').join(''):'';}).join('')})).filter(message=>message.content.trim()),nextCursor:page.nextCursor?Buffer.from(JSON.stringify(page.nextCursor)).toString('base64url'):undefined};
  },
  delegate:(conversationId,input)=>runtime.delegateSubagent({conversationId,...input})
 }};
 await runtime.start();
 execution.reconcile();
 return {dependencies,registry,execution,services,runtime,async close(){await execution.close();await runtime.close();registry.close();}};
}
