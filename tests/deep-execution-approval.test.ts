import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutionSpec } from '../contracts/index.ts';
import { ExecutionService } from '../execution/service.ts';
import { Registry } from '../scientific/registry.ts';

test('approval requests persist, deduplicate by task key, and grant only their exact operation once',async()=>{
 const dataDir=await mkdtemp(join(tmpdir(),'evopilot-approval-'));
 const registry=new Registry(dataDir);
 try {
  const project=registry.createProject('approval');
  const operation:ExecutionSpec={projectId:project.id,command:'python',args:['analysis.py'],cwd:project.workspace,cpus:2,idempotencyKey:'task-1-job'};
  const request=registry.createApprovalRequest({projectId:project.id,operation,reason:'Run requested population analysis',requestKey:'task-1:submit_job'});
  assert.equal(registry.createApprovalRequest({projectId:project.id,operation,reason:'Run requested population analysis',requestKey:'task-1:submit_job'}).id,request.id);
  assert.throws(()=>registry.createApprovalRequest({projectId:project.id,operation:{...operation,args:['changed.py']},reason:'changed',requestKey:'task-1:submit_job'}),/different operation/);
  assert.deepEqual(registry.getApprovalRequest(request.id),request);
  assert.deepEqual(registry.listApprovalRequests(project.id,'pending'),[request]);
  const approved=registry.resolveApprovalRequest(request.id,'approved','Approved once');
  assert.equal(approved.status,'approved');
  assert.throws(()=>registry.consumeApprovalRequest(request.id,{...operation,args:['different.py']}),/does not match/);
  registry.consumeApprovalRequest(request.id,operation);
  assert.throws(()=>registry.consumeApprovalRequest(request.id,operation),/already been used/);
  const reopened=new Registry(dataDir);
  try { assert.equal(reopened.getApprovalRequest(request.id)?.resolvedAt,approved.resolvedAt); }
  finally { reopened.close(); }
 } finally {
  registry.close();
  await rm(dataDir,{recursive:true,force:true});
 }
});

test('execution approval is bound to pre-approval input identity',async()=>{
 const dataDir=await mkdtemp(join(tmpdir(),'evopilot-approval-identity-'));
 const registry=new Registry(dataDir);
 const project=registry.createProject('approval input identity');
 const service=new ExecutionService(registry,undefined,{mode:'trusted-dedicated'});
 try {
  const input=join(project.workspace,'cohort.tsv');
  await writeFile(input,'version one');
  const spec:ExecutionSpec={projectId:project.id,command:process.execPath,args:['-e','process.exit(0)'],cwd:project.workspace,cpus:1,idempotencyKey:'approval-identity',inputs:[input]};
  const prepared=await service.prepareApprovalOperation(spec);
  const request=registry.createApprovalRequest({projectId:project.id,operation:prepared,reason:'Run with this input version',requestKey:'conversation:task'});
  registry.resolveApprovalRequest(request.id,'approved');
  await writeFile(input,'version two');
  await assert.rejects(service.submit({...spec,approvalId:request.id}),/changed while approval was pending/);
  assert.deepEqual(registry.listJobs(project.id),[]);
 } finally {
  await service.close();registry.close();await rm(dataDir,{recursive:true,force:true,maxRetries:10,retryDelay:100});
 }
});
