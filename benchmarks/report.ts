import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
export interface Report {schemaVersion:1;recordedAt:string;scope:string;[key:string]:unknown;results:Array<Record<string,unknown>>}
export async function writeReport(destination:string,report:Report){
 await mkdir(destination,{recursive:true});await writeFile(join(destination,'report.json'),JSON.stringify(report,null,2));
 const columns=['id','category','status','elapsedMs','modelCalls','toolErrors','recoveries','usage','usageScope','hasUnattributedModelUsage','automaticPassed','automaticTotal','scientificQuality','reason'];
 const quote=(value:unknown)=>'"'+(value===null||value===undefined?'':typeof value==='object'?JSON.stringify(value):String(value)).replaceAll('"','""')+'"';
 await writeFile(join(destination,'report.csv'),[columns.join(','),...report.results.map(row=>columns.map(c=>quote(row[c])).join(','))].join('\n')+'\n');
 await writeFile(join(destination,'report.md'),`# Benchmark report\n\n${report.scope}\n\nRecorded: ${report.recordedAt}\n\n| Task | Status | Automatic checks | Model calls | Unattributed model usage | Scientific review |\n|---|---|---|---|---|---|\n`+report.results.map(r=>`| ${r.id} | ${r.status} | ${r.automaticPassed??'—'}/${r.automaticTotal??'—'} | ${r.modelCalls??'unknown'} | ${r.hasUnattributedModelUsage===true?'YES — excluded':r.hasUnattributedModelUsage===false?'none observed':'unknown'} | ${r.scientificQuality??'not_assessed'} |`).join('\n')+'\n\nTask usage includes request-assigned model spans only. Unattributed compaction usage is excluded; task usage is not a complete bill. Null means unmeasured. Fixture success is not live scientific acceptance. Automatic content checks do not establish scientific validity.\n');
}
