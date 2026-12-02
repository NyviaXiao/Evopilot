import {defineExtension,hook,ToolTask,type ConversationId,type ToolHooks} from '@earendil-works/pi-durable';
import type {Context} from '@earendil-works/chord/context';
import type {ApprovalRequest,ExecutionSpec,Job} from '../../contracts/index.ts';
import type {ConversationBinding} from '../harness-policy.ts';
import {createCancelOperation} from '../../execution/identity.ts';
import {APPROVAL_RESOLVED} from '../signals.ts';

export interface ApprovalBackend {
 createApprovalRequest(input:{projectId:string;sessionId?:string;operation:ExecutionSpec;reason:string;requestKey:string}):Promise<ApprovalRequest>;
 getApprovalRequest(id:string):ApprovalRequest|undefined;
}

export function createPolicyExtension(options:{
 bindingFor(conversationId:ConversationId,context:Context):Promise<ConversationBinding>;
 workspace(projectId:string):string;
 projectJob(projectId:string,id:string):Job;
 approvals?:ApprovalBackend;
 authorizeTool?:ToolHooks['beforeTool'];
}){
 return defineExtension({name:'evopilot-policy',hooks:[hook(ToolTask,{
  beforeTool:async(call,api,context)=>{
   const authorization=await options.authorizeTool?.(call,api,context);
   if(authorization?.block||authorization?.sleep)return authorization;
   if(!options.approvals||!['submit_job','cancel_job'].includes(call.name))return authorization;
   const binding=await options.bindingFor(api.conversationId,context);
   const args=authorization?.arguments??call.arguments;
   const requestKey=`${api.conversationId}:${api.taskId}`;
   const operation:ExecutionSpec=call.name==='submit_job'?{
    projectId:binding.projectId,sessionId:binding.sessionId,
    command:String(args.command),args:args.args as string[],cpus:Number(args.cpus),
    nativeContext:{conversationId:String(api.conversationId),toolTaskId:String(api.taskId)},
    cwd:typeof args.cwd==='string'?args.cwd:options.workspace(binding.projectId),
    idempotencyKey:await api.memo('evopilot.execution.idempotency-key',typeof args.idempotencyKey==='string'?args.idempotencyKey:`approval:${requestKey}`,context),
    ...(typeof args.memoryMb==='number'?{memoryMb:args.memoryMb}:{}),
    ...(Array.isArray(args.outputs)?{outputs:args.outputs as string[]}:{}),
    ...(Array.isArray(args.inputs)?{inputs:args.inputs as string[]}:{}),
    ...(args.parameters&&typeof args.parameters==='object'&&!Array.isArray(args.parameters)?{parameters:args.parameters as Record<string,unknown>}:{}),
   }:createCancelOperation(options.projectJob(binding.projectId,String(args.jobId)));
   const requestId=await api.memo<string>('evopilot.approval.request-id',context);
   const approval=requestId?options.approvals.getApprovalRequest(requestId):await options.approvals.createApprovalRequest({projectId:binding.projectId,sessionId:binding.sessionId,operation,reason:call.name==='submit_job'?`Submit scientific job: ${operation.command}`:`Cancel scientific job ${String(args.jobId)}`,requestKey});
   if(!approval)throw new Error(`Approval request ${requestId} was not found.`);
   await api.memo('evopilot.approval.request-id',approval.id,context);
   if(approval.status==='pending')return {sleep:{signals:[APPROVAL_RESOLVED.key(approval.id)]}};
   if(approval.status==='rejected')return {block:approval.resolutionNote??'The operation was not approved.'};
   return {arguments:{...args,approvalId:approval.id}};
  },
 })]});
}
