import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createDependencies} from '../server/bootstrap.ts';
import {createApp} from '../server/app.ts';
test('production bootstrap connects persistent API resources without silently enabling host execution or fake inference',async()=>{
 const dataDir=await mkdtemp(join(tmpdir(),'evopilot-bootstrap-'));
 const context=await createDependencies({dataDir,apiToken:'test-bootstrap-token',allowHostExecution:false,model:null});
 const app=createApp(context.dependencies);const headers={authorization:'Bearer test-bootstrap-token'};
 try{
 const project=(await app.inject({method:'POST',url:'/api/projects',headers,payload:{name:'Integrated project'}})).json();
 const session=(await app.inject({method:'POST',url:`/api/projects/${project.id}/sessions`,headers,payload:{title:'Persistent research'}})).json();
 assert.equal((await app.inject({url:'/api/projects',headers})).json()[0].id,project.id);
 assert.equal((await app.inject({method:'POST',url:`/api/sessions/${session.id}/chat`,headers,payload:{message:'Analyze data'}})).statusCode,503);
 const job=await app.inject({method:'POST',url:`/api/projects/${project.id}/jobs`,headers,payload:{command:process.execPath,args:['-e','console.log(1)'],cpus:1,idempotencyKey:'not-authorized'}});
 assert.equal(job.statusCode,403);
 const skills=(await app.inject({url:`/api/projects/${project.id}/skills`,headers})).json();assert.ok(skills.some((s:{name:string})=>s.name==='population-structure'));
 await app.inject({method:'POST',url:`/api/projects/${project.id}/memory`,headers,payload:{content:'Reference build remains unknown.'}});
 assert.match((await app.inject({url:`/api/projects/${project.id}/memory`,headers})).json().content,/unknown/);
 }finally{await app.close();await context.close();await rm(dataDir,{recursive:true});}
});

test('successful process with missing output reports validation failure and still delivers completion',async()=>{
 const dataDir=await mkdtemp(join(tmpdir(),'evopilot-missing-output-'));
 const context=await createDependencies({dataDir,apiToken:'test-token',allowHostExecution:true,model:null});
 try{
 const project=context.registry.createProject('Missing output');
 const job=await context.dependencies.services.submitJob({projectId:project.id,command:process.execPath,args:['-e','console.log("no declared output produced")'],cpus:1,idempotencyKey:'missing-output',outputs:['absent.tsv']});
 const deadline=Date.now()+12000;
 while(Date.now()<deadline){context.execution.reconcile();if(context.registry.listEvents(project.id).some(e=>e.type==='artifact.validation_failed')&&context.registry.getPendingOutbox().length===0)break;await delay(25);}
 assert.equal(context.execution.get(job.id).status,'succeeded');
 assert.ok(context.registry.listEvents(project.id).some(e=>e.type==='artifact.validation_failed'));
 assert.equal(context.registry.getPendingOutbox().length,0);
 assert.equal(context.registry.listArtifacts(project.id).length,0);
 }finally{await context.close();await rm(dataDir,{recursive:true});}
});

test('explicitly disabled model cannot inherit ambient provider configuration',async()=>{
 const dataDir=await mkdtemp(join(tmpdir(),'evopilot-no-ambient-model-'));
 const previousProvider=process.env.EVOPILOT_PROVIDER,previousModel=process.env.EVOPILOT_MODEL;
 process.env.EVOPILOT_PROVIDER='ambient-provider-must-not-be-used';process.env.EVOPILOT_MODEL='ambient-model';
 const context=await createDependencies({dataDir,apiToken:'test-token',model:null});
 try{const status=await context.runtime.status();assert.equal(status.ready,false);assert.equal(status.provider,undefined);assert.match(status.message!,/Configure a Pi AI provider and model/);}
 finally{await context.close();await rm(dataDir,{recursive:true});if(previousProvider===undefined)delete process.env.EVOPILOT_PROVIDER;else process.env.EVOPILOT_PROVIDER=previousProvider;if(previousModel===undefined)delete process.env.EVOPILOT_MODEL;else process.env.EVOPILOT_MODEL=previousModel;}
});
