import {mkdir,copyFile,writeFile,appendFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {defaultParameters,makeTasks,reference,scoreTask,traceMetrics,traceChecks,type Parameters,type Trace} from './tasks.ts';
import {writeReport,type Report} from './report.ts';

// Help/dry-run are safe without credentials. --run is the explicit live-provider opt-in.
const args=process.argv.slice(2);
if(args.includes('--help')){
 console.log(`Usage: npm run acceptance:live -- [task-id|all] [--config file.json] [--out directory] [--run]\n       npm run acceptance:live -- --resume-report report.json [--out directory]\nDefault: dry-run, all tasks NOT RUN, no API/model calls. --run explicitly authorizes configured provider calls.\nConfig: seed, ldR2, permutations, bootstrapRepeats, timeoutMs.\nRequires local API, EVOPILOT_API_TOKEN, configured live model and controlled backend. Human approvals stay pending until resolved in Web UI.\n--resume-report only re-reads trace/artifacts for prior sessions; never resubmits chat. Timeout aborts observation, not durable jobs.\nTasks: ${makeTasks(defaultParameters).map(t=>t.id).join(', ')}`);process.exit(0);
}
function option(name:string){const index=args.indexOf(name);if(index<0)return undefined;if(!args[index+1]||args[index+1].startsWith('--'))throw new Error(`${name} requires a value`);return args[index+1];}
const known=['--run','--config','--out','--resume-report'];for(const arg of args.filter(a=>a.startsWith('--')))if(!known.includes(arg))throw new Error(`Unknown option ${arg}`);
const config=option('--config');const overrides:Record<string,unknown>=config?JSON.parse(await readFile(config,'utf8')):{};
for(const key of Object.keys(overrides))if(!(key in defaultParameters))throw new Error(`Unknown config key ${key}`);
const parameters={...defaultParameters,...overrides} as Parameters;
const resume=option('--resume-report');const prior:Report|undefined=resume?JSON.parse(await readFile(resume,'utf8')):undefined;
if(prior){if(prior.schemaVersion!==1||prior.scope!=='live scientific agent; synthetic fixtures')throw new Error('Not a supported live report');Object.assign(parameters,prior.parameters);}
for(const [key,value] of Object.entries(parameters))if(typeof value!=='number'||!Number.isFinite(value))throw new Error(`Invalid numeric parameter ${key}`);
if(!Number.isInteger(parameters.seed)||parameters.seed===0||parameters.seed<-2147483648||parameters.seed>2147483647||parameters.ldR2<0||parameters.ldR2>1||![parameters.permutations,parameters.bootstrapRepeats].every(n=>Number.isInteger(n)&&n>=2&&n<=10000)||parameters.timeoutMs<1000||parameters.timeoutMs>3600000)throw new Error('Parameter outside documented bounds');
const tasks=makeTasks(parameters);const positional=args.filter((a,i)=>!a.startsWith('--')&&(i===0||!['--config','--out','--resume-report'].includes(args[i-1])));
if(positional.length>1)throw new Error('Select one task or all');const selection=positional[0]??'all';if(selection!=='all'&&!tasks.some(t=>t.id===selection))throw new Error(`Unknown task ${selection}`);
const selected=prior?tasks.filter(t=>prior.results.some(r=>r.id===t.id)):selection==='all'?tasks:tasks.filter(t=>t.id===selection);
const destination=resolve(option('--out')??join('work/final-benchmark',resume?'resumed-'+Date.now():new Date().toISOString().replaceAll(':','-')));
const expected=reference(await readFile('benchmarks/fixtures/tiny.vcf','utf8'),parameters);
const fixtureHashes=Object.fromEntries(await Promise.all(['tiny.vcf','cohort.csv','protocol.md','claim.md'].map(async file=>[file,createHash('sha256').update(await readFile(join('benchmarks/fixtures',file))).digest('hex')])));
const report:Report={schemaVersion:1,recordedAt:new Date().toISOString(),scope:'live scientific agent; synthetic fixtures',parameters,fixtureHashes,dataOrigin:'original_synthetic_fixture',environment:{node:process.version,platform:process.platform},results:[],manualRubric:tasks[0].rubric,scientificScores:null};
const run=args.includes('--run');if(run&&resume)throw new Error('--run and --resume-report are mutually exclusive');
if(!run&&!resume){
 report.results=selected.map(t=>({id:t.id,category:t.category,status:'NOT RUN',reason:'Dry-run: no explicitly authorized live invocation in this run',prompts:t.prompts,products:t.products,numericCriteria:t.numeric,scientificQuality:'not_assessed',scientificScore:null,elapsedMs:null,...traceMetrics(null,[])}));
 await writeReport(destination,report);console.log(`Dry-run; no model/API calls. ${selected.length} tasks NOT RUN. Report: ${destination}`);process.exit(0);
}
const base=process.env.EVOPILOT_URL??'http://127.0.0.1:3000';if(!['localhost','127.0.0.1','[::1]'].includes(new URL(base).hostname))throw new Error('This runner requires a local API and local project workspace');
const token=process.env.EVOPILOT_API_TOKEN;if(!token)throw new Error('Configure EVOPILOT_API_TOKEN locally');const headers={authorization:`Bearer ${token}`,'content-type':'application/json'};
async function api(path:string,init:RequestInit={}){const response=await fetch(base+'/api'+path,{...init,headers,signal:init.signal??AbortSignal.timeout(15000)});if(!response.ok)throw new Error(`${path}: HTTP ${response.status}: ${await response.text()}`);return response;}
if(run){const {agent}=await(await api('/status')).json() as {agent:{ready:boolean;provider?:string;model?:string;message?:string}};if(!agent.ready)throw new Error(`Live acceptance blocked: ${agent.message}`);report.provider=agent.provider;report.model=agent.model;}
await mkdir(destination,{recursive:true});
for(const task of selected){
 const previous=prior?.results.find(r=>r.id===task.id);const start=Date.now();const record:Record<string,unknown>=previous?{...previous}:{id:task.id,category:task.category,status:'RUNNING',requestIds:[],scientificQuality:'requires_independent_review',scientificScore:null,...traceMetrics(null,[])};
 report.results.push(record);await writeReport(destination,report);
 try{
  if(run){
   const project=await(await api('/projects',{method:'POST',body:JSON.stringify({name:`Benchmark · ${task.id} · synthetic`})})).json() as {id:string;workspace:string};
   record.projectId=project.id;record.workspace=project.workspace;await mkdir(join(project.workspace,'data'),{recursive:true});
   for(const file of ['tiny.vcf','cohort.csv','protocol.md','claim.md'])await copyFile(join('benchmarks/fixtures',file),join(project.workspace,'data',file));
   const session=await(await api(`/projects/${project.id}/sessions`,{method:'POST',body:JSON.stringify({title:`Benchmark ${task.id}`})})).json() as {id:string};record.sessionId=session.id;
   const signal=AbortSignal.timeout(parameters.timeoutMs);let allCompleted=true;
   for(const prompt of task.prompts){
    const requestId=randomUUID();(record.requestIds as string[]).push(requestId);await writeReport(destination,report);
    const response=await api(`/sessions/${session.id}/chat`,{method:'POST',body:JSON.stringify({message:prompt,requestId}),signal});
    const reader=response.body!.getReader(),decoder=new TextDecoder();let buffer='',completed=false;
    while(true){const {value,done}=await reader.read();buffer+=decoder.decode(value,{stream:!done}).replaceAll('\r\n','\n');let index;while((index=buffer.indexOf('\n\n'))>=0){const frame=buffer.slice(0,index);buffer=buffer.slice(index+2);await appendFile(join(destination,task.id+'.sse'),frame+'\n\n');if(/^event: done$/m.test(frame))completed=true;if(/^event: error$/m.test(frame))throw new Error(frame);}if(done)break;}
    allCompleted&&=completed;if(!completed)break;
   }
   record.runCompleted=allCompleted;record.elapsedMs=Date.now()-start;
  }
  const trace=await(await api(`/sessions/${record.sessionId}/unified-trace?format=json`)).json() as Trace;
  await writeFile(join(destination,task.id+'.trace.json'),JSON.stringify(trace,null,2));Object.assign(record,traceMetrics(trace,record.requestIds as string[]));
  if(resume){
   const requestIds=record.requestIds as string[];const runs=trace.runs.filter(r=>(record.runIds as string[]).includes(r.id));
   record.runCompleted=requestIds.length===task.prompts.length&&requestIds.every(requestId=>runs.some(r=>r.requestId===requestId&&(!r.rootRunId||r.rootRunId===r.id)&&r.status==='done'))&&runs.every(r=>r.status==='done');
  }
  const files:Record<string,string>={};const readErrors:Record<string,string>={};
  for(const file of new Set(['result.json',...Object.keys(task.products)])){
   try{files[file]=await readFile(join(record.workspace as string,'results',task.id,file),'utf8');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;readErrors[file]='missing';}
  }
  const checks=[...scoreTask(task,files,expected),...traceChecks(task,trace,record.runIds as string[])];record.checks=checks;record.missingFiles=readErrors;record.automaticPassed=checks.filter(c=>c.passed).length;record.automaticTotal=checks.length;
  record.artifacts=await(await api(`/projects/${record.projectId}/artifacts`)).json();
  record.status=checks.every(c=>c.passed)?'AUTOMATIC PASS; REVIEW REQUIRED':'AUTOMATIC FAIL';
  if(!record.runCompleted)record.status='INCOMPLETE; REVIEW TRACE';
 }catch(error){record.status=error instanceof Error&&['TimeoutError','AbortError'].includes(error.name)?'TIMEOUT':'ERROR';record.reason=String(error);record.observerElapsedMs=Date.now()-start;}
 await writeReport(destination,report);
 console.log(`${task.id}: ${record.status}`);
}
console.log(`Report: ${destination}`);if(report.results.some(r=>!String(r.status).startsWith('AUTOMATIC PASS')))process.exitCode=1;
