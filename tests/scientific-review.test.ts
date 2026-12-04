import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,stat,utimes,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {Registry} from '../scientific/registry.ts';
import {createScientificServices} from '../scientific/services.ts';
import {readPaper} from '../scientific/literature.ts';
import {inspectDataset,validateResult} from '../scientific/inspectors.ts';
import {captureExecutionIdentity} from '../execution/identity.ts';

test('inspection limits reject an oversized single VCF header line before accumulating it',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'evopilot-header-limit-'));const path=join(dir,'oversized.vcf');
 try{
  await writeFile(path,`##${'x'.repeat(1024*1024)}\n`);
  await assert.rejects(inspectDataset(path),/VCF header exceeds 1 MiB inspection limit/);
 }finally{await rm(dir,{recursive:true});}
});

test('VCF inspection stops counting bytes after the complete sample header',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'evopilot-header-stop-'));const path=join(dir,'large-record.vcf');
 try{
  await writeFile(path,`##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\n1\t${'1'.repeat(1024*1024)}\n`);
  const result=await inspectDataset(path);assert.equal(result.format,'VCF');
 }finally{await rm(dir,{recursive:true});}
});

test('JSON validation refuses documents above its memory bound',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'evopilot-json-limit-'));const path=join(dir,'oversized.json');
 try{
  await writeFile(path,`"${'x'.repeat(16*1024*1024)}"`);
  await assert.rejects(validateResult(path),/JSON result exceeds 16 MiB validation limit/);
 }finally{await rm(dir,{recursive:true});}
});

test('dataset identities and artifact input fingerprints use content hashes',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'evopilot-scientific-review-'));const registry=new Registry(dir);
 const project=registry.createProject('review');
 const execution={submit:async()=>{throw new Error('not used');},get:()=>{throw new Error('not used');},logs:async()=>'',cancel:async()=>{throw new Error('not used');}};
 const services=createScientificServices(registry,execution);const input=join(project.workspace,'input.txt');const output=join(project.workspace,'result.tsv');
 try{
  await writeFile(input,'AAAA');await writeFile(output,'value\n1\n');
  const dataset=await services.inspectDataset(project.id,input) as {version:string};
  const original=await stat(input);await writeFile(input,'BBBB');await utimes(input,original.atime,original.mtime);
  const changed=await services.inspectDataset(project.id,input) as {version:string};
  assert.notEqual(changed.version,dataset.version);
  assert.match(changed.version,/^sha256:[a-f0-9]{64}$/);

  await writeFile(input,'AAAA');
  const sha256=createHash('sha256').update('AAAA').digest('hex');
  const job={id:'job-review',projectId:project.id,status:'succeeded' as const,createdAt:new Date().toISOString(),logPath:'',receiptPath:'',spec:{projectId:project.id,command:'python',args:[],inputs:[input],cpus:1,idempotencyKey:'review'}};
  const artifact=await services.registerArtifact(project.id,output,job);
  assert.deepEqual(artifact.provenance.inputs,[]);
  assert.equal(artifact.provenance.lineageComplete,false);
  assert.equal(artifact.provenance.automaticReuse,false);
  const executionIdentity=await captureExecutionIdentity(job.spec,project.workspace,project.workspace);
  const receiptPath=join(project.workspace,'verified.receipt.json');
  await writeFile(receiptPath,JSON.stringify({identityStatus:'verified'}));
  await writeFile(input,'BBBB');
  const verifiedArtifact=await services.registerArtifact(project.id,output,{...job,id:'job-verified',receiptPath,spec:{...job.spec,executionIdentity}});
  assert.deepEqual(verifiedArtifact.provenance.inputs,[{path:input,companions:[{path:input,sizeBytes:4,sha256}]}]);
  assert.equal(verifiedArtifact.provenance.lineageComplete,true);
  const inputDirectory=join(project.workspace,'input-directory');await mkdir(inputDirectory);
  const directoryJob={...job,id:'job-directory',spec:{...job.spec,inputs:[inputDirectory]}};
  const directoryArtifact=await services.registerArtifact(project.id,output,directoryJob);
  assert.deepEqual(directoryArtifact.provenance.inputs,[]);
  assert.equal(directoryArtifact.provenance.lineageComplete,false);
  await assert.rejects(captureExecutionIdentity(directoryJob.spec,project.workspace,project.workspace),/not a regular file/);
 }finally{registry.close();await rm(dir,{recursive:true});}
});

test('full-text response reads stop at the documented byte bound',async()=>{
 let cancelled=false;
 const response=new Response(new ReadableStream<Uint8Array>({
  pull(controller){controller.enqueue(new Uint8Array(64*1024).fill(97));},
  cancel(){cancelled=true;}
 }));
 const paper=await readPaper('PMC:PMC123',async()=>response) as {text:string;truncated:boolean};
 assert.equal(paper.text.length,120000);assert.equal(paper.truncated,true);assert.equal(cancelled,true);
});

test('search responses above the byte bound are rejected',async()=>{
 const response=new Response(new ReadableStream<Uint8Array>({
  pull(controller){controller.enqueue(new Uint8Array(64*1024).fill(97));}
 }));
 const {searchPapers}=await import('../scientific/literature.ts');
 await assert.rejects(searchPapers('PCA',async()=>response),/exceeds 2097152 bytes/);
});
