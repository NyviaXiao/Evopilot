import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {Registry} from '../scientific/registry.ts';
import {ExecutionService} from '../execution/service.ts';
import {createScientificServices} from '../scientific/services.ts';
test('running computation survives the submitting API process exiting; outputs are registered after recovery',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'evopilot-recovery-'));
 let registry=new Registry(dir); const project=registry.createProject('Process recovery');registry.close();
 const script=`import {Registry} from ${JSON.stringify(pathToFileURL(resolve('scientific/registry.ts')).href)};
 import {ExecutionService} from ${JSON.stringify(pathToFileURL(resolve('execution/service.ts')).href)};
 const registry=new Registry(${JSON.stringify(dir)}); const service=new ExecutionService(registry);
 const job=await service.submit({projectId:${JSON.stringify(project.id)},command:process.execPath,args:['-e',"setTimeout(()=>{require('node:fs').writeFileSync('result.txt','real recovered output');console.log('done')},1500)"],cpus:1,idempotencyKey:'survive-api-exit',outputs:['result.txt']});
 console.log(JSON.stringify(job));process.exit(0);`;
 const launched=await promisify(execFile)(process.execPath,['--experimental-transform-types','--input-type=module','-e',script],{timeout:10000});
 const original=JSON.parse(launched.stdout.trim().split('\n').at(-1)!);
 registry=new Registry(dir);const delivered:number[]=[];
 const service=new ExecutionService(registry,async event=>{
  await scientific.registerJobOutputs(service.get((event.data as {jobId:string}).jobId));delivered.push(event.id);
 });
 const scientific=createScientificServices(registry,service);
 try{
 const deadline=Date.now()+15000;let job=service.get(original.id);
 while((job.status==='pending'||job.status==='running'||!delivered.length)&&Date.now()<deadline){service.reconcile();await delay(50);job=service.get(job.id);}
 assert.equal(job.status,'succeeded');assert.equal(await readFile(join(project.workspace,'result.txt'),'utf8'),'real recovered output');
 assert.equal(registry.listArtifacts(project.id).length,1);assert.equal(registry.listArtifacts(project.id)[0].jobId,original.id);
 assert.equal(delivered.length,1);assert.equal(registry.getPendingOutbox().length,0);
 assert.equal((await service.submit(original.spec)).id,original.id);assert.equal(registry.listJobs(project.id).length,1);
 }finally{await service.close();registry.close();await rm(dir,{recursive:true,maxRetries:10,retryDelay:100});}
});
