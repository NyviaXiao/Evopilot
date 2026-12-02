import {createHash} from 'node:crypto';
import {createReadStream,existsSync,readFileSync} from 'node:fs';
import {basename,resolve} from 'node:path';
import type {AgentServices,Job,ExecutionSpec} from '../contracts/index.ts';
import type {Registry} from './registry.ts';
import {assertReadOnlyFile,resolveExecutionInputPath,resolveWorkspacePath} from './workspace.ts';
import {datasetCompanionPaths} from './datasets.ts';
import {inspectDataset,inspectEnvironment,validateResult} from './inspectors.ts';
import {searchPapers,readPaper} from './literature.ts';

export async function hashFile(path:string) {
 const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex');
}
interface Executor {submit(spec:ExecutionSpec):Promise<Job>;get(id:string):Job;logs(id:string):Promise<string>;cancel(id:string,approvalId?:string):Promise<Job>}
export interface ScientificServiceOptions {sharedReadOnlyRoots?:readonly string[];requireOsReadonly?:boolean}
export function createScientificServices(registry:Registry,execution:Executor,options:ScientificServiceOptions={}) {
 const services: AgentServices & {listJobs(projectId:string):Job[];registerArtifact(projectId:string,path:string,job?:Job,nativeContext?:ExecutionSpec['nativeContext']):Promise<ReturnType<Registry['addArtifact']>>;registerJobOutputs(job:Job):Promise<void>}={
  workspace:projectId=>registry.getProject(projectId).workspace,
  async inspectDataset(projectId,path) {
   const workspace=services.workspace(projectId);const controlled=resolveExecutionInputPath(workspace,resolve(workspace,path),options.sharedReadOnlyRoots??[],options.requireOsReadonly??true);
   if(options.requireOsReadonly!==false&&!isWorkspacePath(workspace,controlled))for(const companion of datasetCompanionPaths(controlled))assertReadOnlyFile(companion);
   const metadata=await inspectDataset(controlled);
   const version=`sha256:${await hashDatasetFiles(controlled)}`;
   const existing=registry.listDatasets(projectId).find(d=>d.path===controlled&&d.version===version);
   return existing??registry.addDataset({projectId,path:controlled,name:basename(controlled),version,metadata});
  },
  inspectEnvironment,
  submitJob:spec=>execution.submit(spec),getJob:id=>execution.get(id),getJobLogs:id=>execution.logs(id),cancelJob:(id,approvalId)=>execution.cancel(id,approvalId),listJobs:projectId=>registry.listJobs(projectId),
  listArtifacts:projectId=>registry.listArtifacts(projectId),
  async inspectArtifact(id) {
   const artifact=registry.getArtifact(id); const controlled=resolveWorkspacePath(services.workspace(artifact.projectId),artifact.path);
   return {...artifact,currentHashMatches:await hashFile(controlled)===artifact.sha256,inspection:await inspectDataset(controlled)};
  },
  validateResult:(projectId,path)=>validateResult(resolveWorkspacePath(services.workspace(projectId),path)),
  async searchPapers(projectId,query) {
   return Promise.all((await searchPapers(query)).map(async paper=>{
    const existing=registry.listEvidence(projectId).find(e=>e.sourceId===paper.sourceId);
    const metadata=Object.fromEntries(Object.entries({journal:paper.journal,volume:paper.volume,issue:paper.issue,pages:paper.pages,publicationType:paper.publicationType,pmid:paper.pmid,pmcid:paper.pmcid,isOpenAccess:paper.isOpenAccess}).filter(([,value])=>value!==undefined));
    return existing??registry.addEvidence({...paper,projectId,metadata});
   }));
  },
  readPaper:(_projectId,id,selection)=>readPaper(id,undefined,selection),
  emit:(projectId,sessionId,type,data)=>{registry.appendEvent(projectId,sessionId,type,data);},
  async registerArtifact(projectId,path,job,nativeContext?:ExecutionSpec['nativeContext']) {
   const controlled=resolveWorkspacePath(services.workspace(projectId),path); const sha256=await hashFile(controlled);const validation=await validateResult(controlled);
   const existing=registry.listArtifacts(projectId).find(a=>a.path===controlled&&a.sha256===sha256&&a.jobId===job?.id);if(existing)return existing;
   const executionIdentity=job?.spec.executionIdentity;
   const receipt=job&&existsSync(job.receiptPath)?JSON.parse(readFileSync(job.receiptPath,'utf8')) as {identityStatus?:string}:undefined;
   const lineageComplete=Boolean(job&&executionIdentity&&receipt?.identityStatus==='verified');
   const codeHashes=Object.fromEntries((executionIdentity?.scripts??[]).map(script=>[script.path,script.sha256]));
   let executionSpec:ExecutionSpec|undefined;
   if(job) {const {environment:_environment,approvalId:_approvalId,...publicSpec}=job.spec;executionSpec=publicSpec;}
   const imageId=executionIdentity?.command.path.match(/^docker-image:(sha256:[a-f0-9]{64}):/i)?.[1];
   const executionEnvironment=executionIdentity?{backend:imageId?'docker':'trusted-dedicated',...(imageId?{imageId}:{}),environmentHash:executionIdentity.environmentHash,environmentKeys:Object.keys(job?.spec.environment??{}).sort(),command:executionIdentity.command,resources:job?{cpus:job.spec.cpus,...(job.spec.memoryMb===undefined?{}:{memoryMb:job.spec.memoryMb})}:undefined,softwareVersions:'not_measured'}:undefined;
   const artifact=registry.addArtifact({projectId,jobId:job?.id,path:controlled,name:basename(controlled),sha256,validation:validation.valid?'file_integrity_passed':'failed',provenance:{jobId:job?.id,...(nativeContext?{registrationContext:nativeContext}:{}),inputs:executionIdentity?.inputs??[],codeHashes,executionIdentity,identityStatus:receipt?.identityStatus??'unavailable',lineageComplete,parameters:job?.spec.parameters??{},executionSpec,executionEnvironment,validation,scientificConclusion:'not_assessed',automaticReuse:Boolean(job&&lineageComplete&&validation.valid)}});
   services.emit(projectId,job?.sessionId,'artifact.created',artifact);return artifact;
  },
  async registerJobOutputs(job) {
   if(job.status!=='succeeded')return;
   for(const output of job.spec.outputs??[]) {
    const outputPath=resolve(job.spec.cwd??services.workspace(job.projectId),output);
    try { await services.registerArtifact(job.projectId,outputPath,job); }
    catch(error) {
     registry.appendEvent(job.projectId,job.sessionId,'artifact.validation_failed',{
      jobId:job.id,path:outputPath,error:error instanceof Error?error.message:String(error),scientificConclusion:'not_assessed',
     });
    }
   }
  }
 };
 return services;
}

async function hashDatasetFiles(path:string) {
 const files=datasetCompanionPaths(path);
 if(files.length===1)return hashFile(path);
 const hash=createHash('sha256');
 for(const file of files) {
  hash.update(basename(file).toLowerCase());hash.update('\0');hash.update(await hashFile(file));hash.update('\0');
 }
 return hash.digest('hex');
}

function isWorkspacePath(workspace:string,candidate:string) {
 try { resolveWorkspacePath(workspace,candidate);return true; }
 catch(error) {
  if(error instanceof Error&&error.message.startsWith('Path is outside workspace:'))return false;
  throw error;
 }
}
