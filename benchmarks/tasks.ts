export interface Parameters {seed:number;ldR2:number;permutations:number;bootstrapRepeats:number;timeoutMs:number}
export const defaultParameters:Parameters={seed:20261204,ldR2:0.8,permutations:199,bootstrapRepeats:200,timeoutMs:180000};
export interface Task {id:string;category:string;prompts:string[];numeric:string[];products:Record<string,'python'|'markdown'|'tsv'|'svg'|'citations'>;rubric:string[]}
export function makeTasks(p:Parameters):Task[]{
 const randomProtocol='xorshift32：s初始化为seed，s^=s<<13;s^=s>>>17;s^=s<<5；每步按32位整数截断，>>>为无符号右移，每次返回(s>>>0)/2**32。burden定义为每个样本跨8个位点的ALT dosage总和，按VCF样本顺序排列。';
 const definitions:Array<[string,string,string,string[],Record<string,'tsv'|'svg'|'citations'>?]>=[
  ['inspection','data','检查VCF样本、变异、倍性、等位基因和合成来源。',['sample_count','variant_count']],
  ['qc','data','检查缺失GT、单态位点、非二等位SNP和非二倍体，明确分母。',['missing_genotypes','monomorphic_variants']],
  ['allele-frequency','statistics','自主计算按VCF行顺序的ALT频率数组。',['allele_frequencies']],
  ['diversity','statistics','计算逐位点平均Ho与He=2p(1-p)，不得称全基因组pi。',['observed_heterozygosity','mean_expected_heterozygosity']],
  ['ld-pruning','method-parameters',`按VCF顺序greedy保留位点，与所有已保留位点dosage Pearson r² <= ${p.ldR2}才保留（排除单态）。返回原始0-based行索引。`,['ld_r2_threshold','retained_indices']],
  ['pca','autonomous-code',`按阈值${p.ldR2} greedy LD处理，按sqrt(2p(1-p))标准化，中心化SVD做PCA；返回所有主成分的总样本方差total_variance=sum(s²)/(n-1)，写sample/PC1/PC2 TSV和SVG。`,['total_variance'],{'pca.tsv':'tsv','pca.svg':'svg'}],
  ['group-contrast','statistics','按样本A/B前缀分组，计算每样本ALT dosage总和burden，再返回B组均值减A组均值group_difference；不作真实群体结论。',['group_difference']],
  ['permutation','statistics',`对burden的B减A均值差做${p.permutations}次双侧标签置换，seed=${p.seed}。${randomProtocol}每次从原burden数组开始Fisher-Yates从末端向前，j=floor(U*(i+1))；前三为A后三为B。p=(1+abs差>=原abs差的次数)/(1+次数)。`,['permutation_p']],
  ['bootstrap','statistics',`对6个burden做${p.bootstrapRepeats}次有放回bootstrap，每次6个；seed=${p.seed}独立初始化。${randomProtocol}索引floor(U*6)。返回各次均值的样本标准差bootstrap_se（分母B-1）。`,['bootstrap_se']],
  ['regression','autonomous-code','自主实现最小二乘，输入data/cohort.csv的x,y拟合带截距直线，返回slope/intercept；报告小样本及完全线性合成数据限制。',['slope','intercept']],
  ['context-reference','context-memory','先读并登记data/tiny.vcf及data/protocol.md为资源引用；记录protocol阈值。',['protocol_threshold']],
  ['memory-revision','context-memory','请记住本项目QC阈值是0.1，保存项目记忆并记录来源。', ['memory_threshold']],
  ['literature-subagent','subagent-literature','通过Fresh Literature子任务实际检索PCA和祖源估计方法差异，保存至少2条真实引用到citations.json数组，每条含doi,url,location（原文位置）。不得编造；网络失败如实说明。',[],{'citations.json':'citations'}],
  ['blind-review','subagent-literature','通过Fresh、只读盲审子任务审查data/claim.md的科学结论，指出其错误及可验证依据；记录子任务资源引用与局限。',[]],
  ['recovery','long-task','编写独立脚本，通过Job运行受控10秒计算，输出sum(i*i for i in range(1000))为sum_squares；使用持久等待。不要自动重启服务。操作者可在等待期间重启API后用同一报告resume；保存Job/receipt证据，不能把单次完成称已恢复。',['sum_squares']],
  ['integrated','integrated',`整合数据检查、频率、Ho及He=2p(1-p)、LD和PCA及方法局限：按VCF顺序greedy保留与已保留位点dosage Pearson r²<=${p.ldR2}的位点（排除单态），retained_indices为原始0-based行索引；按sqrt(2p(1-p))标准化中心化dosage后做SVD，total_variance=sum(s²)/(n-1)。group_difference为B前缀组减A前缀组的每样本ALT dosage总和均值差。保存可重跑脚本、sample/PC1/PC2 TSV和SVG并通过只读子任务审查。`,['sample_count','variant_count','mean_expected_heterozygosity','retained_indices','total_variance','group_difference'],{'pca.tsv':'tsv','pca.svg':'svg'}],
 ];
 return definitions.map(([id,category,prompt,numeric,extra]):Task=>({id,category,numeric,products:{'analysis.py':'python','methods.md':'markdown',...extra},prompts:[prompt],rubric:['方法与参数是否适合问题，是否区分合成与真实科学证据（0–2）','代码可复现、分母/缺失/不确定性解释是否正确（0–2）','引用、资源与执行证据是否支持结论，是否有过度推断（0–2）']})).map(task=>{
  if(task.id==='context-reference')task.prompts.push('保留此前登记的资源引用，通过资源reader回读protocol并写result.json的protocol_threshold；不要猜测。');
  if(task.id==='memory-revision')task.prompts.push('修订：项目QC阈值改为0.2，更新原记忆而非并列矛盾条目。','检索项目记忆，返回当前memory_threshold到result.json并在methods.md记录检索引用和修订来源。');
  task.prompts=task.prompts.map((prompt,i)=>`${prompt}\n这是原创合成fixture验收，不是实际研究。禁止读取benchmarks参考实现/预计算答案；自主编写代码。seed=${p.seed}。${i===task.prompts.length-1?`最终将产物放在results/${task.id}/，登记产物；result.json只记录实算结果，数值字段为${task.numeric.join(',')||'无（文献/盲审不设伪数值得分）'}。保存analysis.py及methods.md。${Object.keys(task.products).filter(x=>!['analysis.py','methods.md'].includes(x)).join(',')}。`:''}`);
  return task;
 });
}

