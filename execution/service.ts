import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { availableParallelism } from 'node:os';
import { open } from 'node:fs/promises';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { AgentEvent, ExecutionSpec, Job, JobStatus } from '../contracts/index.ts';
import { Registry, stableJobId } from '../scientific/registry.ts';
import { assertReadOnlyFile, resolveExecutionInputPath, resolveWorkspacePath } from '../scientific/workspace.ts';
import { killProcessTree, processIdentity } from './process-tree.ts';
import { captureExecutionIdentity, createCancelOperation, executionIdentityMatches, hashExecutionOperation, hashFile } from './identity.ts';
import type { ExecutionMode } from './environment.ts';

type CompletionCallback = (event: AgentEvent) => void | Promise<void>;
type Receipt = {
  status: Extract<JobStatus, 'succeeded' | 'failed' | 'cancelled' | 'unknown'>;
  finishedAt: string;
  exitCode: number | null;
  signal?: string | null;
  error?: string;
  identityStatus?:'verified'|'changed'|'unavailable';
};

const terminalStatuses = new Set<JobStatus>(['succeeded', 'failed', 'cancelled', 'unknown']);
const maxLogBytes = 64 * 1024;
const workerLaunchGraceMs=30_000;
const execFileAsync=promisify(execFile);

export interface ExecutionServiceOptions { mode?:ExecutionMode; sharedReadOnlyRoots?:readonly string[]; dockerImage?:string }
type WorkerBackendConfig={mode:ExecutionMode;workspace:string;sharedReadOnlyRoots:string[];dockerImage?:string;dockerImageId?:string};

export class ExecutionService {
  readonly resourceEnforcement:{cpus:'cooperative-only'|'docker-cgroup';memory:'unsupported'|'docker-cgroup';filesystem:'trusted-dedicated-account'|'read-only-container-root-and-bind-mounts';network:'host'|'disabled'};
  private readonly jobsDir: string;
  private readonly watcher: FSWatcher;
  private readonly reconciler: NodeJS.Timeout;
  private readonly delivering = new Set<number>();
  private readonly deliveries=new Set<Promise<void>>();
  private readonly deliveryErrors:unknown[]=[];
  private readonly processIdentities=new Map<number,{identity:string;checkedAt:number}>();
  private closing=false;
  private readonly registry: Registry;
  private readonly onComplete?: CompletionCallback;
  private readonly options:Required<Pick<ExecutionServiceOptions,'mode'>>&ExecutionServiceOptions;

  constructor(registry: Registry, onComplete?: CompletionCallback, options:ExecutionServiceOptions={}) {
    this.registry = registry;
    this.onComplete = onComplete;
    this.options={mode:options.mode??'trusted-dedicated',...options,sharedReadOnlyRoots:(options.sharedReadOnlyRoots??[]).map((root)=>realpathSync(root))};
    for(const root of this.options.sharedReadOnlyRoots??[]) {
      if(!statSync(root).isDirectory())throw new Error(`Shared read-only root is not a directory: ${root}`);
      if(this.options.mode==='trusted-dedicated')assertReadOnlyFile(root);
    }
    this.resourceEnforcement=this.options.mode==='docker'
      ?{cpus:'docker-cgroup',memory:'docker-cgroup',filesystem:'read-only-container-root-and-bind-mounts',network:'disabled'} as const
      :{cpus:'cooperative-only',memory:'unsupported',filesystem:'trusted-dedicated-account',network:'host'} as const;
    this.jobsDir = path.join(registry.dataDir, 'jobs');
    mkdirSync(this.jobsDir, { recursive: true });
    this.watcher = watch(this.jobsDir, (_event, filename) => {
      if (filename?.toString().endsWith('.receipt.json')) this.reconcile();
    });
    this.reconciler = setInterval(() => this.reconcile(), 1_000).unref();
  }

  async close() {
    this.closing=true;
    this.watcher.close();
    clearInterval(this.reconciler);
    await Promise.all(this.deliveries);
    if(this.deliveryErrors.length)throw new AggregateError(this.deliveryErrors,'Execution completion delivery failed while closing.');
  }

  async prepareApprovalOperation(spec:ExecutionSpec) {
    return (await this.prepareExecution(spec)).normalizedSpec;
  }

