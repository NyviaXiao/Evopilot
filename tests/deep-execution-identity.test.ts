import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import type { Job } from '../contracts/index.ts';
import { ExecutionService } from '../execution/service.ts';
import { Registry } from '../scientific/registry.ts';

async function waitForJob(service:ExecutionService,id:string) {
 const deadline=Date.now()+10_000;
 let job:Job=service.get(id);
 while(job.status==='pending'||job.status==='running') {
  if(Date.now()>deadline)throw new Error(`Job ${id} did not finish`);
  await delay(20);
  job=service.get(id);
 }
 return job;
}

test('pre-execution input identity change prevents idempotent reuse',async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'evopilot-identity-'));
 const registry=new Registry(dataDir);
 const project=registry.createProject('identity changes');
 const service=new ExecutionService(registry,undefined,{mode:'trusted-dedicated'});
 try {
  const input=path.join(project.workspace,'input.tsv');
  const counter=path.join(project.workspace,'counter.txt');
  await writeFile(input,'version one');
  const spec={projectId:project.id,command:process.execPath,args:['-e',"require('node:fs').appendFileSync('counter.txt','x')"],cwd:project.workspace,cpus:1,idempotencyKey:'input-version',inputs:[input]};
  const first=await service.submit(spec);
  assert.equal((await waitForJob(service,first.id)).status,'succeeded');
  await writeFile(input,'version two');
  await assert.rejects(service.submit(spec),/inputs, code, command, or environment changed/);
  assert.equal(await readFile(counter,'utf8'),'x');
  assert.equal(first.spec.executionIdentity?.inputs[0]?.companions[0]?.sha256.length,64);
 } finally {
  await service.close();registry.close();await rm(dataDir,{recursive:true,force:true,maxRetries:10,retryDelay:100});
 }
});

test('changes made while a job is running mark its provenance incomplete',async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'evopilot-identity-during-'));
 const registry=new Registry(dataDir);
 const project=registry.createProject('identity during run');
 const service=new ExecutionService(registry,undefined,{mode:'trusted-dedicated'});
 try {
  const input=path.join(project.workspace,'input.tsv');
  await writeFile(input,'before');
  const job=await service.submit({
   projectId:project.id,command:process.execPath,
   args:['-e',"const fs=require('node:fs');setTimeout(()=>{fs.writeFileSync('input.tsv','after')},100);setTimeout(()=>process.exit(0),300)"],
   cwd:project.workspace,cpus:1,idempotencyKey:'mutation-during-run',inputs:[input],
  });
  const finished=await waitForJob(service,job.id);
  const receipt=JSON.parse(await readFile(finished.receiptPath,'utf8')) as {identityStatus:string;error?:string};
  assert.equal(finished.status,'succeeded');
  assert.equal(receipt.identityStatus,'changed');
  assert.match(receipt.error??'',/safe reuse is disabled|changed during execution/);
 } finally {
  await service.close();registry.close();await rm(dataDir,{recursive:true,force:true,maxRetries:10,retryDelay:100});
 }
});
