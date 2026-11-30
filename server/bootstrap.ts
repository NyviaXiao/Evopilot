import {resolve} from 'node:path';
import type {AgentServices} from '../contracts/index.ts';
import {Registry} from '../scientific/registry.ts';
import {ExecutionService} from '../execution/service.ts';
import {createScientificServices} from '../scientific/services.ts';
import {createAgentRuntime} from '../agent/runtime.ts';
import type {AppDependencies} from './app.ts';

export interface BootstrapOptions {
 dataDir?:string;
 apiToken?:string;
 allowHostExecution?:boolean;
 model?:{provider:string;modelId:string}|null;
}
export async function createDependencies(options:BootstrapOptions={}) {
 const apiToken=options.apiToken??process.env.EVOPILOT_API_TOKEN;
 if(!apiToken)throw new Error('Set EVOPILOT_API_TOKEN in .env before starting the local server.');
 const dataDir=resolve(options.dataDir??process.env.EVOPILOT_DATA_DIR??'workspace');
 const allowHostExecution=options.allowHostExecution??process.env.EVOPILOT_ALLOW_HOST_EXECUTION==='true';
 const registry=new Registry(dataDir);
 const execution=new ExecutionService(registry,async event=>{
  const job=execution.get((event.data as {jobId:string}).jobId);
  try {
   await services.registerJobOutputs(job);
  } catch(error) {
   registry.appendEvent(job.projectId,job.sessionId,'artifact.validation_failed',{jobId:job.id,outputs:job.spec.outputs,error:error instanceof Error?error.message:String(error),scientificConclusion:'not_assessed'});
  }
  await runtime.signalJobComplete(job.id);
 });
 const services=createScientificServices(registry,execution);
 const protectedServices:AgentServices & {listJobs:typeof services.listJobs}={...services,async submitJob(spec){
  if(!allowHostExecution)throw Object.assign(new Error('Host execution is disabled. Enable EVOPILOT_ALLOW_HOST_EXECUTION only in a dedicated trusted execution environment.'),{statusCode:403});
  return services.submitJob(spec);
 }};
 const model=options.model===null?undefined:options.model??(process.env.EVOPILOT_PROVIDER&&process.env.EVOPILOT_MODEL?{provider:process.env.EVOPILOT_PROVIDER,modelId:process.env.EVOPILOT_MODEL}:undefined);
 const sessions=registry.listProjects().flatMap(project=>registry.listSessions(project.id)).filter(session=>session.conversationId!==undefined).map(session=>({projectId:session.projectId,sessionId:session.id,conversationId:session.conversationId!}));
 const runtime=createAgentRuntime({dataDir:resolve(dataDir,'agent'),services:protectedServices,allowHostExecution,model,sessions,researchState:projectId=>registry.getResearchState(projectId),listJobs:projectId=>registry.listJobs(projectId)});
 const dependencies:AppDependencies={apiToken,registry,services:protectedServices,agent:runtime};
 await runtime.start();
 execution.reconcile();
 return {dependencies,registry,execution,services,runtime,async close(){execution.close();await runtime.close();registry.close();}};
}
