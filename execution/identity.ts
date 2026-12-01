import { createHash } from 'node:crypto';
import { constants, existsSync, realpathSync, statSync, accessSync } from 'node:fs';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import type { ExecutionIdentity, ExecutionSpec, Job } from '../contracts/index.ts';
import { datasetCompanionPaths } from '../scientific/datasets.ts';
import { assertReadOnlyFile, resolveExecutionInputPath } from '../scientific/workspace.ts';

const scriptExtensions = new Set(['.py','.r','.R','.sh','.bash','.js','.mjs','.cjs','.ts','.mts','.cts','.pl','.rb']);
const environmentKeys = ['PATH','PATHEXT','CONDA_PREFIX','VIRTUAL_ENV','PYTHONPATH','R_LIBS','R_LIBS_USER','LD_LIBRARY_PATH','DYLD_LIBRARY_PATH'];

export async function captureExecutionIdentity(spec: ExecutionSpec, cwd: string, workspace: string, sharedReadOnlyRoots: readonly string[] = [], dockerImageId?:string): Promise<ExecutionIdentity> {
 const inputPaths=(spec.inputs??[]).map((input)=>resolveExecutionInputPath(workspace,path.resolve(cwd,input),sharedReadOnlyRoots,!dockerImageId));
 const inputs=[];
 for(const inputPath of [...new Set(inputPaths)]) {
  const companions=[];
  for(const companion of datasetCompanionPaths(inputPath)) {
   const resolved=resolveExecutionInputPath(workspace,companion,sharedReadOnlyRoots,!dockerImageId);
   const info=statSync(resolved);
   if(!info.isFile())throw new Error(`Execution input is not a regular file: ${resolved}`);
   if(!isInside(workspace,resolved)&&!dockerImageId)assertReadOnlyFile(resolved);
   companions.push({path:resolved,sizeBytes:info.size,sha256:await hashFile(resolved)});
  }
  inputs.push({path:inputPath,companions});
 }

 const scriptPaths=new Set<string>();
 for(const argument of spec.args) {
  if(!scriptExtensions.has(path.extname(argument)))continue;
  const candidate=resolveExecutionInputPath(workspace,path.resolve(cwd,argument),sharedReadOnlyRoots,!dockerImageId);
  if(!existsSync(candidate)||!statSync(candidate).isFile())throw new Error(`Execution script is not an existing regular file: ${candidate}`);
  scriptPaths.add(realpathSync(candidate));
 }
 const scripts=[];
 for(const scriptPath of [...scriptPaths].sort())scripts.push({path:scriptPath,sha256:await hashFile(scriptPath)});

 const commandPath=dockerImageId?`docker-image:${dockerImageId}:${spec.command}`:resolveCommand(spec.command,cwd,spec.environment??{});
 const launchEnvironment={...process.env,...spec.environment};
 const hashedEnvironment:Record<string,string>={};
 for(const key of environmentKeys) {
  const value=launchEnvironment[key];
  if(value!==undefined)hashedEnvironment[key]=value;
 }
 for(const [key,value] of Object.entries(spec.environment??{}))hashedEnvironment[key]=value;
 if(dockerImageId)hashedEnvironment.EVOPILOT_DOCKER_IMAGE_ID=dockerImageId;
 return {
  capturedAt:new Date().toISOString(),
  inputs,
  scripts,
  command:{path:commandPath,sha256:dockerImageId?hashText(`${dockerImageId}\0${spec.command}`):await hashFile(commandPath)},
  environmentHash:hashText(stableJson(hashedEnvironment)),
 };
}

export function executionIdentityMatches(left: ExecutionIdentity, right: ExecutionIdentity) {
 const stripTime=(identity:ExecutionIdentity)=>({inputs:identity.inputs,scripts:identity.scripts,command:identity.command,environmentHash:identity.environmentHash});
 return stableJson(stripTime(left))===stableJson(stripTime(right));
}

export function hashExecutionOperation(spec: ExecutionSpec) {
 const {approvalId:_approvalId,executionIdentity:_executionIdentity,...operation}=spec;
 return hashText(stableJson(operation));
}

export function createCancelOperation(job:Job):ExecutionSpec {
 return {projectId:job.projectId,...(job.sessionId?{sessionId:job.sessionId}:{}),command:'evopilot.cancel_job',args:[job.id],cwd:job.spec.cwd,cpus:1,idempotencyKey:`cancel:${job.id}`};
}

export async function hashFile(filePath:string) {
 const hash=createHash('sha256');
 for await(const chunk of createReadStream(filePath))hash.update(chunk);
 return hash.digest('hex');
}

function resolveCommand(command:string,cwd:string,environment:Record<string,string>) {
 const absoluteCandidate=path.resolve(cwd,command);
 if(path.isAbsolute(command)||command.includes('/')||command.includes('\\')) {
  if(!existsSync(absoluteCandidate)||!statSync(absoluteCandidate).isFile())throw new Error(`Execution command is not an existing file: ${command}`);
  return realpathSync(absoluteCandidate);
 }
 const pathValue=environment.PATH??environment.Path??environment.path??process.env.PATH??'';
 const extensions=process.platform==='win32'?(environment.PATHEXT??process.env.PATHEXT??'.COM;.EXE;.BAT;.CMD').split(';'):[''];
 for(const directory of pathValue.split(path.delimiter)) {
  for(const extension of extensions) {
   const candidate=path.join(directory,command.toLowerCase().endsWith(extension.toLowerCase())?command:`${command}${extension}`);
   if(!existsSync(candidate)||!statSync(candidate).isFile())continue;
   if(process.platform!=='win32')accessSync(candidate,constants.X_OK);
   return realpathSync(candidate);
  }
 }
 throw new Error(`Execution command could not be resolved on PATH: ${command}`);
}

function hashText(text:string) { return createHash('sha256').update(text).digest('hex'); }

function stableJson(value:unknown):string {
 if(Array.isArray(value))return `[${value.map(stableJson).join(',')}]`;
 if(value!==null&&typeof value==='object') {
  const object=value as Record<string,unknown>;
  return `{${Object.keys(object).filter((key)=>object[key]!==undefined).sort().map((key)=>`${JSON.stringify(key)}:${stableJson(object[key])}`).join(',')}}`;
 }
 return JSON.stringify(value);
}

function isInside(root:string,candidate:string) {
 const relative=path.relative(realpathSync(root),candidate);
 return relative===''||(!relative.startsWith(`..${path.sep}`)&&relative!=='..'&&!path.isAbsolute(relative));
}
