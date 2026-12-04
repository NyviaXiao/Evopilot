import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {makeTasks,defaultParameters,reference,scoreTask,traceMetrics,traceChecks,type Trace} from '../benchmarks/tasks.ts';

test('16 distinct live tasks and independent synthetic reference',async()=>{
 const tasks=makeTasks(defaultParameters);
 assert.equal(tasks.length,16);assert.equal(new Set(tasks.map(t=>t.id)).size,16);
 const expected=reference(await readFile('benchmarks/fixtures/tiny.vcf','utf8'),defaultParameters);
 assert.equal(expected.sample_count,6);assert.equal(expected.variant_count,8);
 assert.equal(expected.observed_heterozygosity,18/48);
 assert.equal(expected.allele_frequencies.length,8);
 assert.ok(tasks.every(t=>t.prompts.length&&t.rubric.length));
});

test('scoring checks numeric values, source content, and parseable products rather than file existence',async()=>{
 const expected=reference(await readFile('benchmarks/fixtures/tiny.vcf','utf8'),defaultParameters);
 const task=makeTasks(defaultParameters).find(t=>t.id==='diversity')!;
 const files={'result.json':JSON.stringify(expected),'analysis.py':'print("computed")','methods.md':'Synthetic fixture. Per locus; no genome-wide inference.'};
 assert.ok(scoreTask(task,files,expected).every(c=>c.passed));
 assert.ok(scoreTask(task,{...files,'result.json':JSON.stringify({...expected,observed_heterozygosity:0})},expected).some(c=>!c.passed));
 assert.ok(scoreTask(task,{...files,'analysis.py':''},expected).some(c=>!c.passed));
});

test('absent trace stays null and never borrows global session usage',()=>{
 assert.deepEqual(traceMetrics(null,['request-1']),{usage:null,usageScope:'request_assigned_model_spans_only',hasUnattributedModelUsage:null,modelCalls:null,toolErrors:null,recoveries:null,runIds:[]});
});

test('usage selects requested runs and linked child runs exactly once, excluding tool billing and sibling tasks',()=>{
 const usage={input:10,output:2,cacheRead:3,cacheWrite:4,totalTokens:19,cost:0.01,costSource:'provider'};
 const metric=traceMetrics({runs:[{id:'one',requestId:'r1'},{id:'two',requestId:'r2'},{id:'child',rootRunId:'one'}],spans:[{id:'a',kind:'model',runId:'one',status:'succeeded',usage},{id:'b',kind:'model',runId:'child',status:'succeeded',usage},{id:'c',kind:'model',runId:'two',status:'succeeded',usage},{id:'d',kind:'tool',runId:'one',status:'failed',usage}]},['r1']);
 assert.equal(metric.modelCalls,2);assert.equal(metric.usage?.totalTokens,38);assert.equal(metric.usage?.cost,0.02);assert.equal(metric.toolErrors,1);assert.equal(metric.recoveries,null);
 assert.deepEqual(metric.runIds,['one','child']);
 const partial=traceMetrics({runs:[{id:'one',requestId:'r1'}],spans:[{id:'a',kind:'model',runId:'one',status:'succeeded',usage:null}]},['r1']);assert.equal(partial.usage,null);
 const unknownCost=traceMetrics({runs:[{id:'one',requestId:'r1'}],spans:[{id:'a',kind:'model',runId:'one',status:'succeeded',usage:{...usage,cost:null,costSource:'unknown'}}]},['r1']);assert.equal(unknownCost.usage?.cost,null);assert.equal(unknownCost.usage?.totalTokens,19);
 const compacted=traceMetrics({runs:[{id:'one',requestId:'r1'}],spans:[{id:'a',kind:'model',runId:'one',status:'succeeded',usage},{id:'compaction',kind:'model',status:'completed',usage}]},['r1']);assert.equal(compacted.hasUnattributedModelUsage,true);assert.equal(compacted.usage?.totalTokens,19);assert.equal(compacted.modelCalls,1);
});

test('default live entry is a credential-free no-network NOT RUN report in three formats',async()=>{
 const destination=await mkdtemp(join(tmpdir(),'evopilot-benchmark-'));
 try{
  await promisify(execFile)(process.execPath,['--experimental-transform-types','benchmarks/live.ts','--out',destination],{env:{...process.env,EVOPILOT_URL:'invalid-url',EVOPILOT_API_TOKEN:''}});
  const report=JSON.parse(await readFile(join(destination,'report.json'),'utf8'));
  assert.equal(report.results.length,16);assert.ok(report.results.every((r:{status:string;usage:unknown})=>r.status==='NOT RUN'&&r.usage===null));
  assert.match(await readFile(join(destination,'report.csv'),'utf8'),/NOT RUN/);assert.match(await readFile(join(destination,'report.md'),'utf8'),/not live scientific acceptance/);
 }finally{await rm(destination,{recursive:true});}
});