  async submit(spec: ExecutionSpec): Promise<Job> {
    const {project,normalizedSpec,dockerImageId}=await this.prepareExecution(spec);
    const executionIdentity=normalizedSpec.executionIdentity!;
    const cwd=normalizedSpec.cwd!;
    const id = stableJobId(spec.projectId, spec.idempotencyKey);
    const logPath = path.join(this.jobsDir, `${id}.log`);
    const receiptPath = path.join(this.jobsDir, `${id}.receipt.json`);
    const existing = this.registry.findJobByIdempotency(spec.projectId, spec.idempotencyKey);
    if(existing) {
      if(hashExecutionOperation(existing.spec)!==hashExecutionOperation(normalizedSpec))throw new Error(`Idempotency key reused with a different execution operation: ${spec.idempotencyKey}`);
      if(!existing.spec.executionIdentity||!executionIdentityMatches(existing.spec.executionIdentity,executionIdentity))throw new Error(`Execution inputs, code, command, or environment changed for idempotency key: ${spec.idempotencyKey}`);
      await this.assertReusableOutputs(existing);
      this.reconcile();
      return this.registry.getJob(existing.id);
    }
    if(spec.approvalId)this.registry.consumeApprovalRequest(spec.approvalId,normalizedSpec);
    if (!existing) {
      const allocated = this.registry.listActiveJobs().reduce((sum, active) => sum + active.spec.cpus, 0);
      if (allocated + spec.cpus > availableParallelism()) throw new Error('Requested CPUs exceed the available job allocation');
    }
    const backendConfig:WorkerBackendConfig={mode:this.options.mode,workspace:project.workspace,sharedReadOnlyRoots:[...(this.options.sharedReadOnlyRoots??[])],...(this.options.dockerImage?{dockerImage:this.options.dockerImage}:{}),...(dockerImageId?{dockerImageId}:{})};
    writeFileSync(path.join(this.jobsDir,`${id}.execution.json`),JSON.stringify(backendConfig));
    const { job, created } = this.registry.createJob(normalizedSpec, { logPath, receiptPath });
    if (!created) {
      this.reconcile();
      return this.registry.getJob(job.id);
    }

    writeFileSync(logPath, '');
    const worker = fileURLToPath(new URL('./worker.ts', import.meta.url));
    const workerLogFd=openSync(logPath,'a');
    const child = spawn(process.execPath, ['--experimental-strip-types', worker, this.registry.dataDir, job.id], {
      cwd: project.workspace,
      detached: true,
      stdio: ['ignore',workerLogFd,workerLogFd],
      windowsHide: true,
    });
    closeSync(workerLogFd);
    try {
      await new Promise<void>((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
    } catch (error) {
      const receipt: Receipt = {
        status: 'failed',
        finishedAt: new Date().toISOString(),
        exitCode: null,
        error: `Could not start execution worker: ${error instanceof Error ? error.message : String(error)}`,
      };
      writeReceipt(receiptPath, receipt);
      this.registry.finishJob(job.id, receipt);
      throw error;
    }
    this.registry.setWorkerPid(job.id, child.pid!,this.readProcessIdentity(child.pid!));
    child.unref();
    return this.registry.getJob(job.id);
  }

  private async inspectDockerImage() {
    if(process.platform!=='linux')throw new Error('Docker execution backend is supported only on Linux hosts.');
    if(!this.options.dockerImage)throw new Error('Docker execution backend requires an explicitly configured image.');
    await execFileAsync('docker',['info','--format','{{.ServerVersion}}'],{timeout:5_000,windowsHide:true});
    const {stdout}=await execFileAsync('docker',['image','inspect','--format','{{.Id}}',this.options.dockerImage],{timeout:5_000,windowsHide:true});
    if(!stdout.trim())throw new Error(`Docker image has no inspectable identity: ${this.options.dockerImage}`);
    return stdout.trim();
  }

  private async prepareExecution(spec:ExecutionSpec) {
    if(this.options.mode==='disabled')throw new Error('Scientific execution is disabled. Configure an explicit trusted-dedicated account or Docker backend.');
    if(!spec.command.trim())throw new Error('Execution command is required');
    if(!spec.idempotencyKey.trim())throw new Error('Execution idempotencyKey is required');
    if(!Number.isSafeInteger(spec.cpus)||spec.cpus<1)throw new Error('Execution cpus must be a positive integer');
    if(spec.memoryMb!==undefined&&this.options.mode!=='docker')throw new Error('memoryMb is unsupported by the trusted-dedicated execution backend');
    if(spec.cpus>availableParallelism())throw new Error(`Execution requests ${spec.cpus} CPUs; host reports ${availableParallelism()}`);
    if(spec.memoryMb!==undefined&&(!Number.isSafeInteger(spec.memoryMb)||spec.memoryMb<1))throw new Error('Execution memoryMb must be a positive integer');
    const dockerImageId=this.options.mode==='docker'?await this.inspectDockerImage():undefined;
    const project=this.registry.getProject(spec.projectId);
    for(const root of this.options.sharedReadOnlyRoots??[])if(pathsOverlap(project.workspace,root))throw new Error(`Shared read-only root overlaps the project workspace: ${root}`);
    const cwd=resolveWorkspacePath(project.workspace,spec.cwd??project.workspace);
    if(!existsSync(cwd)||!statSync(cwd).isDirectory())throw new Error(`Execution cwd is not a workspace directory: ${cwd}`);
    const normalizedSpec:ExecutionSpec={
      ...spec,
      cwd,
      ...(spec.inputs?{inputs:spec.inputs.map((input)=>resolveExecutionInputPath(project.workspace,path.resolve(cwd,input),this.options.sharedReadOnlyRoots??[],this.options.mode!=='docker'))}:{}),
      ...(spec.outputs?{outputs:spec.outputs.map((output)=>resolveWorkspacePath(project.workspace,path.resolve(cwd,output)))}:{}),
    };
    normalizedSpec.executionIdentity=await captureExecutionIdentity(normalizedSpec,cwd,project.workspace,this.options.sharedReadOnlyRoots??[],dockerImageId);
    return {project,normalizedSpec,dockerImageId};
  }

  private async assertReusableOutputs(job:Job) {
    if(job.status!=='succeeded'||!job.spec.outputs?.length)return;
    const artifacts=this.registry.listArtifacts(job.projectId).filter((artifact)=>artifact.jobId===job.id);
    for(const output of job.spec.outputs) {
      const artifact=artifacts.find((candidate)=>candidate.path===output);
      if(!artifact||artifact.validation!=='file_integrity_passed'||artifact.provenance.automaticReuse!==true)throw new Error(`Job output is not eligible for safe reuse: ${output}`);
      if(await hashFile(output)!==artifact.sha256)throw new Error(`Job output changed after validation and cannot be safely reused: ${output}`);
    }
  }

  get(id: string) {
    this.reconcileJob(id);
    this.deliverOutbox();
    return this.registry.getJob(id);
  }

  async logs(id: string) {
    const file = await open(this.registry.getJob(id).logPath, 'r');
    try {
      const { size } = await file.stat();
      const start = Math.max(0, size - maxLogBytes);
      const buffer = Buffer.alloc(size - start);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, start);
      const log = buffer.subarray(0, bytesRead).toString('utf8');
      return start === 0 ? log : `[... truncated; last ${maxLogBytes} bytes ...]\n${log}`;
    } finally {
      await file.close();
    }
  }

  async cancel(id: string, approvalId?:string): Promise<Job> {
    let job = this.registry.getJob(id);
    if (terminalStatuses.has(job.status)) return job;
    if(approvalId)this.registry.consumeApprovalRequest(approvalId,createCancelOperation(job));
    this.registry.setCancelRequested(id);

    const deadline = Date.now() + 12_000;
    let sentKill = false;
    let sentForce = false;
    let killSentAt = 0;
    while (Date.now() < deadline) {
      this.reconcileJob(id);
      job = this.registry.getJob(id);
      if (terminalStatuses.has(job.status)) {
        const workerPid = this.registry.getWorkerPid(id);
        const workerIdentity=this.registry.getWorkerIdentity(id);
        if(workerPid===undefined||!isPidAlive(workerPid)||!workerIdentity||this.readProcessIdentity(workerPid,true)!==workerIdentity)return job;
        await delay(25);
        continue;
      }
      if (!sentKill && job.pid !== undefined) {
        const backendConfigPath=path.join(this.jobsDir,`${job.id}.execution.json`);
        const backendConfig=existsSync(backendConfigPath)?this.readBackendConfig(job.id):undefined;
        if(backendConfig?.mode==='docker') {
          await execFileAsync('docker',['stop','--time','1',containerName(job.id)],{timeout:5_000,windowsHide:true});
        } else {
          const processIdentity=this.registry.getProcessIdentity(id);
          if(processIdentity&&this.readProcessIdentity(job.pid,true)===processIdentity) {
            try {
              killProcessTree(job.pid);
            } catch (error) {
              if (isPidAlive(job.pid)&&this.readProcessIdentity(job.pid,true)===processIdentity) throw error;
            }
          }
        }
        sentKill = true;
        killSentAt = Date.now();
      } else if (sentKill && !sentForce && process.platform !== 'win32' && Date.now() - killSentAt > 1_000 && job.pid !== undefined) {
        const processIdentity=this.registry.getProcessIdentity(id);
        if(processIdentity&&this.readProcessIdentity(job.pid,true)===processIdentity) {
          try {
            killProcessTree(job.pid, true);
          } catch (error) {
            if (isPidAlive(job.pid)&&this.readProcessIdentity(job.pid,true)===processIdentity) throw error;
          }
        }
        sentForce = true;
      }
      await delay(25);
    }
    throw new Error(`Timed out waiting for job cancellation: ${id}`);
  }

  reconcile() {
    for (const job of this.registry.listActiveJobs()) this.reconcileJob(job.id);
    this.deliverOutbox();
    return this.registry.listProjects().flatMap((project) => this.registry.listJobs(project.id));
  }

  private reconcileJob(id: string) {
    let job = this.registry.getJob(id);
    if (terminalStatuses.has(job.status)) return job;

    if (existsSync(job.receiptPath)) {
      this.registry.finishJob(id, readReceipt(job.receiptPath));
      return this.registry.getJob(id);
    }

    const workerPid = this.registry.getWorkerPid(id);
    let workerAlive=workerPid!==undefined&&isPidAlive(workerPid);
    let workerIdentityError:string|undefined;
    if(workerAlive&&workerPid!==undefined) {
      const expectedIdentity=this.registry.getWorkerIdentity(id);
      if(!expectedIdentity)workerAlive=false;
      else {
        try { if(this.readProcessIdentity(workerPid)!==expectedIdentity)workerAlive=false; }
        catch(error) { workerAlive=false;workerIdentityError=error instanceof Error?error.message:String(error); }
      }
    }
    if(!workerAlive&&workerPid===undefined&&job.status==='pending'&&Date.now()-Date.parse(job.createdAt)<workerLaunchGraceMs)return job;
    if (!workerAlive) {
      // The worker may commit its receipt and exit during the OS identity probe.
      if (existsSync(job.receiptPath)) return this.registry.finishJob(id, readReceipt(job.receiptPath));
      let backendConfig:WorkerBackendConfig;
      try { backendConfig=this.readBackendConfig(id); }
      catch(error) {
        const receipt:Receipt={status:'unknown',finishedAt:new Date().toISOString(),exitCode:null,error:`Persisted execution policy could not be recovered: ${error instanceof Error?error.message:String(error)}`,identityStatus:'unavailable'};
        writeReceipt(job.receiptPath,receipt);
        return this.registry.finishJob(id,receipt);
      }
      if(backendConfig.mode==='docker')return this.reconcileDockerJob(job,backendConfig);
      const receipt: Receipt = {
        status: 'unknown',
        finishedAt: new Date().toISOString(),
        exitCode: null,
        error: workerIdentityError?`Could not verify execution worker identity: ${workerIdentityError}`:workerPid!==undefined&&isPidAlive(workerPid)?'Execution worker PID no longer belongs to the recorded process; job was not relaunched.':'Execution worker disappeared before writing an exit receipt; job was not relaunched.',
      };
      writeReceipt(job.receiptPath, receipt);
      this.registry.finishJob(id, receipt);
      job = this.registry.getJob(id);
    }
    return job;
  }

  private reconcileDockerJob(job:Job,config:WorkerBackendConfig) {
    let state:string;
    let exitCode:number|null=null;
    let containerId:string;
    try {
      containerId=readFileSync(path.join(this.jobsDir,`${job.id}.cid`),'utf8').trim();
      if(!/^[a-f0-9]{64}$/i.test(containerId))throw new Error(`Invalid Docker container identity for job ${job.id}`);
      const result=execFileSync('docker',['inspect','--format','{{.Id}}|{{.Image}}|{{.Name}}|{{.State.Status}}|{{.State.ExitCode}}',containerId],{encoding:'utf8',timeout:5_000,windowsHide:true}).trim();
      const [inspectedId,imageId,name,parsedState,parsedExitCode]=result.split('|');
      if(inspectedId!==containerId||imageId!==config.dockerImageId||name?.replace(/^\//,'')!==containerName(job.id))throw new Error(`Docker container identity or image does not match job ${job.id}`);
      state=parsedState!;
      const numericExitCode=Number(parsedExitCode);
      exitCode=Number.isInteger(numericExitCode)?numericExitCode:null;
    } catch(error) {
      const detail=error as NodeJS.ErrnoException&{stderr?:Buffer|string};
      const missing=String(detail.stderr??'').includes('No such object')||String(detail.stderr??'').includes('No such container');
      const receipt:Receipt={status:'unknown',finishedAt:new Date().toISOString(),exitCode:null,error:missing?'Docker container disappeared before an execution receipt was committed.':`Could not reconcile Docker container after worker loss: ${detail.message}` ,identityStatus:'unavailable'};
      writeReceipt(job.receiptPath,receipt);
      return this.registry.finishJob(job.id,receipt);
    }
    if(['running','restarting','paused'].includes(state))return job;
    const error=`Execution worker disappeared; Docker container ended in state ${state} with exit code ${exitCode??'unknown'}. The result was not treated as successful without the worker receipt.`;
    appendFileSync(job.logPath,`\n${error}\n`);
    let cleanupError:string|undefined;
    try { execFileSync('docker',['rm','-f',containerId],{encoding:'utf8',timeout:5_000,windowsHide:true,stdio:'ignore'}); }
    catch(cause) { cleanupError=cause instanceof Error?cause.message:String(cause); }
    const receipt:Receipt={status:'unknown',finishedAt:new Date().toISOString(),exitCode,error:`${error}${cleanupError?` Docker cleanup failed: ${cleanupError}`:''}`,identityStatus:'unavailable'};
    writeReceipt(job.receiptPath,receipt);
    return this.registry.finishJob(job.id,receipt);
  }

  private deliverOutbox() {
    if (!this.onComplete||this.closing) return;
    for (const event of this.registry.getPendingOutbox()) {
      if (this.delivering.has(event.id)) continue;
      this.delivering.add(event.id);
      let delivery:Promise<void>;
      delivery=Promise.resolve().then(() => this.onComplete!(event)).then(() => {
        this.registry.markOutboxDelivered(event.id);
      }, (error: unknown) => {
        this.registry.recordOutboxFailure(event.id, error instanceof Error ? error.message : String(error));
      }).catch((error:unknown)=>{this.deliveryErrors.push(error);}).finally(() => {this.delivering.delete(event.id);this.deliveries.delete(delivery);});
      this.deliveries.add(delivery);
    }
  }

  private readBackendConfig(jobId:string):WorkerBackendConfig {
    const configPath=path.join(this.jobsDir,`${jobId}.execution.json`);
    if(!existsSync(configPath))throw new Error(`Execution policy file is missing: ${configPath}`);
    return JSON.parse(readFileSync(configPath,'utf8')) as WorkerBackendConfig;
  }

  private readProcessIdentity(pid:number,fresh=false) {
    if(process.platform==='win32') {
      const cached=this.processIdentities.get(pid);
      if(!fresh&&cached&&Date.now()-cached.checkedAt<1_000)return cached.identity;
    }
    const identity=processIdentity(pid);
    if(identity)this.processIdentities.set(pid,{identity,checkedAt:Date.now()});
    return identity;
  }
}

function isPidAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return true;
    throw error;
  }
}

function readReceipt(receiptPath: string): Receipt {
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as Receipt;
  if (!terminalStatuses.has(receipt.status) || typeof receipt.finishedAt !== 'string' || !(typeof receipt.exitCode === 'number' || receipt.exitCode === null)) {
    throw new Error(`Invalid execution receipt: ${receiptPath}`);
  }
  return receipt;
}

function writeReceipt(receiptPath: string, receipt: Receipt) {
  const temporaryPath = `${receiptPath}.${process.pid}.tmp`;
  writeFileSync(temporaryPath, JSON.stringify(receipt));
  renameSync(temporaryPath, receiptPath);
}

function containerName(jobId:string) { return `evopilot-${jobId.replace(/[^a-zA-Z0-9_.-]/g,'-')}`; }

function pathsOverlap(first:string,second:string) { return isWithin(first,second)||isWithin(second,first); }
function isWithin(root:string,candidate:string) {
  const relative=path.relative(root,candidate);
  return relative===''||(relative!=='..'&&!relative.startsWith(`..${path.sep}`)&&!path.isAbsolute(relative));
}
