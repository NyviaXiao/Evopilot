import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {basename,resolve} from 'node:path';
import type {AgentServices,Job,ExecutionSpec} from '../contracts/index.ts';
import type {Registry} from './registry.ts';
import {resolveWorkspacePath} from './workspace.ts';
import {inspectDataset,inspectEnvironment,validateResult} from './inspectors.ts';
import {searchPapers,readPaper} from './literature.ts';

export async function hashFile(path:string) {
 const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex');
}
interface Executor {submit(spec:ExecutionSpec):Promise<Job>;get(id:string):Job;logs(id:string):Promise<string>;cancel(id:string):Promise<Job>}
export function createScientificServices(registry:Registry,execution:Executor) {
 const services: AgentServices & {listJobs(projectId:string):Job[];registerArtifact(projectId:string,path:string,job?:Job):Promise<ReturnType<Registry['addArtifact']>>;registerJobOutputs(job:Job):Promise<void>}={
  workspace:projectId=>registry.getProject(projectId).workspace,
  async inspectDataset(projectId,path) {
   const controlled=resolveWorkspacePath(services.workspace(projectId),path);const metadata=await inspectDataset(controlled);
   const version=`sha256:${await hashDatasetFiles(controlled)}`;
   const existing=registry.listDatasets(projectId).find(d=>d.path===controlled&&d.version===version);
   return existing??registry.addDataset({projectId,path:controlled,name:basename(controlled),version,metadata});
  },
  inspectEnvironment,
  submitJob:spec=>execution.submit(spec),getJob:id=>execution.get(id),getJobLogs:id=>execution.logs(id),cancelJob:id=>execution.cancel(id),listJobs:projectId=>registry.listJobs(projectId),
  listArtifacts:projectId=>registry.listArtifacts(projectId),
  async inspectArtifact(id) {
   const artifact=registry.getArtifact(id); const controlled=resolveWorkspacePath(services.workspace(artifact.projectId),artifact.path);
   return {...artifact,currentHashMatches:await hashFile(controlled)===artifact.sha256,inspection:await inspectDataset(controlled)};
  },
  validateResult:(projectId,path)=>validateResult(resolveWorkspacePath(services.workspace(projectId),path)),
  async searchPapers(projectId,query) {
   return Promise.all((await searchPapers(query)).map(async paper=>{
    const existing=registry.listEvidence(projectId).find(e=>e.sourceId===paper.sourceId);
    return existing??registry.addEvidence({...paper,projectId});
   }));
  },
  readPaper:(_projectId,id)=>readPaper(id),
  emit:(projectId,sessionId,type,data)=>{registry.appendEvent(projectId,sessionId,type,data);},
  async registerArtifact(projectId,path,job) {
   const controlled=resolveWorkspacePath(services.workspace(projectId),path); const sha256=await hashFile(controlled);const validation=await validateResult(controlled);
   const existing=registry.listArtifacts(projectId).find(a=>a.path===controlled&&a.sha256===sha256&&a.jobId===job?.id);if(existing)return existing;
   const inputs=await Promise.all((job?.spec.inputs??[]).map(async input=>{
    const inputPath=resolveWorkspacePath(services.workspace(projectId),input);
    const info=await stat(inputPath);
    if(!info.isFile())return {path:inputPath,identity:'not_hashed_non_file',identityObservedAt:'artifact_registration'};
    return {path:inputPath,sha256:await hashDatasetFiles(inputPath),identityObservedAt:'artifact_registration'};
   }));
   const code:Record<string,string>={};
   if(job)for(const arg of job.spec.args.filter(a=>/\.(py|R|r|sh|js|mjs|ts)$/.test(a))) {
    const script=resolveWorkspacePath(services.workspace(projectId),resolve(job.spec.cwd??services.workspace(projectId),arg));code[script]=await hashFile(script);
   }
   const artifact=registry.addArtifact({projectId,jobId:job?.id,path:controlled,name:basename(controlled),sha256,validation:validation.valid?'file_integrity_passed':'failed',provenance:{jobId:job?.id,inputs,codeHashes:code,parameters:job?.spec.parameters??{},executionSpec:job?.spec,environment:await inspectEnvironment(),validation,scientificConclusion:'not_assessed',automaticReuse:false}});
   services.emit(projectId,job?.sessionId,'artifact.created',artifact);return artifact;
  },
  async registerJobOutputs(job) {
   if(job.status!=='succeeded')return;
   for(const output of job.spec.outputs??[])await services.registerArtifact(job.projectId,resolve(job.spec.cwd??services.workspace(job.projectId),output),job);
  }
 };
 return services;
}

async function hashDatasetFiles(path:string) {
 const files=/\.(bed|bim|fam)$/i.test(path)
  ? ['bed','bim','fam'].map(extension=>path.replace(/\.(bed|bim|fam)$/i,`.${extension}`))
  : [path];
 if(files.length===1)return hashFile(path);
 const hash=createHash('sha256');
 for(const file of files) {
  hash.update(basename(file).toLowerCase());hash.update('\0');hash.update(await hashFile(file));hash.update('\0');
 }
 return hash.digest('hex');
}
