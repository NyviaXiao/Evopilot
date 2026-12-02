import {defineSignal} from '@earendil-works/pi-durable';
import {obj,str} from '@earendil-works/pi-schema';

export const JOB_COMPLETED=defineSignal({name:'evopilot.job-completed',version:1,schema:obj({jobId:str()})});
export const APPROVAL_RESOLVED=defineSignal({name:'evopilot.approval-resolved',version:1,schema:obj({approvalId:str()})});
