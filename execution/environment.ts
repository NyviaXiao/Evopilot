import { FileError } from '@earendil-works/pi-durable/env';
import type { ExecutionEnv, Result, WatchTarget } from '@earendil-works/pi-durable/env';
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { resolveExecutionInputPath, resolveWorkspacePath, assertReadOnlyFile } from '../scientific/workspace.ts';

export type ExecutionMode='disabled'|'trusted-dedicated'|'docker';
const readMethods=new Set(['readTextFile','openTextLineReader','readTextLines','readBinaryFile','openBinaryReader','fileInfo','listDir','openDirReader','listFiles','exists','absolutePath','canonicalPath']);
const writeMethods=new Set(['writeFile','appendFile','truncateFile','flushFile','createDir','remove']);
const execFileAsync=promisify(execFile);

export function createExecutionEnv(options:{cwd:string;mode:ExecutionMode;sharedReadOnlyRoots?:readonly string[];dockerImage?:string;cpus?:number;memoryMb?:number}):ExecutionEnv|undefined {
 if(options.mode==='disabled')return undefined;
 if(options.mode==='docker'&&process.platform!=='linux')throw new Error('Docker execution environments are supported only on Linux hosts.');
 if(options.mode==='docker'&&!options.dockerImage)throw new Error('Docker execution requires an explicitly configured execution image.');
 if(options.memoryMb!==undefined&&(!Number.isSafeInteger(options.memoryMb)||options.memoryMb<1))throw new Error('Execution environment memoryMb must be a positive integer.');
 const cwd=realpathSync(options.cwd);
 const roots=(options.sharedReadOnlyRoots??[]).map((root)=>realpathSync(root));
 for(const root of roots) {
  if(!statSync(root).isDirectory())throw new Error(`Shared read-only root is not a directory: ${root}`);
  if(overlaps(cwd,root))throw new Error(`Shared read-only root overlaps the project workspace: ${root}`);
  if(options.mode==='trusted-dedicated')assertReadOnlyFile(root);
 }
 const dockerImageId=options.mode==='docker'?resolveDockerImageId(options.dockerImage!):undefined;
 const native=new NodeExecutionEnv({cwd});
 return new Proxy(native,{
  get(target,property,receiver) {
   const value=Reflect.get(target,property,receiver);
   if(typeof value!=='function'||typeof property!=='string')return value;
   if(readMethods.has(property))return (...args:unknown[])=>guardedPathOperation(target,property,args,cwd,roots,'read',options.mode);
   if(property==='joinPath')return (parts:readonly string[],context:Parameters<NodeExecutionEnv['joinPath']>[1])=>{
    const joined=join(...parts);
    let controlled:string;
    try { controlled=resolveExecutionInputPath(cwd,resolve(cwd,joined),roots,false); }
    catch(error) { return denied(error,joined); }
    return Reflect.apply(value,target,[[controlled],context]);
   };
   if(property==='watch')return (targets:readonly WatchTarget[],onChange:Parameters<NodeExecutionEnv['watch']>[1],context:Parameters<NodeExecutionEnv['watch']>[2])=>guardedWatch(target,targets,onChange,context,cwd,roots,options.mode);
   if(writeMethods.has(property))return (...args:unknown[])=>guardedPathOperation(target,property,args,cwd,roots,'write',options.mode);
   if(property==='createTempDir'||property==='createTempFile')return async()=>({ok:false,error:new FileError('not_supported','Temporary files must be created inside the project workspace.')});
   if(property==='exec'&&options.mode==='docker')return (command:string|readonly string[],execOptions:Parameters<NodeExecutionEnv['exec']>[1],context:Parameters<NodeExecutionEnv['exec']>[2])=>dockerExec(native,command,execOptions,context,{...options,cwd,roots,dockerImageId});
   if(property==='renameFile')return (source:string,destination:string,...args:unknown[])=>{
    let resolvedSource:string;
    let resolvedDestination:string;
    try {
     resolvedSource=resolveWorkspacePath(cwd,source);
     resolvedDestination=resolveWorkspacePath(cwd,destination);
     if(roots.some((root)=>isInsideRoot(root,resolvedSource)||isInsideRoot(root,resolvedDestination)))throw new Error('Shared read-only roots cannot be modified.');
    } catch(error) { return denied(error,destination); }
    return Reflect.apply(value,target,[resolvedSource,resolvedDestination,...args]);
   };
   return value.bind(target);
  },
 });
}

function guardedPathOperation(target:NodeExecutionEnv,method:string,args:unknown[],cwd:string,roots:readonly string[],mode:'read'|'write',hostMode:ExecutionMode) {
 const targetPath=args[0];
 if(typeof targetPath!=='string')throw new Error(`${method} requires a path`);
 let resolved:string;
 try {
  resolved=mode==='write'?resolveWorkspacePath(cwd,targetPath):resolveExecutionInputPath(cwd,targetPath,roots,hostMode!=='docker');
  if(mode==='write'&&roots.some((root)=>isInsideRoot(root,resolved)))throw new Error('Shared read-only roots cannot be modified.');
  if(mode==='read'&&hostMode==='trusted-dedicated'&&!isWorkspacePath(cwd,resolved)&&roots.some((root)=>isInsideRoot(root,resolved)))assertReadOnlyFile(resolved);
 } catch(error) { return denied(error,targetPath); }
 return Reflect.apply(Reflect.get(target,method,target),target,[resolved,...args.slice(1)]);
}

