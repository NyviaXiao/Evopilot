import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { ExecutionService } from '../execution/service.ts';
import { Registry } from '../scientific/registry.ts';

test('periodic reconciliation retries a failed completion delivery without manual polling', async () => {
 const dir=await mkdtemp(path.join(os.tmpdir(),'evopilot-outbox-retry-'));
 const registry=new Registry(dir);
 let service:ExecutionService|undefined;
 try {
  const project=registry.createProject('outbox retry');
  let attempts=0;
  let finishDelivery!:()=>void;
  const delivered=new Promise<void>((resolve)=>{finishDelivery=resolve;});
  service=new ExecutionService(registry,()=>{
   attempts++;
   if(attempts===1)throw new Error('temporary runtime failure');
   finishDelivery();
  });
  await service.submit({
   projectId:project.id,command:process.execPath,args:['-e','process.exit(0)'],cwd:project.workspace,cpus:1,idempotencyKey:'retry-outbox',
  });
  await Promise.race([delivered,delay(12_000).then(()=>{throw new Error('completion delivery was not retried');})]);
  const deadline=Date.now()+2_000;
  while(registry.getPendingOutbox().length&&Date.now()<deadline)await delay(10);
  assert.equal(attempts,2);
  assert.deepEqual(registry.getPendingOutbox(),[]);
 } finally {
  await service?.close();
  registry.close();
  await rm(dir,{recursive:true,force:true});
 }
});

test('close waits for an in-flight outbox delivery before the Registry can close',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'evopilot-outbox-close-'));
 const registry=new Registry(dir);
 const project=registry.createProject('outbox close');
 let enterDelivery!:()=>void;
 let releaseDelivery!:()=>void;
 const deliveryEntered=new Promise<void>((resolve)=>{enterDelivery=resolve;});
 const deliveryGate=new Promise<void>((resolve)=>{releaseDelivery=resolve;});
 const service=new ExecutionService(registry,async()=>{enterDelivery();await deliveryGate;});
 let closing:Promise<void>|undefined;
 try {
  await service.submit({projectId:project.id,command:process.execPath,args:['-e','process.exit(0)'],cwd:project.workspace,cpus:1,idempotencyKey:'close-outbox'});
  await Promise.race([deliveryEntered,delay(10_000).then(()=>{throw new Error('completion delivery did not start');})]);
  let closed=false;
  closing=service.close().then(()=>{closed=true;});
  await delay(0);
  assert.equal(closed,false);
  releaseDelivery();
  await closing;
  assert.deepEqual(registry.getPendingOutbox(),[]);
 } finally {
  releaseDelivery();
  await (closing??service.close());
  registry.close();
  await rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});
 }
});
