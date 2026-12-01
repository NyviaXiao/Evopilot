import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {Registry} from '../scientific/registry.ts';
import {ExecutionService} from '../execution/service.ts';
import {createScientificServices} from '../scientific/services.ts';
test('declared relative inputs and outputs use the job cwd while staying inside its project',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'evopilot-cwd-'));const registry=new Registry(dir);const project=registry.createProject('Nested analysis');const service=new ExecutionService(registry);const scientific=createScientificServices(registry,service);
 try{
 const cwd=join(project.workspace,'analysis');await mkdir(cwd);await writeFile(join(cwd,'input.txt'),'actual input');
 const job=await service.submit({projectId:project.id,cwd,command:process.execPath,args:['-e',"require('node:fs').writeFileSync('result.txt',require('node:fs').readFileSync('input.txt'))"],cpus:1,idempotencyKey:'nested-outputs',inputs:['input.txt'],outputs:['result.txt']});
 const deadline=Date.now()+10000;while(!service.get(job.id).finishedAt&&Date.now()<deadline)await delay(25);
 assert.equal(job.spec.inputs![0],join(cwd,'input.txt'));assert.equal(job.spec.outputs![0],join(cwd,'result.txt'));
 await scientific.registerJobOutputs(service.get(job.id));assert.equal(registry.listArtifacts(project.id)[0].path,join(cwd,'result.txt'));
 }finally{await service.close();registry.close();await rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});
test('recovered native assistant events are idempotent by project session and native entry identity',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'evopilot-native-events-'));const registry=new Registry(dir);const project=registry.createProject('Recovered events');const session=registry.createSession(project.id,'Recovered');
 try{
 const data={role:'assistant',content:'Recovered actual answer',nativeEntryId:'123'};
 const first=registry.appendEvent(project.id,session.id,'chat.message',data);const repeated=registry.appendEvent(project.id,session.id,'chat.message',data);
 assert.equal(first.id,repeated.id);assert.equal(registry.listEvents(project.id).length,1);
 }finally{registry.close();await rm(dir,{recursive:true});}
});
