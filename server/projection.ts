import type {AgentEvent,ApprovalRequest,ExecutionSpec,Job} from '../contracts/index.ts';
function publicSpec(spec:ExecutionSpec):ExecutionSpec {
 return {...spec,...(spec.environment?{environment:Object.fromEntries(Object.keys(spec.environment).map(key=>[key,'[redacted]']))}:{})};
}
export function publicJob(job:Job):Job {return {...job,spec:publicSpec(job.spec)};}
export function publicApproval(approval:ApprovalRequest):ApprovalRequest {return {...approval,operation:publicSpec(approval.operation)};}
export function publicEvent(event:AgentEvent):AgentEvent {
 return {...event,data:JSON.parse(JSON.stringify(event.data,(key,value)=>key==='environment'&&value&&typeof value==='object'?Object.fromEntries(Object.keys(value).map(name=>[name,'[redacted]'])):value))};
}
