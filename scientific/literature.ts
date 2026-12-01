type Fetcher=(url:string|URL)=>Promise<Response>;
interface EuropePmcResult {
 source:string;id:string;title:string;doi?:string;abstractText?:string;authorString?:string;
 firstPublicationDate?:string;journalTitle?:string;journalVolume?:string;issue?:string;pageInfo?:string;
 pubType?:string;pmid?:string;pmcid?:string;isOpenAccess?:string;
}
export interface PaperReadSelection {section?:string;referenceId?:string}
const BASE='https://www.ebi.ac.uk/europepmc/webservices/rest';
const MAX_SEARCH_RESPONSE_BYTES=2*1024*1024;
const MAX_FULL_TEXT_BYTES=120000;
const fetchPaper:Fetcher=url=>fetch(url,{signal:AbortSignal.timeout(20000)});

export async function searchPapers(query:string,fetcher:Fetcher=fetchPaper) {
 if(!query.trim() || query.length>2000)throw new Error('Query must contain 1–2000 characters');
 const url=new URL(BASE+'/search'); url.search=new URLSearchParams({query,format:'json',resultType:'core',pageSize:'10'}).toString();
 const response=await fetcher(url);if(!response.ok)throw new Error(`Europe PMC HTTP ${response.status}`);
 const {text,truncated}=await readBoundedText(response,MAX_SEARCH_RESPONSE_BYTES);
 if(truncated)throw new Error(`Europe PMC search response exceeds ${MAX_SEARCH_RESPONSE_BYTES} bytes`);
 const body=JSON.parse(text) as {resultList:{result:EuropePmcResult[]}};
 if(body.resultList.result.some(p=>!p.source||!p.id||!p.title))throw new Error('Europe PMC result is missing its source, identifier, or title');
 return body.resultList.result.map(p=>({
  title:p.title,source:'Europe PMC',sourceType:p.source,sourceId:`${p.source}:${p.id}`,
  doi:p.doi,url:`https://europepmc.org/article/${encodeURIComponent(p.source)}/${encodeURIComponent(p.id)}`,
  abstract:p.abstractText,authors:p.authorString,published:p.firstPublicationDate,
  journal:p.journalTitle,volume:p.journalVolume,issue:p.issue,pages:p.pageInfo,
  publicationType:p.pubType,pmid:p.pmid,pmcid:p.pmcid,
  isOpenAccess:p.isOpenAccess==='Y'?true:p.isOpenAccess==='N'?false:undefined,
 }));
}

export async function readPaper(identifier:string,fetcher:Fetcher=fetchPaper,selection?:PaperReadSelection) {
 if(!/^(MED:\d+|PMC:PMC\d+)$/i.test(identifier))throw new Error('Use a MED:123 or PMC:PMC123 paper identifier');
 if(selection?.section!==undefined && selection.referenceId!==undefined)throw new Error('Choose either a section or a reference, not both');
 if(selection?.section!==undefined && (!selection.section.trim()||selection.section.length>200))throw new Error('Section selector must contain 1–200 characters');
 if(selection?.referenceId!==undefined && (!selection.referenceId.trim()||selection.referenceId.length>100))throw new Error('Reference selector must contain 1–100 characters');
 const [source,id]=identifier.toUpperCase().split(':');
 if(source==='PMC') {
  const response=await fetcher(`${BASE}/${id}/fullTextXML`);if(!response.ok)throw new Error(`Europe PMC full text HTTP ${response.status}; open full text may not be available`);
  const fullText=await readBoundedText(response,MAX_FULL_TEXT_BYTES);
  if(selection?.section!==undefined) {
   const sectionName=selection.section;
   const section=findXMLItems(fullText.text,'sec').find(item=>{
    const title=xmlElementText(item.body,'title');
    return item.id?.toLowerCase()===sectionName.toLowerCase()||title.toLowerCase()===sectionName.toLowerCase();
   });
   if(!section)throw new Error(`Section "${sectionName}" was not found${fullText.truncated?' within the bounded full-text response':''}`);
   return {sourceId:identifier,url:`https://europepmc.org/articles/${id}`,format:'xml',truncated:fullText.truncated,location:{type:'section',id:section.id,title:xmlElementText(section.body,'title')},text:xmlToText(section.body)};
  }
  if(selection?.referenceId!==undefined) {
   const referenceId=selection.referenceId;
   const reference=findXMLItems(fullText.text,'ref').find(item=>item.id?.toLowerCase()===referenceId.toLowerCase());
   if(!reference)throw new Error(`Reference "${referenceId}" was not found${fullText.truncated?' within the bounded full-text response':''}`);
   return {sourceId:identifier,url:`https://europepmc.org/articles/${id}`,format:'xml',truncated:fullText.truncated,location:{type:'reference',id:reference.id},text:xmlToText(reference.body)};
  }
  return {sourceId:identifier,url:`https://europepmc.org/articles/${id}`,text:fullText.text,truncated:fullText.truncated,format:'xml'};
 }
 if(selection?.section!==undefined||selection?.referenceId!==undefined)throw new Error('Section and reference reads require a PMC open full-text identifier');
 const papers=await searchPapers(`EXT_ID:${id} AND SRC:${source}`,fetcher);
 if(!papers.length)throw new Error('Paper not found');return papers[0];
}

function findXMLItems(xml:string,tag:string) {
 const items:Array<{id?:string;body:string}>=[];
 const stack:Array<{id?:string;start:number}>=[];
 const token=new RegExp(`<\\/?${tag}\\b[^>]*>`,'gi');
 for(const match of xml.matchAll(token)) {
  const raw=match[0];
  if(/^<\//.test(raw)) {
   const open=stack.pop();
   if(open)items.push({id:open.id,body:xml.slice(open.start,match.index)});
  } else if(!/\/>$/.test(raw)) {
   const id=raw.match(/\bid=["']([^"']+)["']/i)?.[1];
   stack.push({id,start:(match.index??0)+raw.length});
  }
 }
 return items;
}

function xmlElementText(xml:string,tag:string) {
 const match=xml.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`,'i'));
 return match?xmlToText(match[1]):'';
}

function xmlToText(xml:string) {
 return xml.replace(/<[^>]*>/g,' ').replace(/&#(x[0-9a-f]+|\d+);/gi,(_,code:string)=>String.fromCodePoint(code[0].toLowerCase()==='x'?parseInt(code.slice(1),16):parseInt(code,10))).replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/\s+/g,' ').trim();
}

async function readBoundedText(response:Response,maxBytes:number) {
 if(!response.body)throw new Error('Europe PMC response has no body');
 const reader=response.body.getReader();const chunks:Uint8Array[]=[];let size=0;
 while(size<=maxBytes) {
  const {done,value}=await reader.read();if(done)break;
  const chunk=value.subarray(0,maxBytes+1-size);chunks.push(chunk);size+=chunk.length;
  if(size>maxBytes){await reader.cancel();break;}
 }
 const truncated=size>maxBytes;const decoder=new TextDecoder();
 const text=decoder.decode(Buffer.concat(chunks.map(chunk=>Buffer.from(chunk))).subarray(0,maxBytes),{stream:truncated})+(truncated?'':decoder.decode());
 return {text,truncated};
}
