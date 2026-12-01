import { open, stat, readFile, mkdtemp, rm } from 'node:fs/promises';
import { extname, basename } from 'node:path';
import { cpus, totalmem, freemem, platform, tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { Transform } from 'node:stream';
import { join } from 'node:path';

const exec = promisify(execFile);
const MAX_PREVIEW=64*1024;
const MAX_VCF_HEADER=1024*1024;
const MAX_JSON_RESULT=16*1024*1024;

export async function inspectDataset(path: string): Promise<Record<string,any>> {
 const info=await stat(path); if(!info.isFile()) throw new Error('Dataset must be a file');
 const result: Record<string,any>={name:basename(path),sizeBytes:info.size,format:'unknown',reference:null};
 if(/\.vcf(\.gz)?$/i.test(path)) {
  const file=createReadStream(path); const stream=path.endsWith('.gz')?file.pipe(createGunzip()):file;
  let bytes=0;let lineStart=true;let prefix='';let prefixPossible=true;let foundColumnHeader=false;let headerComplete=false;
  const bounded=stream.pipe(new Transform({transform(chunk,_,callback){
   for(const byte of chunk) {
    if(!headerComplete)bytes++;
    if(bytes>MAX_VCF_HEADER){callback(new Error('VCF header exceeds 1 MiB inspection limit'));return;}
    if(lineStart&&prefixPossible&&!foundColumnHeader) {
     prefix+=String.fromCharCode(byte);
     if(!'#CHROM\t'.startsWith(prefix))prefixPossible=false;
     if(prefix==='#CHROM\t')foundColumnHeader=true;
    }
    if(byte===0x0a) {
     if(foundColumnHeader)headerComplete=true;
     lineStart=true;prefix='';prefixPossible=true;
    } else lineStart=false;
   }
   callback(null,chunk);
  }}));
  const lines=createInterface({input:bounded,crlfDelay:Infinity});
  const meta: string[]=[];
  try {for await(const line of lines) {
   if(line.startsWith('##reference=')) result.reference=line.slice(12);
   if(line.startsWith('##fileformat=')) result.version=line.slice(13);
   if(line.startsWith('##') && meta.length<30)meta.push(line);
   if(line.startsWith('#CHROM\t')) {const fields=line.split('\t'); result.samples=fields.slice(9); result.sampleCount=result.samples.length; result.format='VCF'; result.header=meta; break;}
   if(!line.startsWith('#')) throw new Error('Invalid VCF: missing #CHROM header');
  }} finally {lines.close();bounded.destroy();stream.destroy();file.destroy();}
  if(result.format!=='VCF') throw new Error('Invalid VCF: missing #CHROM header');
 } else if(/\.(bed|bim|fam)$/i.test(path)) {
  const prefix=path.replace(/\.(bed|bim|fam)$/i,'');
  const [bedInfo,bimInfo,famInfo]=await Promise.all([stat(prefix+'.bed'),stat(prefix+'.bim'),stat(prefix+'.fam')]);
  const handle=await open(prefix+'.bed','r'); const bed=Buffer.alloc(3);
  try{await handle.read(bed,0,3,0);}finally{await handle.close();}
  if(bed[0]!==0x6c||bed[1]!==0x1b||bed[2]!==1) throw new Error('Invalid SNP-major PLINK BED header');
  const samples:string[]=[]; let sampleCount=0,variants=0;
  const fam=createInterface({input:createReadStream(prefix+'.fam'),crlfDelay:Infinity});
  for await(const row of fam)if(row.trim()){sampleCount++;if(samples.length<100)samples.push(row.trim().split(/\s+/)[1]);}
  const bim=createInterface({input:createReadStream(prefix+'.bim'),crlfDelay:Infinity});
  for await(const row of bim)if(row.trim())variants++;
  if(bedInfo.size!==3+Math.ceil(sampleCount/4)*variants) throw new Error('PLINK BED dimensions do not match FAM/BIM');
  Object.assign(result,{format:'PLINK',sampleCount,samples,variantCount:variants,companions:{bed:bedInfo.size,bim:bimInfo.size,fam:famInfo.size}});
 } else if(/\.(pgen|pvar(?:\.zst)?|psam)$/i.test(path)) {
  const prefix=path.replace(/\.(pgen|pvar(?:\.zst)?|psam)$/i,'');
  const pgenInfo=await inspectPgen(prefix);
  Object.assign(result,pgenInfo);
 } else if(/\.bcf$/i.test(path)) {
  const {stdout}=await exec('bcftools',['view','-h',path],{timeout:5000,maxBuffer:1024*1024});
  const header=stdout.split('\n').find(line=>line.startsWith('#CHROM\t'));
  if(!header) throw new Error('bcftools returned no BCF sample header');
  Object.assign(result,{format:'BCF',samples:header.split('\t').slice(9),sampleCount:header.split('\t').slice(9).length});
 } else {
  const handle=await open(path,'r'); const buffer=Buffer.alloc(Math.min(MAX_PREVIEW,info.size));
  try{await handle.read(buffer,0,buffer.length,0);} finally {await handle.close();}
  result.format=extname(path).slice(1).toUpperCase()||'unknown';
  result.preview=buffer.toString('utf8'); result.truncated=info.size>MAX_PREVIEW;
 }
 return result;
}

export async function validateResult(path: string) {
 const info=await stat(path); const errors: string[]=[];
 if(!info.isFile())errors.push('Output is not a regular file');
 if(info.size===0)errors.push('Output is empty');
 if(info.size>MAX_JSON_RESULT && /\.json$/i.test(path)) throw new Error('JSON result exceeds 16 MiB validation limit');
 if(info.size>0 && /\.json$/i.test(path)) {
  try { JSON.parse(await readFile(path,'utf8')); }
  catch(error) {
   if(!(error instanceof SyntaxError)) throw error;
   errors.push(`Invalid JSON: ${error.message}`);
  }
 }
 if(info.size>0 && /\.(vcf(\.gz)?|bcf|bed|bim|fam|pgen|pvar(\.zst)?|psam)$/i.test(path)) await inspectDataset(path);
 return {valid:errors.length===0,errors,sizeBytes:info.size,level:'file_integrity',scientificConclusion:'not_assessed'};
}

export async function inspectEnvironment() {
 const programs=[['python',['--version']],['python3',['--version']],['Rscript',['--version']],['bcftools',['--version']],['plink',['--version']],['plink2',['--version']],['parallel',['--version']]] as const;
 const software=await Promise.all(programs.map(async([command,args])=>{
  try {const {stdout,stderr}=await exec(command,[...args],{timeout:5000,maxBuffer:4096});return {command,available:true,version:(stdout||stderr).split('\n')[0]};}
  catch(error){const e=error as NodeJS.ErrnoException & {stderr?:string}; if(e.code==='ENOENT')return {command,available:false,error:'not installed or not on PATH'};return {command,available:false,error:e.message};}
 }));
 return {hostEnvironment:{node:process.version,platform:platform(),cpus:cpus().length,memoryBytes:totalmem(),freeMemoryBytes:freemem(),software},executionEnvironment:{softwareVersions:'not_measured'}};
}

async function inspectPgen(prefix:string) {
 const pvar=await existingFile(`${prefix}.pvar`,`${prefix}.pvar.zst`);
 const [pgenInfo,psamInfo,pvarInfo]=await Promise.all([stat(`${prefix}.pgen`),stat(`${prefix}.psam`),stat(pvar)]);
 if(!pgenInfo.isFile()||!psamInfo.isFile()||!pvarInfo.isFile())throw new Error('PLINK 2 PGEN dataset requires regular .pgen, .pvar/.pvar.zst, and .psam companions');
 const samples:string[]=[];const populationLabels=new Set<string>();let sampleCount=0;let sampleIdColumn=1;let populationColumn=-1;
 const psam=createInterface({input:createReadStream(`${prefix}.psam`),crlfDelay:Infinity});
 for await(const row of psam) {
  if(!row.trim())continue;
  const fields=row.trim().split(/\s+/);
  if(fields[0]?.startsWith('#')) {
   sampleIdColumn=Math.max(0,fields.findIndex((field)=>field.replace(/^#/,'').toUpperCase()==='IID'));
   populationColumn=fields.findIndex((field)=>['POP','POPULATION','GROUP'].includes(field.replace(/^#/,'').toUpperCase()));
   continue;
  }
  sampleCount++;
  if(samples.length<100)samples.push(fields[sampleIdColumn]??fields[0]!);
  if(populationColumn>=0&&populationLabels.size<100&&fields[populationColumn])populationLabels.add(fields[populationColumn]!);
 }
 const chromosomes=new Set<string>();let variantCount:number|null=pvar.endsWith('.zst')?null:0;let referenceBuild:string|undefined;
 if(!pvar.endsWith('.zst')) {
  const pvarLines=createInterface({input:createReadStream(pvar),crlfDelay:Infinity});
  for await(const row of pvarLines) {
   if(!row.trim())continue;
   if(row.startsWith('##')) {
    const build=row.match(/^##(?:reference|assembly|genome-build)=(.+)$/i)?.[1];
    if(build)referenceBuild=build;
    continue;
   }
   if(row.startsWith('#'))continue;
   variantCount!++;
   if(chromosomes.size<100)chromosomes.add(row.split(/\s+/)[0]!);
  }
 }
 const tempDir=await mkdtemp(join(tmpdir(),'evopilot-pgen-'));
 try {
  const args=['--pfile',prefix,...(pvar.endsWith('.zst')?['vzs']:[]),'--pgen-info','--out',join(tempDir,'inspection')];
  const {stdout,stderr}=await exec('plink2',args,{timeout:30_000,maxBuffer:1024*1024});
  const log=await readFile(join(tempDir,'inspection.log'),'utf8').catch((error)=>{
   if((error as NodeJS.ErrnoException).code==='ENOENT')return `${stdout}\n${stderr}`;
   throw error;
  });
  return {format:'PLINK2_PGEN',sampleCount,samples,variantCount,chromosomes:[...chromosomes],...(referenceBuild?{reference:referenceBuild}:{}),populationLabels:[...populationLabels],companions:{pgen:pgenInfo.size,pvar:pvarInfo.size,psam:psamInfo.size},plink2:{tool:'plink2 --pfile --pgen-info',report:log.trim()}};
 } finally { await rm(tempDir,{recursive:true,force:true}); }
}

async function existingFile(...candidates:string[]) {
 for(const candidate of candidates) {
  try { await stat(candidate);return candidate; }
  catch(error) { if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error; }
 }
 throw new Error(`Missing PLINK 2 PGEN companion: ${candidates.join(' or ')}`);
}
