import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createModelConfiguration,validateModelConfiguration, type ModelConfiguration} from '../server/model-configuration.ts';
import {createMemoryStoreOptions} from '../server/memory-configuration.ts';

test('native catalog selection and custom boundary fail clearly without inference',()=>{
 assert.equal(createModelConfiguration({}).model,undefined);
 const native=createModelConfiguration({model:{provider:'zai',modelId:'glm-4.7'}});
 assert.equal(native.models.getModel('zai','glm-4.7')?.api,'openai-completions');
 const override=createModelConfiguration({model:{provider:'openai',modelId:'gpt-4.1',baseURL:'http://127.0.0.1:1/v1',keyEnv:'FIXTURE_KEY'}});
 assert.equal(override.models.getModel('openai','gpt-4.1')?.api,'openai-responses');
 assert.equal(override.models.getModel('openai','gpt-4.1')?.baseUrl,'http://127.0.0.1:1/v1');
 assert.throws(()=>createModelConfiguration({model:{provider:'unknown',modelId:'x'}}),/Unknown Pi provider/);
 assert.throws(()=>createModelConfiguration({model:{provider:'openai-compatible',modelId:'x'}}),/Custom model requires/);
 assert.throws(()=>validateModelConfiguration({provider:'zai',modelId:'x',tools:false}),/tool calling/);
 assert.throws(()=>validateModelConfiguration({provider:'zai',modelId:'x',maxRetries:6}),/between 0 and 5/);
 assert.throws(()=>validateModelConfiguration({provider:'zai',modelId:'x',baseURL:'https://secret@example.com/v1'}),/without credentials/);
});

test('real Pi HTTP adapter streams tools and usage, bounds 429 retry, and shares compatible embeddings',async()=>{
 const requests:{path:string;body:any}[]=[];
 let failures=1;
 const server=createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;
  requests.push({path:req.url!,body:JSON.parse(body)});
  assert.equal(req.headers.authorization,'Bearer fixture-only');
  if(req.url==='/v1/embeddings'){
   res.setHeader('content-type','application/json');res.end(JSON.stringify({data:[{embedding:[0.2,-0.1]}]}));return;
  }
  if(failures>0){failures--;res.writeHead(429,{'retry-after-ms':'1','content-type':'application/json'});res.end(JSON.stringify({error:{message:'fixture rate limit',type:'rate_limit_error'}}));return;}
  res.writeHead(200,{'content-type':'text/event-stream'});
  const chunks=[
   {choices:[{index:0,delta:{role:'assistant',content:'checking '},finish_reason:null}]},
   {choices:[{index:0,delta:{tool_calls:[{index:0,id:'call_fixture',type:'function',function:{name:'inspect',arguments:'{"path":'}}]},finish_reason:null}]},
   {choices:[{index:0,delta:{tool_calls:[{index:0,function:{arguments:'"tiny.vcf"}'}}]},finish_reason:null}]},
   {choices:[{index:0,delta:{},finish_reason:'tool_calls'}],usage:{prompt_tokens:12,completion_tokens:8,total_tokens:20}},
  ];
  for(const chunk of chunks)res.write(`data: ${JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model:'fixture',...chunk})}\n\n`);
  res.end('data: [DONE]\n\n');
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const baseURL=`http://127.0.0.1:${(server.address() as {port:number}).port}/v1`;
 const prior=process.env.EVOPILOT_FIXTURE_KEY;process.env.EVOPILOT_FIXTURE_KEY='fixture-only';
 try{
  const config:ModelConfiguration={provider:'openai-compatible',modelId:'fixture',baseURL,keyEnv:'EVOPILOT_FIXTURE_KEY',contextWindow:8192,maxTokens:1024,input:['text'],reasoning:false,tools:true,maxRetries:1};
  const {models}=createModelConfiguration({model:config});const model=models.getModel(config.provider,config.modelId)!;
  const stream=models.streamSimple(model,{messages:[{role:'user',content:'inspect',timestamp:1}],tools:[{name:'inspect',description:'inspect file',parameters:{type:'object',properties:{path:{type:'string'}},required:['path']}}]});
  const events=[];for await(const event of stream)events.push(event.type);
  const message=await stream.result();
  assert.equal(message.stopReason,'toolUse');assert.ok(events.includes('text_delta'));assert.ok(events.includes('toolcall_end'));
  assert.equal(message.usage.input,12);assert.equal(message.usage.output,8);
  assert.deepEqual(message.content.find(block=>block.type==='toolCall')?.arguments,{path:'tiny.vcf'});
  assert.equal(requests.length,2);assert.equal(requests[1].body.model,'fixture');assert.equal(requests[1].body.tools[0].function.name,'inspect');
  failures=3;const failed=await models.completeSimple(model,{messages:[{role:'user',content:'fail',timestamp:1}]});
  assert.equal(failed.stopReason,'error');assert.equal(requests.length,4);assert.match(failed.errorMessage!,/429/);
  failures=0;
  const zai=createModelConfiguration({model:{...config,provider:'zai',modelId:'glm-4.7-flash',reasoning:true}}).models;
  const zaiMessage=await zai.completeSimple(zai.getModel('zai','glm-4.7-flash')!,{messages:[{role:'user',content:'inspect',timestamp:1}],tools:[{name:'inspect',description:'inspect file',parameters:{type:'object',properties:{path:{type:'string'}},required:['path']}}]});
  assert.equal(zaiMessage.stopReason,'toolUse');assert.equal(zaiMessage.usage.input,12);
  assert.equal(requests[4].body.model,'glm-4.7-flash');
  const embedding=createMemoryStoreOptions({memory:{embeddings:{provider:'openai-compatible',baseURL,keyEnv:'EVOPILOT_FIXTURE_KEY',model:'embedding-fixture'}}}).embed!;
  assert.deepEqual(await embedding.embed('query'),[0.2,-0.1]);assert.match(embedding.id,/127\.0\.0\.1/);
 }finally{
  if(prior===undefined)delete process.env.EVOPILOT_FIXTURE_KEY;else process.env.EVOPILOT_FIXTURE_KEY=prior;
  server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
 }
});
