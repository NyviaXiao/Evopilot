import {defineExtension,hook,ToolTask} from '@earendil-works/pi-durable';
import {offloadToolOutput,TOOL_RESULT_INLINE_CHARS,TOOL_RESULT_PREVIEW_CHARS,toolOutputReferenceText,toolOutputText} from '../tool-results.ts';

export function createToolOutputExtension(dataDir:string){
 return defineExtension({name:'evopilot-tool-output',hooks:[hook(ToolTask,{
  afterTool:async(call,result,api)=>{
   if(call.parent||['read_tool_result','read_resource'].includes(call.name)||!result.output?.length)return;
   const text=toolOutputText(result.output);
   if(text.length<=TOOL_RESULT_INLINE_CHARS)return;
   const conversationId=String(api.conversationId);
   const saved=await offloadToolOutput(dataDir,conversationId,text);
   return {...result,output:[{type:'text',text:toolOutputReferenceText(saved.id,conversationId,saved.bytes,text.slice(0,TOOL_RESULT_PREVIEW_CHARS))}]};
  },
 })]});
}
