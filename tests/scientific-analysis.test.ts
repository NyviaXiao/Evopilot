import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
test('synthetic VCF produces real LD-pruned PCA coordinates, diversity and SVG',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'evopilot-science-'));
 try{
 await promisify(execFile)('python',['benchmarks/analyze.py','benchmarks/fixtures/tiny.vcf',dir]);
 const summary=JSON.parse(await readFile(join(dir,'summary.json'),'utf8'));
 assert.equal(summary.sample_count,6);assert.equal(summary.variant_count,8);
 assert.ok(summary.ld_pruned_variants>=2);assert.equal(summary.data_origin,'synthetic_fixture');
 assert.ok(summary.mean_expected_heterozygosity>0 && summary.mean_expected_heterozygosity<=0.5);
 const coords=(await readFile(join(dir,'pca.tsv'),'utf8')).trim().split('\n');assert.equal(coords.length,7);
 assert.match(await readFile(join(dir,'pca.svg'),'utf8'),/<svg/);
 }finally{await rm(dir,{recursive:true});}
});
