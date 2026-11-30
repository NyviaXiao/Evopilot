import {spawn} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {inspectEnvironment} from '../scientific/inspectors.ts';

// Run deterministic infrastructure/scientific fixtures. This never substitutes a fixture model for live LLM acceptance.
const destination=resolve(process.argv[2]??'benchmarks/results');await mkdir(destination,{recursive:true});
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
 {name:'authenticated-api-and-fixture-sse',file:'tests/api.test.ts'}
];
const results=[];
for(const item of cases) {
 const start=Date.now();const child=spawn(process.execPath,['--experimental-transform-types','--test',item.file],{stdio:['ignore','pipe','pipe'],windowsHide:true});
 let log='';child.stdout.on('data',chunk=>log+=chunk);child.stderr.on('data',chunk=>log+=chunk);
 const exitCode=await new Promise<number|null>((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
 const logPath=join(destination,item.name+'.log');await writeFile(logPath,log);
 results.push({...item,status:exitCode===0?'passed':'failed',exitCode,elapsedMs:Date.now()-start,log:logPath,tokens:null});
 console.log(`${item.name}: ${exitCode===0?'PASS':'FAIL'}`);
}
const report={recordedAt:new Date().toISOString(),scope:'local real computation + infrastructure fixtures; not live-model scientific E2E',environment:await inspectEnvironment(),results,pending:['live model autonomous code generation','live-model Pi parking/signal across a full agent restart','real model child conversation literature research','Linux enforced CPU/memory/filesystem/network limits','GNU Parallel --joblog/resume with installed binary'],tokenMeasurement:'unavailable for live provider: no configured credentials'};
await writeFile(join(destination,'latest.json'),JSON.stringify(report,null,2));
if(results.some(r=>r.status==='failed'))process.exitCode=1;
