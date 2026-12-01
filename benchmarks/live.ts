import {mkdir,copyFile,writeFile,appendFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {randomUUID} from 'node:crypto';

// Opt-in live-provider acceptance. Never selects a faux provider or auto-approves execution.
if(process.argv.includes('--help')){
 console.log('Usage: npm run acceptance:live -- [structure|diversity|literature]\nRequires the running local API, EVOPILOT_API_TOKEN, a configured live model and a controlled execution backend. Approvals must be resolved in the Web UI.');
 process.exit(0);
}
const taskName=process.argv[2]??'structure';
if(!['structure','diversity','literature'].includes(taskName))throw new Error('Choose structure, diversity or literature');
const base=process.env.EVOPILOT_URL??'http://127.0.0.1:3000';
const token=process.env.EVOPILOT_API_TOKEN;if(!token)throw new Error('Configure EVOPILOT_API_TOKEN locally');
const headers={authorization:`Bearer ${token}`,'content-type':'application/json'};
const statusResponse=await fetch(base+'/api/status',{headers});if(!statusResponse.ok)throw new Error(`API HTTP ${statusResponse.status}`);
const {agent}=await statusResponse.json() as {agent:{ready:boolean;provider?:string;model?:string;message?:string}};
if(!agent.ready)throw new Error(`Live acceptance blocked: ${agent.message}`);
const tasks={structure:'使用 data/tiny.vcf（明确标识的合成测试数据）检查样本与变异信息，选择适当 Skill，自主编写 Python 或调用真实软件，做必要LD处理和PCA，保存图表、坐标、代码、检查及方法局限。不要使用预计算结果，不得推断真实群体历史。',diversity:'使用合成 data/tiny.vcf 自主计算逐位点观测/预期杂合度，记录缺失、倍性和统计分母。批量工具操作优先Code Mode。保存代码和结果，明确与全基因组pi的区别。',literature:'通过独立Literature子任务比较群体结构PCA与祖源比例估计的假设和局限。实际检索文献并保留DOI/来源/原文位置，不编造引用；网络失败应如实交付限制。'};
const projectResponse=await fetch(base+'/api/projects',{method:'POST',headers,body:JSON.stringify({name:`Live 验收 · ${taskName} · 合成输入`})});if(!projectResponse.ok)throw new Error(await projectResponse.text());
const project=await projectResponse.json() as {id:string;workspace:string};await mkdir(join(project.workspace,'data'),{recursive:true});await copyFile('benchmarks/fixtures/tiny.vcf',join(project.workspace,'data/tiny.vcf'));
const sessionResponse=await fetch(`${base}/api/projects/${project.id}/sessions`,{method:'POST',headers,body:JSON.stringify({title:`真实模型 ${taskName}`})});if(!sessionResponse.ok)throw new Error(await sessionResponse.text());const session=await sessionResponse.json() as {id:string};
const destination=resolve('work/live-acceptance',session.id);await mkdir(destination,{recursive:true});const start=Date.now();const requestId=randomUUID();
const response=await fetch(`${base}/api/sessions/${session.id}/chat`,{method:'POST',headers,body:JSON.stringify({message:tasks[taskName as keyof typeof tasks],requestId})});if(!response.ok)throw new Error(await response.text());
const reader=response.body!.getReader(),decoder=new TextDecoder();let buffer='',completed=false,error:unknown=null;let eventCount=0;
while(true){const {value,done}=await reader.read();buffer+=decoder.decode(value,{stream:!done}).replaceAll('\r\n','\n');let index;while((index=buffer.indexOf('\n\n'))>=0){const frame=buffer.slice(0,index);buffer=buffer.slice(index+2);await appendFile(join(destination,'events.sse'),frame+'\n\n');eventCount++;if(frame.startsWith('event: done'))completed=true;if(frame.startsWith('event: error'))error=frame;}if(done)break;}
const artifactsResponse=await fetch(`${base}/api/projects/${project.id}/artifacts`,{headers});if(!artifactsResponse.ok)throw new Error(await artifactsResponse.text());
await writeFile(join(destination,'report.json'),JSON.stringify({taskName,projectId:project.id,sessionId:session.id,requestId,provider:agent.provider,model:agent.model,elapsedMs:Date.now()-start,eventCount,runCompleted:completed,error,artifacts:await artifactsResponse.json(),tokens:null,scientificQuality:'requires_independent_review',dataOrigin:'synthetic_fixture'},null,2));
console.log(`Live acceptance record: ${destination}`);if(!completed||error)process.exitCode=1;
