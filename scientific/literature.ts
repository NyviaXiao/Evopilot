type Fetcher=(url:string|URL)=>Promise<Response>;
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
 const body=JSON.parse(text) as {resultList:{result:Array<Record<string,string>>}};
 return body.resultList.result.map(p=>({title:p.title,source:'Europe PMC',sourceId:`${p.source}:${p.id}`,doi:p.doi,url:`https://europepmc.org/article/${encodeURIComponent(p.source)}/${encodeURIComponent(p.id)}`,abstract:p.abstractText,authors:p.authorString,published:p.firstPublicationDate}));
}
export async function readPaper(identifier:string,fetcher:Fetcher=fetchPaper) {
 if(!/^(MED:\d+|PMC:PMC\d+)$/i.test(identifier))throw new Error('Use a MED:123 or PMC:PMC123 paper identifier');
 const [source,id]=identifier.toUpperCase().split(':');
 if(source==='PMC') {
  const response=await fetcher(`${BASE}/${id}/fullTextXML`);if(!response.ok)throw new Error(`Europe PMC full text HTTP ${response.status}; open full text may not be available`);
  const fullText=await readBoundedText(response,MAX_FULL_TEXT_BYTES); return {sourceId:identifier,url:`https://europepmc.org/articles/${id}`,text:fullText.text.slice(0,MAX_FULL_TEXT_BYTES),truncated:fullText.truncated||fullText.text.length>MAX_FULL_TEXT_BYTES,format:'xml'};
 }
 const papers=await searchPapers(`EXT_ID:${id} AND SRC:${source}`,fetcher);
 if(!papers.length)throw new Error('Paper not found');return papers[0];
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