test('memory capability requires successful task-owned tool evidence, not a numeric claim or sibling call',()=>{
 const task=makeTasks(defaultParameters).find(t=>t.id==='memory-revision')!;
 const trace={runs:[],spans:[{id:'other',kind:'tool',runId:'sibling',name:'search_memory',status:'completed',usage:null},{id:'failed',kind:'tool',runId:'own',name:'update_memory',status:'failed',usage:null}]};
 assert.ok(traceChecks(task,trace,['own']).every(c=>!c.passed));
 trace.spans.push({id:'read',kind:'tool',runId:'own',name:'search_memory',status:'completed',usage:null},{id:'write',kind:'tool',runId:'own',name:'update_memory',status:'completed',usage:null});
 assert.ok(traceChecks(task,trace,['own']).every(c=>c.passed));
});

test('resume observes native done status without resubmitting a model request',async()=>{
 const workspace=await mkdtemp(join(tmpdir(),'evopilot-benchmark-resume-'));const requests:string[]=[];
 let trace:Trace={runs:[{id:'run',requestId:'saved-request',status:'done'}],spans:[{id:'model',kind:'model',runId:'run',status:'succeeded',usage:null}]};
 const server=createServer((request,response)=>{requests.push(`${request.method} ${request.url}`);response.setHeader('content-type','application/json');response.end(JSON.stringify(request.url?.includes('unified-trace')?trace:[]));});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const resultDir=join(workspace,'results/diversity');await mkdir(resultDir,{recursive:true});
  await writeFile(join(resultDir,'result.json'),JSON.stringify(reference(await readFile('benchmarks/fixtures/tiny.vcf','utf8'),defaultParameters)));
  await writeFile(join(resultDir,'analysis.py'),'print("independent HTTP resume fixture")');await writeFile(join(resultDir,'methods.md'),'Synthetic fixture only. This is a test of observation, with no scientific inference.');
  const prior=join(workspace,'prior.json'),out=join(workspace,'out');await writeFile(prior,JSON.stringify({schemaVersion:1,scope:'live scientific agent; synthetic fixtures',parameters:defaultParameters,results:[{id:'diversity',projectId:'p',sessionId:'s',workspace,requestIds:['saved-request'],runCompleted:false,status:'TIMEOUT'}]}));
  await promisify(execFile)(process.execPath,['--experimental-transform-types','benchmarks/live.ts','--resume-report',prior,'--out',out],{env:{...process.env,EVOPILOT_URL:`http://127.0.0.1:${(server.address() as {port:number}).port}`,EVOPILOT_API_TOKEN:'explicit-http-fixture'}});
  const report=JSON.parse(await readFile(join(out,'report.json'),'utf8'));assert.equal(report.results[0].status,'AUTOMATIC PASS; REVIEW REQUIRED');assert.equal(report.results[0].modelCalls,1);assert.equal(report.results[0].usage,null);
  assert.deepEqual(requests,['GET /api/sessions/s/unified-trace?format=json','GET /api/projects/p/artifacts']);
  const memoryDir=join(workspace,'results/memory-revision');await mkdir(memoryDir,{recursive:true});
  await writeFile(join(memoryDir,'result.json'),JSON.stringify({memory_threshold:0.2}));
  await writeFile(join(memoryDir,'analysis.py'),'print("synthetic memory observation fixture")');await writeFile(join(memoryDir,'methods.md'),'Synthetic fixture only. The last saved request was never accepted as a root run.');
  trace={runs:[{id:'first',requestId:'memory-first',status:'done'},{id:'second',requestId:'memory-second',status:'done'},{id:'child',requestId:'memory-third',rootRunId:'second',status:'done'}],spans:[{id:'read',kind:'tool',name:'search_memory',runId:'second',status:'completed',usage:null},{id:'update',kind:'tool',name:'update_memory',runId:'second',status:'completed',usage:null}]};
  await writeFile(prior,JSON.stringify({schemaVersion:1,scope:'live scientific agent; synthetic fixtures',parameters:defaultParameters,results:[{id:'memory-revision',projectId:'p',sessionId:'s',workspace,requestIds:['memory-first','memory-second','memory-third'],runCompleted:false,status:'TIMEOUT'}]}));
  await assert.rejects(promisify(execFile)(process.execPath,['--experimental-transform-types','benchmarks/live.ts','--resume-report',prior,'--out',out],{env:{...process.env,EVOPILOT_URL:`http://127.0.0.1:${(server.address() as {port:number}).port}`,EVOPILOT_API_TOKEN:'explicit-http-fixture'}}),{code:1});
  const incomplete=JSON.parse(await readFile(join(out,'report.json'),'utf8'));assert.equal(incomplete.results[0].status,'INCOMPLETE; REVIEW TRACE');assert.equal(incomplete.results[0].runCompleted,false);assert.equal(incomplete.results[0].automaticPassed,incomplete.results[0].automaticTotal);
  assert.deepEqual(requests,['GET /api/sessions/s/unified-trace?format=json','GET /api/projects/p/artifacts','GET /api/sessions/s/unified-trace?format=json','GET /api/projects/p/artifacts']);
 }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));await rm(workspace,{recursive:true});}
});
