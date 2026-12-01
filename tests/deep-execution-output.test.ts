import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Job } from '../contracts/index.ts';
import { Registry } from '../scientific/registry.ts';
import { createScientificServices } from '../scientific/services.ts';

test('one missing job output does not prevent other valid outputs from being registered', async () => {
 const dataDir=await mkdtemp(join(tmpdir(),'evopilot-output-ledger-'));
 const registry=new Registry(dataDir);
 try {
  const project=registry.createProject('partial outputs');
  await mkdir(join(project.workspace,'results'));
  await writeFile(join(project.workspace,'results','first.tsv'),'sample\tvalue\nA\t1\n');
  await writeFile(join(project.workspace,'results','last.tsv'),'sample\tvalue\nB\t2\n');
  const job:Job={
   id:'job-partial-output',projectId:project.id,status:'succeeded',createdAt:new Date().toISOString(),
   logPath:join(dataDir,'job.log'),receiptPath:join(dataDir,'job.receipt.json'),
   spec:{projectId:project.id,command:'fixture',args:[],cwd:project.workspace,cpus:1,idempotencyKey:'partial-output',outputs:['results/first.tsv','results/missing.tsv','results/last.tsv']},
  };
  const executor={submit:async()=>job,get:()=>job,logs:async()=>'',cancel:async()=>job};
  await createScientificServices(registry,executor).registerJobOutputs(job);
  assert.deepEqual(registry.listArtifacts(project.id).map((artifact)=>artifact.name),['first.tsv','last.tsv']);
  const failures=registry.listEvents(project.id).filter((event)=>event.type==='artifact.validation_failed');
  assert.equal(failures.length,1);
  assert.equal((failures[0]!.data as {path:string}).path,join(project.workspace,'results','missing.tsv'));
 } finally {
  registry.close();
  await rm(dataDir,{recursive:true,force:true});
 }
});
