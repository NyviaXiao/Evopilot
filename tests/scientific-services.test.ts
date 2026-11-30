import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Registry} from '../scientific/registry.ts';
import {createScientificServices} from '../scientific/services.ts';
test('scientific services register real data/output hashes and reject outside project paths',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'evopilot-services-'));const registry=new Registry(dir);
 const project=registry.createProject('Services');
 const execution={submit:async()=>{throw new Error('not used');},get:()=>{throw new Error('not used');},logs:async()=>'',cancel:async()=>{throw new Error('not used');}};
 const services=createScientificServices(registry,execution);
 try{
 const path=join(project.workspace,'data.vcf');await writeFile(path,'##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\n');
 await services.inspectDataset(project.id,path);assert.equal(registry.listDatasets(project.id).length,1);
 await assert.rejects(services.inspectDataset(project.id,join(dir,'private')),/outside/);
 await writeFile(join(project.workspace,'result.tsv'),'sample\tvalue\nA\t1\n');
 const artifact=await services.registerArtifact(project.id,'result.tsv');assert.equal(artifact.sha256.length,64);assert.equal(artifact.validation,'file_integrity_passed');
 assert.equal((await services.inspectArtifact(artifact.id) as any).currentHashMatches,true);
 await writeFile(join(project.workspace,'result.tsv'),'changed');assert.equal((await services.inspectArtifact(artifact.id) as any).currentHashMatches,false);
 }finally{registry.close();await rm(dir,{recursive:true});}
});
