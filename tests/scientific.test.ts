import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectDataset, validateResult, inspectEnvironment } from '../scientific/inspectors.ts';
import { searchPapers, readPaper } from '../scientific/literature.ts';

test('bounded VCF inspection preserves unknown build and reports actual sample names', async () => {
 const dir=await mkdtemp(join(tmpdir(),'evopilot-inspect-'));
 try {
  const path=join(dir,'tiny.vcf');
  await writeFile(path,'##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\tS1\tS2\n1\t10\t.\tA\tG\t.\tPASS\t.\tGT\t0/1\t1/1\n');
  const result=await inspectDataset(path);
  assert.equal(result.format,'VCF'); assert.deepEqual(result.samples,['S1','S2']); assert.equal(result.reference,null);
  assert.equal(result.sampleCount,2);
 } finally {await rm(dir,{recursive:true});}
});
test('PLINK inspection checks all companion files', async () => {
 const dir=await mkdtemp(join(tmpdir(),'evopilot-plink-'));
 try {await writeFile(join(dir,'bad.bed'),Buffer.from([0x6c,0x1b,1])); await assert.rejects(inspectDataset(join(dir,'bad.bed')),/bim|fam/);}
 finally {await rm(dir,{recursive:true});}
});
test('validation reports nonempty output but does not claim scientific correctness',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'evopilot-result-'));
 try {const path=join(dir,'stats.tsv'); await writeFile(path,'population\tpi\nA\t0.2\n');
 const result=await validateResult(path); assert.equal(result.valid,true); assert.equal(result.scientificConclusion,'not_assessed');
 await writeFile(path,''); assert.equal((await validateResult(path)).valid,false);
 }finally{await rm(dir,{recursive:true});}
});
test('environment reports real Node version and missing software explicitly',async()=>{
 const result=await inspectEnvironment(); assert.equal(result.hostEnvironment.node,process.version); assert.equal(typeof result.hostEnvironment.cpus,'number');assert.equal(result.executionEnvironment.softwareVersions,'not_measured');
});
test('Europe PMC network boundary checks status and keeps source identifiers', async()=>{
 const fetcher=async(input: string|URL)=>{
  assert.match(String(input),/ebi\.ac\.uk/);
  return new Response(JSON.stringify({resultList:{result:[{id:'123',source:'MED',title:'PCA paper',doi:'10.1/test',authorString:'A',firstPublicationDate:'2020'}]}}));
 };
 const papers=await searchPapers('PCA',fetcher); assert.equal(papers[0].sourceId,'MED:123');
 assert.equal(papers[0].doi,'10.1/test');
 await assert.rejects(searchPapers('PCA',async()=>new Response('denied',{status:429})),/429/);
 await assert.rejects(readPaper('https://evil.test'),/identifier/);
});
