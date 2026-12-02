import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createModels,fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai';
import {Registry} from '../scientific/registry.ts';
import {ExecutionService} from '../execution/service.ts';
import {createScientificServices} from '../scientific/services.ts';
import {createAgentRuntime} from '../agent/runtime.ts';

test('explicit fixture provider drives real Pi write/edit/bash Python execution and hashed artifact registration',{timeout:20000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'evopilot-native-code-'));const registry=new Registry(dir);
 const project=registry.createProject('Native coding fixture');const session=registry.createSession(project.id,'Native coding');const execution=new ExecutionService(registry);
 const services=createScientificServices(registry,execution);const faux=fauxProvider();const models=createModels();models.setProvider(faux.provider);
 faux.setResponses([
  fauxAssistantMessage(fauxToolCall('write',{path:'scripts/analysis.py',content:'import json\nfrom pathlib import Path\nvalue = 1\nPath("native-result.json").write_text(json.dumps({"computed": value}))\n'}),{stopReason:'toolUse'}),
  fauxAssistantMessage(fauxToolCall('edit',{path:'scripts/analysis.py',edits:[{oldText:'value = 1',newText:'value = 2'}]}),{stopReason:'toolUse'}),
  fauxAssistantMessage(fauxToolCall('bash',{command:'python scripts/analysis.py',timeout:10}),{stopReason:'toolUse'}),
  fauxAssistantMessage(fauxToolCall('codemode',{code:'return await tools.register_artifact({path:"native-result.json"});'}),{stopReason:'toolUse'}),
  fauxAssistantMessage('Fixture-driven native execution finished; no live model reasoning was tested.')
 ]);
 const runtime=createAgentRuntime({dataDir:join(dir,'agent'),services,registerArtifact:services.registerArtifact,models,model:{provider:faux.provider.id,modelId:faux.models[0].id},allowHostExecution:true});
 try{
 const conversationId=await runtime.openSession({projectId:project.id,sessionId:session.id});
 await runtime.runAgent({projectId:project.id,sessionId:session.id,conversationId,prompt:'Exercise native file creation, editing and Python execution.'});
 assert.match(await readFile(join(project.workspace,'scripts/analysis.py'),'utf8'),/value = 2/);
 assert.equal(JSON.parse(await readFile(join(project.workspace,'native-result.json'),'utf8')).computed,2);
 const [artifact]=registry.listArtifacts(project.id);assert.ok(artifact);assert.equal(artifact.sha256.length,64);assert.equal(artifact.validation,'file_integrity_passed');
 assert.equal((artifact.provenance.registrationContext as {conversationId:string}).conversationId,conversationId);
 assert.equal(artifact.provenance.lineageComplete,false);assert.equal(artifact.provenance.scientificConclusion,'not_assessed');
 assert.equal((await runtime.readResource(project.id,`artifact://${artifact.id}`)).eof,true);
 }finally{await runtime.close();await execution.close();registry.close();await rm(dir,{recursive:true,maxRetries:10,retryDelay:100});}
});
