import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDependencies} from '../server/bootstrap.ts';
import {createApp} from '../server/app.ts';
import {publicJob,publicEvent} from '../server/projection.ts';
import type {Job} from '../contracts/index.ts';
test('deep application connects memory curation/search and scoped harness view without live inference',async()=>{
 const dataDir=await mkdtemp(join(tmpdir(),'evopilot-deep-api-'));const context=await createDependencies({dataDir,apiToken:'deep-test-token',model:null,allowHostExecution:false});const app=createApp(context.dependencies);const headers={authorization:'Bearer deep-test-token'};
 try{
 const project=context.registry.createProject('Deep integrated workspace');const other=context.registry.createProject('Other project');const foreign=context.registry.createSession(other.id,'Foreign');
 const path=`/api/projects/${project.id}`;
 assert.equal((await app.inject({method:'PUT',url:path+'/memory/items/reference-build',headers,payload:{content:'参考基因组 GRCh38；已由用户确认。'}})).statusCode,200);
 const result=await app.inject({url:path+'/memory/search?query='+encodeURIComponent('参考基因组 GRCh38'),headers});assert.equal(result.statusCode,200);assert.match(result.body,/GRCh38/);
 await app.inject({method:'PUT',url:path+'/memory/items/unrelated',headers,payload:{content:'unrelated-memory-content'}});
 const memoryPath=result.json()[0].path as string;
 const memoryResource=await app.inject({url:path+'/resources?ref='+encodeURIComponent('memory://project/'+encodeURIComponent(memoryPath)+'#L1'),headers});
 assert.equal(memoryResource.statusCode,200);assert.match(memoryResource.body,/GRCh38/);assert.ok(!memoryResource.body.includes('unrelated-memory-content'));
 const harness=await app.inject({url:path+'/harness',headers});assert.equal(harness.statusCode,200);assert.ok(harness.json().profiles.length>=3);
 assert.equal((await app.inject({url:path+'/harness?sessionId='+foreign.id,headers})).statusCode,403);
 await writeFile(join(other.workspace,'private.txt'),'other-project-only');
 const privateArtifact=await context.services.registerArtifact(other.id,'private.txt');
 const foreignResource=await app.inject({url:path+'/resources?ref='+encodeURIComponent('artifact://'+privateArtifact.id),headers});
 assert.equal(foreignResource.statusCode,403);assert.ok(!foreignResource.body.includes('other-project-only'));
 assert.equal((await app.inject({method:'DELETE',url:path+'/memory/items/reference-build',headers})).statusCode,200);
 const deleted=await app.inject({url:path+'/memory/search?query=GRCh38',headers});assert.deepEqual(deleted.json(),[]);
 }finally{await app.close();await context.close();await rm(dataDir,{recursive:true});}
});
test('public job and event views omit environment secret values without changing persisted execution input',()=>{
 const raw={id:'job',projectId:'p',status:'pending',spec:{projectId:'p',command:'python',args:[],cpus:1,idempotencyKey:'key',environment:{API_KEY:'private-environment-value'}},createdAt:'now',logPath:'log',receiptPath:'receipt'} as Job;
 assert.equal(publicJob(raw).spec.environment!.API_KEY,'[redacted]');assert.equal(raw.spec.environment!.API_KEY,'private-environment-value');
 const event=publicEvent({id:1,projectId:'p',type:'approval.requested',data:{operation:raw.spec},createdAt:'now'});assert.ok(!JSON.stringify(event).includes('private-environment-value'));
});

test('session research API edits native state and reset preserves saved research facts',async()=>{
 const dataDir=await mkdtemp(join(tmpdir(),'evopilot-session-state-'));
 const context=await createDependencies({dataDir,apiToken:'session-state-test',model:null,allowHostExecution:false});
 const app=createApp(context.dependencies);const headers={authorization:'Bearer session-state-test'};
 try {
  const project=context.registry.createProject('native research');
  const session=context.registry.createSession(project.id,'first research');
  const url=`/api/sessions/${session.id}/research`;
  const initial=await app.inject({method:'PUT',url,headers,payload:{state:{objective:'Initial project objective'}}});
  assert.equal(initial.statusCode,200);assert.equal(initial.json().authority,'project_initial');
  const conversationId=await context.runtime.openSession({projectId:project.id,sessionId:session.id});
  context.registry.setSessionConversationId(session.id,conversationId);
  const saved=await app.inject({method:'PUT',url,headers,payload:{state:{objective:'Estimate diversity',confirmed_parameters:{build:'GRCh38'}}}});
  assert.equal(saved.statusCode,200);assert.equal(saved.json().authority,'native_conversation');
  assert.equal((await context.runtime.getResearchState(conversationId)).objective,'Estimate diversity');
  assert.equal(context.registry.getResearchState(project.id).objective,'Initial project objective');
  await context.runtime.contextControl({conversationId,action:'reset'});
  const restored=await app.inject({url,headers});assert.equal(restored.statusCode,200);
  assert.equal(restored.json().state.confirmed_parameters.build,'GRCh38');
 }finally{await app.close();await context.close();await rm(dataDir,{recursive:true});}
});