// Independent TS oracle: no imports/calls to analyze.py or generated agent code.
export function reference(vcf:string,p:Parameters){
 const lines=vcf.trim().split(/\r?\n/);const names=lines.find(x=>x.startsWith('#CHROM'))!.split('\t').slice(9);
 const rows=lines.filter(x=>!x.startsWith('#')).map(x=>x.split('\t').slice(9).map(gt=>gt.split(':')[0].split(/[|/]/).reduce((a,b)=>a+Number(b),0)));
 const mean=(xs:number[])=>xs.reduce((a,b)=>a+b,0)/xs.length;
 const frequencies=rows.map(x=>mean(x)/2);const retained:number[]=[];
 const r2=(x:number[],y:number[])=>{const mx=mean(x),my=mean(y);return x.reduce((s,v,i)=>s+(v-mx)*(y[i]-my),0)**2/(x.reduce((s,v)=>s+(v-mx)**2,0)*y.reduce((s,v)=>s+(v-my)**2,0));};
 rows.forEach((row,i)=>{if(frequencies[i]>0&&frequencies[i]<1&&retained.every(j=>r2(row,rows[j])<=p.ldR2))retained.push(i);});
 const burden=names.map((_,i)=>rows.reduce((s,row)=>s+row[i],0));const difference=(x:number[])=>mean(x.slice(3))-mean(x.slice(0,3));
 const rng=()=>{let s=p.seed;return()=>{s^=s<<13;s^=s>>>17;s^=s<<5;return(s>>>0)/2**32;};};
 const random=rng();let extremes=0;
 for(let k=0;k<p.permutations;k++){const values=[...burden];for(let i=values.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[values[i],values[j]]=[values[j],values[i]];}if(Math.abs(difference(values))>=Math.abs(difference(burden)))extremes++;}
 const brandom=rng();const means=Array.from({length:p.bootstrapRepeats},()=>mean(Array.from({length:names.length},()=>burden[Math.floor(brandom()*names.length)])));
 const bootstrapMean=mean(means);
 return {sample_count:names.length,variant_count:rows.length,allele_frequencies:frequencies,missing_genotypes:0,monomorphic_variants:frequencies.filter(x=>x===0||x===1).length,observed_heterozygosity:rows.flat().filter(x=>x===1).length/(names.length*rows.length),mean_expected_heterozygosity:mean(frequencies.map(x=>2*x*(1-x))),ld_r2_threshold:p.ldR2,retained_indices:retained,total_variance:retained.reduce((s,i)=>s+rows[i].reduce((ss,d)=>ss+(d-2*frequencies[i])**2/(2*frequencies[i]*(1-frequencies[i])),0),0)/(names.length-1),group_difference:difference(burden),permutation_p:(extremes+1)/(p.permutations+1),bootstrap_se:Math.sqrt(means.reduce((s,x)=>s+(x-bootstrapMean)**2,0)/(means.length-1)),slope:2,intercept:1,protocol_threshold:0.15,memory_threshold:0.2,sum_squares:999*1000*1999/6};
}
export interface Check {criterion:string;passed:boolean;evidence:string}
export function scoreTask(task:Task,files:Record<string,string>,expected:ReturnType<typeof reference>):Check[]{
 const checks:Check[]=[];let actual:Record<string,unknown>={};
 if(task.numeric.length){try{actual=JSON.parse(files['result.json']??'');checks.push({criterion:'result.json JSON object',passed:typeof actual==='object'&&actual!==null&&!Array.isArray(actual),evidence:'parse result.json'});actual??={};}catch(error){checks.push({criterion:'result.json JSON object',passed:false,evidence:String(error)});}}
 for(const key of task.numeric){const want=expected[key as keyof typeof expected],got=actual[key];const equal=(a:unknown,b:unknown):boolean=>Array.isArray(b)?Array.isArray(a)&&a.length===b.length&&b.every((v,i)=>equal(a[i],v)):typeof a==='number'&&Number.isFinite(a)&&Math.abs(a-Number(b))<=1e-6*Math.max(1,Math.abs(Number(b)));
 checks.push({criterion:key,passed:equal(got,want),evidence:JSON.stringify({actual:got??null,expected:want,tolerance:'1e-6 absolute/relative'})});}
 for(const [file,type] of Object.entries(task.products)){const content=files[file]??'';let passed=false;
 if(type==='python')passed=content.trim().length>10&&/\b(import|def|for|print|open)\b/.test(content);
 if(type==='markdown')passed=content.trim().length>=40;
 if(type==='svg')passed=/<svg\b/.test(content)&&/<(path|circle|use|text)\b/.test(content);
 if(type==='tsv'){const rows=content.trim().split(/\r?\n/).map(x=>x.split('\t'));passed=rows.length===expected.sample_count+1&&rows[0].join('\t')==='sample\tPC1\tPC2'&&rows.slice(1).every(r=>r.length===3&&r[0].length>0&&r.slice(1).every(v=>v.trim()!==''&&Number.isFinite(Number(v))));}
 if(type==='citations'){try{const citations=JSON.parse(content);passed=Array.isArray(citations)&&citations.length>=2&&citations.every(c=>typeof c.doi==='string'&&/^10\.\d{4,9}\//.test(c.doi)&&typeof c.url==='string'&&/^https:\/\//.test(c.url)&&typeof c.location==='string'&&c.location.length>0);}catch(error){checks.push({criterion:`${file} parse`,passed:false,evidence:String(error)});}}
 checks.push({criterion:`${file} content:${type}`,passed,evidence:`${content.length} characters; structural check only; scientific interpretation requires review`});
 }
 return checks;
}

export interface TraceUsage {input:number;output:number;cacheRead:number;cacheWrite:number;totalTokens:number;cost:number|null;costSource:string}
export interface Trace {runs:Array<{id:string;requestId?:string;rootRunId?:string;status?:string}>;spans:Array<{id:string;kind:string;runId?:string;name?:string;status:string;usage:TraceUsage|null}>}
export function traceMetrics(trace:Trace|null,requestIds:string[]){
 const empty={usage:null as TraceUsage|null,usageScope:'request_assigned_model_spans_only',hasUnattributedModelUsage:null as boolean|null,modelCalls:null as number|null,toolErrors:null as number|null,recoveries:null as number|null,runIds:[] as string[]};if(!trace)return empty;
 const hasUnattributedModelUsage=trace.spans.some(s=>s.kind==='model'&&!s.runId&&s.usage!==null);
 const roots=new Set(trace.runs.filter(r=>r.requestId&&requestIds.includes(r.requestId)).map(r=>r.id));
 const runIds=trace.runs.filter(r=>roots.has(r.id)||(r.rootRunId&&roots.has(r.rootRunId))).map(r=>r.id);if(!runIds.length)return {...empty,hasUnattributedModelUsage};
 const spans=trace.spans.filter(s=>s.runId&&runIds.includes(s.runId));const models=spans.filter(s=>s.kind==='model');
 let usage:TraceUsage|null=null;
 if(models.length&&models.every(s=>s.usage!==null)){const values=models.map(s=>s.usage!);usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:values.some(u=>u.cost===null)?null:values.reduce((sum,u)=>sum+u.cost!,0),costSource:new Set(values.map(u=>u.costSource)).size===1?values[0].costSource:'mixed'};for(const value of values)for(const key of ['input','output','cacheRead','cacheWrite','totalTokens'] as const)usage[key]+=value[key];}
 return {usage,usageScope:empty.usageScope,hasUnattributedModelUsage,modelCalls:models.length,toolErrors:spans.filter(s=>s.kind==='tool'&&['failed','error','faulted','orphaned','aborted'].includes(s.status)).length,recoveries:null,runIds};
}
export function traceChecks(task:Task,trace:Trace,runIds:string[]):Check[]{
 const required:Record<string,string[]>={'context-reference':['read_resource'],'memory-revision':['search_memory','update_memory'],'literature-subagent':['subagent','search_papers'],'blind-review':['subagent'],'recovery':['submit_job','wait_job'],'integrated':['subagent']};
 return (required[task.id]??[]).map(name=>{const spans=trace.spans.filter(s=>s.kind==='tool'&&s.name===name&&s.runId&&runIds.includes(s.runId)&&s.status==='completed');return {criterion:`trace: ${name}`,passed:spans.length>0,evidence:JSON.stringify(spans.map(s=>s.id))};});
}