function guardedWatch(target:NodeExecutionEnv,targets:readonly WatchTarget[],onChange:Parameters<NodeExecutionEnv['watch']>[1],context:Parameters<NodeExecutionEnv['watch']>[2],cwd:string,roots:readonly string[],mode:ExecutionMode) {
 try {
  const controlled=targets.map((watchTarget)=>{
   const watchPath=resolveExecutionInputPath(cwd,resolve(cwd,watchTarget.path),roots,false);
   if(mode==='trusted-dedicated'&&!isWorkspacePath(cwd,watchPath)&&roots.some((root)=>isInsideRoot(root,watchPath))&&existsSync(watchPath))assertReadOnlyFile(watchPath);
   return {...watchTarget,path:watchPath};
  });
  return target.watch(controlled,onChange,context);
 } catch(error) {
  return Promise.resolve(denied(error,targets.map((watchTarget)=>watchTarget.path).join(', ')));
 }
}

function denied(error:unknown,path:string):Result<never,FileError> {
 const message=error instanceof Error?error.message:String(error);
 return {ok:false,error:new FileError('permission_denied',message,path)};
}

function isWorkspacePath(workspace:string,candidate:string) {
 try { resolveWorkspacePath(workspace,candidate);return true; }
 catch(error) {
  if(error instanceof Error&&error.message.startsWith('Path is outside workspace:'))return false;
  throw error;
 }
}

async function dockerExec(native:NodeExecutionEnv,command:string|readonly string[],execOptions:Parameters<NodeExecutionEnv['exec']>[1],context:Parameters<NodeExecutionEnv['exec']>[2],options:{cwd:string;roots:readonly string[];dockerImage?:string;dockerImageId?:string;cpus?:number;memoryMb?:number}) {
 const name=`evopilot-${randomUUID()}`;
 if(Array.isArray(command)&&command.length===0)throw new Error('Docker execution command is empty.');
 if(options.roots.some((root)=>overlaps(options.cwd,root)))throw new Error('Shared read-only roots cannot overlap the writable project workspace.');
 const workingDirectory=resolveExecutionInputPath(options.cwd,execOptions?.cwd??options.cwd,options.roots,false);
 const args=['run','--name',name,'--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--cpus',String(options.cpus??availableParallelism()),'--tmpfs','/tmp:rw,nosuid,nodev','--mount',mount(options.cwd,options.cwd,false)];
 if(options.memoryMb!==undefined)args.push('--memory',`${options.memoryMb}m`);
 if(typeof process.getuid==='function'&&typeof process.getgid==='function')args.push('--user',`${process.getuid()}:${process.getgid()}`);
 for(const root of options.roots)args.push('--mount',mount(root,root,true));
 for(const [key,value] of Object.entries(execOptions?.env??{}))args.push('--env',`${key}=${value}`);
 args.push('--workdir',workingDirectory,options.dockerImageId!,...(typeof command==='string'?['/bin/sh','-lc',command]:command));
 let result:Awaited<ReturnType<NodeExecutionEnv['exec']>>|undefined;
 let executionError:unknown;
 let commandThrew=false;
 let cleanupError:unknown;
 try { result=await native.exec(['docker',...args],{...execOptions,cwd:options.cwd},context); }
 catch(error) { commandThrew=true;executionError=error; }
 finally {
  try { await execFileAsync('docker',['rm','-f',name],{timeout:5_000,windowsHide:true}); }
  catch(error) {
   const detail=error as NodeJS.ErrnoException&{stderr?:Buffer|string};
   if(detail.code!=='ENOENT'&&!String(detail.stderr??'').includes('No such container'))cleanupError=error;
  }
 }
 if(commandThrew&&cleanupError)throw new AggregateError([executionError,cleanupError],'Docker command and container cleanup both failed.');
 if(commandThrew)throw executionError;
 if(cleanupError)throw cleanupError;
 return result!;
}

function mount(source:string,target:string,readonly:boolean) {
 if(source.includes(','))throw new Error(`Docker bind path cannot contain a comma: ${source}`);
 return `type=bind,source=${source},target=${target}${readonly?',readonly':''}`;
}

function isInsideRoot(root:string,candidate:string) {
 const difference=relative(root,candidate);
 return difference===''||(difference!=='..'&&!difference.startsWith(`..${sep}`)&&!isAbsolute(difference));
}

function overlaps(first:string,second:string) { return isInsideRoot(first,second)||isInsideRoot(second,first); }

function resolveDockerImageId(image:string) {
 const id=execFileSync('docker',['image','inspect','--format','{{.Id}}',image],{encoding:'utf8',timeout:5_000,windowsHide:true}).trim();
 if(!id)throw new Error(`Docker image has no inspectable identity: ${image}`);
 return id;
}
