import { execFile, spawn } from 'node:child_process';
import { closeSync, existsSync, renameSync, writeFileSync, openSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { JobStatus } from '../contracts/index.ts';
import { Registry } from '../scientific/registry.ts';
import { captureExecutionIdentity, executionIdentityMatches } from './identity.ts';
import { processIdentity } from './process-tree.ts';

type Receipt = {
  status: Extract<JobStatus, 'succeeded' | 'failed' | 'cancelled'>;
  finishedAt: string;
  exitCode: number | null;
  signal?: string | null;
  error?: string;
  identityStatus?:'verified'|'changed'|'unavailable';
};
type WorkerBackendConfig={mode:'disabled'|'trusted-dedicated'|'docker';workspace:string;sharedReadOnlyRoots:string[];dockerImage?:string;dockerImageId?:string};

const [dataDir, jobId] = process.argv.slice(2);
if (!dataDir || !jobId) throw new Error('Worker requires a data directory and job id');

const registry = new Registry(dataDir);
const job = registry.getJob(jobId);
const execFileAsync=promisify(execFile);
const configPath=path.join(dataDir,'jobs',`${jobId}.execution.json`);
let backendConfig:WorkerBackendConfig;
try { backendConfig=JSON.parse(await readFile(configPath,'utf8')) as WorkerBackendConfig; }
catch(error) {
 if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
 const receipt:Receipt={status:'failed',finishedAt:new Date().toISOString(),exitCode:null,error:'Persisted execution policy is missing; command was not started.',identityStatus:'unavailable'};
 await finish(receipt);
 registry.close();
 process.exit(0);
}
const projectWorkspace=registry.getProject(job.projectId).workspace;
if(backendConfig.workspace!==projectWorkspace||!['trusted-dedicated','docker'].includes(backendConfig.mode))throw new Error('Persisted execution policy does not match the project or names an unsupported backend.');
if(backendConfig.mode==='docker'&&(!backendConfig.dockerImage||!backendConfig.dockerImageId||process.platform!=='linux'))throw new Error('Persisted Docker execution policy is incomplete or unsupported on this host.');
if(backendConfig.mode==='trusted-dedicated'&&job.spec.memoryMb!==undefined)throw new Error('Persisted job requests a hard memory limit unsupported by the trusted-dedicated backend.');
if(backendConfig.mode==='docker'&&backendConfig.sharedReadOnlyRoots.some((root)=>isWithin(backendConfig.workspace,root)||isWithin(root,backendConfig.workspace)))throw new Error('Persisted shared read-only roots overlap the writable project workspace.');
registry.setWorkerPid(jobId,process.pid,processIdentity(process.pid));

if (registry.isCancelRequested(jobId)) {
  await finish({ status: 'cancelled', finishedAt: new Date().toISOString(), exitCode: null });
} else {
  let currentIdentity;
  try {
    currentIdentity=await captureExecutionIdentity(job.spec,job.spec.cwd!,backendConfig.workspace,backendConfig.sharedReadOnlyRoots,backendConfig.dockerImageId);
  } catch(error) {
    await finish({status:'failed',finishedAt:new Date().toISOString(),exitCode:null,error:`Could not verify execution identity before launch: ${error instanceof Error?error.message:String(error)}`,identityStatus:'unavailable'});
    registry.close();
    process.exit(0);
  }
  if(!job.spec.executionIdentity||!executionIdentityMatches(job.spec.executionIdentity,currentIdentity)) {
    await finish({status:'failed',finishedAt:new Date().toISOString(),exitCode:null,error:'Execution inputs, code, command, or environment changed after preflight; command was not started.',identityStatus:'changed'});
    registry.close();
    process.exit(0);
  }

  const logFd = openSync(job.logPath, 'a');
  const child = backendConfig.mode==='docker'
    ?spawn('docker',dockerRunArgs(job,backendConfig),{cwd:job.spec.cwd,detached:false,env:process.env,stdio:['ignore',logFd,logFd],windowsHide:true})
    :spawn(job.spec.command,job.spec.args,{
      cwd:job.spec.cwd,
      detached:process.platform!=='win32',
      env:{...process.env,...job.spec.environment,OMP_NUM_THREADS:String(job.spec.cpus),OPENBLAS_NUM_THREADS:String(job.spec.cpus),MKL_NUM_THREADS:String(job.spec.cpus),NUMEXPR_NUM_THREADS:String(job.spec.cpus)},
      stdio:['ignore',logFd,logFd],windowsHide:true,
    });
  closeSync(logFd);
  const closed=new Promise<[number|null,NodeJS.Signals|null]>((resolve)=>child.once('close',(code,closeSignal)=>resolve([code,closeSignal])));

  try {
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
  } catch (error) {
    await finish({
      status: 'failed',
      finishedAt: new Date().toISOString(),
      exitCode: null,
      error: error instanceof Error ? error.message : String(error),
    });
    process.exitCode = 1;
  }

  if (child.pid !== undefined) {
    registry.setJobRunning(jobId,child.pid,processIdentity(child.pid));
    const [exitCode, signal] = await closed;
    const cancelled = registry.isCancelRequested(jobId);
    let identityStatus:'verified'|'changed'|'unavailable'='verified';
    let identityError:string|undefined;
    try {
      const current=await captureExecutionIdentity(job.spec,job.spec.cwd!,backendConfig.workspace,backendConfig.sharedReadOnlyRoots,backendConfig.dockerImageId);
      if(!job.spec.executionIdentity||!executionIdentityMatches(job.spec.executionIdentity,current))identityStatus='changed';
    } catch(error) { identityStatus='unavailable';identityError=error instanceof Error?error.message:String(error); }
    if(identityStatus==='changed')identityError='Input, code, command, or environment identity changed during execution.';
    if(identityStatus==='unavailable')identityError=`Could not verify execution identity after execution: ${identityError}`;
    const status=cancelled?'cancelled':exitCode===0?'succeeded':'failed';
    let cleanupError:string|undefined;
    const cidFilePath=path.join(dataDir,'jobs',`${job.id}.cid`);
    if(backendConfig.mode==='docker'&&existsSync(cidFilePath)) {
      const containerId=readFileSync(cidFilePath,'utf8').trim();
      try {
        if(!/^[a-f0-9]{64}$/i.test(containerId))throw new Error(`Invalid Docker container id in ${cidFilePath}`);
        await execFileAsync('docker',['rm','-f',containerId],{timeout:5_000,windowsHide:true});
      }
      catch(error) { cleanupError=error instanceof Error?error.message:String(error); }
    }
    const errors=[identityError,cancelled||exitCode===0?undefined:`Execution exited with code ${exitCode??signal}`,cleanupError?`Docker container cleanup failed: ${cleanupError}`:undefined].filter(Boolean);
    await finish({
      status,
      finishedAt: new Date().toISOString(),
      exitCode,
      signal,
      ...(errors.length?{error:errors.join(' ')}:{}),
      identityStatus,
    });
  }
}

registry.close();

function finish(receipt: Receipt) {
  const temporaryPath = `${job.receiptPath}.${process.pid}.tmp`;
  writeFileSync(temporaryPath, JSON.stringify(receipt));
  renameSync(temporaryPath, job.receiptPath);
  registry.finishJob(jobId, receipt);
}

function dockerRunArgs(job:ReturnType<Registry['getJob']>,config:WorkerBackendConfig) {
 if(process.platform!=='linux')throw new Error('Docker job execution is supported only on Linux hosts.');
 if(!config.dockerImage)throw new Error('Docker job execution has no configured image.');
 const args=['run','--name',dockerContainerName(job.id),'--cidfile',path.join(dataDir,'jobs',`${job.id}.cid`),'--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--cpus',String(job.spec.cpus),'--tmpfs','/tmp:rw,nosuid,nodev','--mount',dockerMount(config.workspace,config.workspace,false)];
 if(job.spec.memoryMb!==undefined)args.push('--memory',`${job.spec.memoryMb}m`);
 if(typeof process.getuid==='function'&&typeof process.getgid==='function')args.push('--user',`${process.getuid()}:${process.getgid()}`);
 for(const root of config.sharedReadOnlyRoots)args.push('--mount',dockerMount(root,root,true));
 const environment={...job.spec.environment,OMP_NUM_THREADS:String(job.spec.cpus),OPENBLAS_NUM_THREADS:String(job.spec.cpus),MKL_NUM_THREADS:String(job.spec.cpus),NUMEXPR_NUM_THREADS:String(job.spec.cpus)};
 for(const [key,value] of Object.entries(environment))args.push('--env',`${key}=${value}`);
 args.push('--workdir',job.spec.cwd!,config.dockerImageId??config.dockerImage,job.spec.command,...job.spec.args);
 return args;
}

function dockerMount(source:string,target:string,readonly:boolean) {
 if(source.includes(','))throw new Error(`Docker bind path cannot contain a comma: ${source}`);
 return `type=bind,source=${source},target=${target}${readonly?',readonly':''}`;
}

function dockerContainerName(id:string) { return `evopilot-${id.replace(/[^a-zA-Z0-9_.-]/g,'-')}`; }

function isWithin(root:string,candidate:string) {
 const relative=path.relative(root,candidate);
 return relative===''||(relative!=='..'&&!relative.startsWith(`..${path.sep}`)&&!path.isAbsolute(relative));
}
