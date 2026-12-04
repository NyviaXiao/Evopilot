import {spawn} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {inspectEnvironment} from '../scientific/inspectors.ts';
import {writeReport} from './report.ts';

// Run deterministic infrastructure/scientific fixtures. This never substitutes a fixture model for live LLM acceptance.
const args=process.argv.slice(2);
if(args.includes('--help')){console.log('Usage: npm run benchmark -- [destination] [--only case-name[,case-name]]\nEngineering fixtures only; no live model calls. Default output work/final-benchmark/fixtures-<timestamp>. Each test has a 60s timeout; process limit 120s.');process.exit(0);}
const onlyIndex=args.indexOf('--only');if(onlyIndex>=0&&!args[onlyIndex+1])throw new Error('--only requires case names');
const only=onlyIndex<0?undefined:args[onlyIndex+1].split(',');
const destination=resolve(args[0]&&!args[0].startsWith('--')?args[0]:`work/final-benchmark/fixtures-${Date.now()}`);await mkdir(destination,{recursive:true});
const cases=[
 {name:'dataset-inspection-validation-and-literature-boundary',file:'tests/scientific.test.ts'},
 {name:'scientific-boundaries-provenance-and-bounded-io',file:'tests/scientific-review.test.ts'},
 {name:'real-synthetic-ld-pca-diversity-plot',file:'tests/scientific-analysis.test.ts'},
 {name:'dataset-artifact-provenance',file:'tests/scientific-services.test.ts'},
 {name:'skills-and-cross-session-markdown-memory',file:'tests/agent-resources.test.ts'},
 {name:'native-pi-harness-with-explicit-fixture-provider',file:'tests/agent-runtime.test.ts'},
 {name:'native-write-edit-python-and-artifact-with-fixture-provider',file:'tests/native-coding.test.ts'},
 {name:'job-idempotency-and-cancellation',file:'tests/execution-service.test.ts'},
 {name:'cwd-paths-and-recovered-event-idempotency',file:'tests/execution-paths.test.ts'},
 {name:'production-bootstrap-and-invalid-output-reporting',file:'tests/bootstrap.test.ts'},
 {name:'api-process-exit-and-independent-worker-recovery',file:'tests/recovery.test.ts'},
 {name:'authenticated-api-and-fixture-sse',file:'tests/api.test.ts'},
 {name:'core-context',file:'tests/core-context.test.ts'},
 {name:'core-memory',file:'tests/core-memory.test.ts'},
 {name:'core-memory-extension',file:'tests/core-memory-extension.test.ts'},
 {name:'core-subagent',file:'tests/core-subagent.test.ts'},
 {name:'core-api',file:'tests/core-api.test.ts'},
 {name:'core-codemode-recovery',file:'tests/core-codemode-recovery.test.ts'},
 {name:'core-unified-trace',file:'tests/unified-trace.test.ts'},
 {name:'context-builder',file:'tests/context-builder.test.ts'},
 {name:'benchmark-contracts',file:'tests/benchmark.test.ts'}
];
if(only?.some(name=>!cases.some(item=>item.name===name)))throw new Error('Unknown --only case name');
const results:Array<{id:string;status:string;[key:string]:unknown}>=[];
for(const item of cases.filter(item=>!only||only.includes(item.name))) {
 const start=Date.now();const child=spawn(process.execPath,['--experimental-transform-types','--test','--test-timeout=60000',item.file],{stdio:['ignore','pipe','pipe'],windowsHide:true,timeout:120000});
 let log='';child.stdout.on('data',chunk=>log+=chunk);child.stderr.on('data',chunk=>log+=chunk);
 const exitCode=await new Promise<number|null>((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
 const logPath=join(destination,item.name+'.log');await writeFile(logPath,log);
 results.push({...item,id:item.name,category:item.name.startsWith('core-')||item.name==='context-builder'?'core-engineering-fixture':'engineering-fixture',status:exitCode===0?'passed':'failed',exitCode,elapsedMs:Date.now()-start,log:logPath,tokens:null,usage:null,modelCalls:null,toolErrors:null,recoveries:null,scientificQuality:'not_assessed'});
 console.log(`${item.name}: ${exitCode===0?'PASS':'FAIL'}`);
}
const report={schemaVersion:1 as const,recordedAt:new Date().toISOString(),scope:'local real computation + infrastructure fixtures; not live-model scientific E2E',environment:await inspectEnvironment(),results,unselected:cases.filter(item=>!results.some(r=>r.id===item.name)).map(item=>({id:item.name,status:'NOT RUN'})),pending:['live model autonomous code generation','live-model Pi parking/signal across a full agent restart','real model child conversation literature research','Linux enforced CPU/memory/filesystem/network limits','GNU Parallel --joblog/resume with installed binary'],tokenMeasurement:'not measured; fixture model calls are not live provider measurements'};
await writeFile(join(destination,'latest.json'),JSON.stringify(report,null,2));
await writeReport(destination,report);
if(results.some(r=>r.status==='failed'))process.exitCode=1;
