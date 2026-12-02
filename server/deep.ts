import type {FastifyInstance} from 'fastify';
import type {AppRegistry} from './app.ts';
export interface DeepApi {
 approvals(projectId:string):unknown[];
 resolveApproval(projectId:string,id:string,decision:'approved'|'rejected'):Promise<unknown>;
 profiles():unknown[]|Promise<unknown[]>;
 subagents(conversationId:string):Promise<unknown[]>;
 subagent(conversationId:string,childConversationId:string,action:'get'|'wait'|'cancel'|'collect'):Promise<unknown>;
 context(projectId:string,conversationId?:string):Promise<unknown>;
 searchMemory(projectId:string,query:string):Promise<unknown>;
 memoryItem(projectId:string,id:string):Promise<unknown>;
 updateMemory(projectId:string,id:string,content:string|null):Promise<void>;
 researchState(conversationId:string):Promise<unknown>;
 updateResearchState(conversationId:string,state:Record<string,unknown>):Promise<unknown>;
 resources(projectId:string,ref:string,offset:number,limit:number):Promise<unknown>;
 history(conversationId:string,cursor?:string):Promise<{messages:Array<{role:string;content:string;nativeEntryId:string}>;nextCursor?:unknown}>;
 delegate(conversationId:string,input:{profile:string;task:string;mode:'foreground'|'background'|'parallel';contextMode:'fresh'|'selective'|'fork';requestId?:string;contextRefs?:string[]}):Promise<unknown>;
}
export function registerDeepApi(app:FastifyInstance,registry:AppRegistry,api:DeepApi) {
 const conversationForSession=(sessionId:string)=>{
  const session=registry.getSession(sessionId);
  if(!session.conversationId)throw Object.assign(new Error('Start a native research session first'),{statusCode:409});
  return session.conversationId;
 };
 app.post<{Params:{sessionId:string};Body:{profile:string;task:string;mode:'foreground'|'background'|'parallel';contextMode:'fresh'|'selective'|'fork';requestId?:string;contextRefs?:string[]}}>('/api/sessions/:sessionId/subagents',{
  schema:{body:{type:'object',required:['profile','task','mode','contextMode'],additionalProperties:false,properties:{
   profile:{type:'string',minLength:1},task:{type:'string',minLength:1,maxLength:20000},mode:{enum:['foreground','background','parallel']},contextMode:{enum:['fresh','selective','fork']},
   requestId:{type:'string',minLength:1,maxLength:200},contextRefs:{type:'array',maxItems:100,uniqueItems:true,items:{type:'string',minLength:1,maxLength:2000}},
  }}},
 },request=>api.delegate(conversationForSession(request.params.sessionId),request.body));
 app.get<{Params:{sessionId:string}}>('/api/sessions/:sessionId/subagents',request=>api.subagents(conversationForSession(request.params.sessionId)));
 app.get<{Params:{sessionId:string;childId:string}}>('/api/sessions/:sessionId/subagents/:childId',request=>api.subagent(conversationForSession(request.params.sessionId),request.params.childId,'get'));
 app.post<{Params:{sessionId:string;childId:string};Body:{action:'wait'|'cancel'|'collect'}}>('/api/sessions/:sessionId/subagents/:childId/actions',{
  schema:{body:{type:'object',required:['action'],additionalProperties:false,properties:{action:{enum:['wait','cancel','collect']}}}},
 },request=>api.subagent(conversationForSession(request.params.sessionId),request.params.childId,request.body.action));
 app.get<{Params:{projectId:string};Querystring:{sessionId?:string}}>('/api/projects/:projectId/harness',async request=>{
  const {projectId}=request.params;registry.getProject(projectId);const session=request.query.sessionId?registry.getSession(request.query.sessionId):undefined;
  if(session&&session.projectId!==projectId)throw Object.assign(new Error('Session belongs to a different project'),{statusCode:403});
  return {approvals:api.approvals(projectId),profiles:await api.profiles(),subagents:session?.conversationId?await api.subagents(session.conversationId):[],context:await api.context(projectId,session?.conversationId)};
 });
 app.post<{Params:{projectId:string;id:string};Body:{decision:'approved'|'rejected'}}>('/api/projects/:projectId/approvals/:id',{schema:{body:{type:'object',required:['decision'],additionalProperties:false,properties:{decision:{enum:['approved','rejected']}}}}},request=>api.resolveApproval(request.params.projectId,request.params.id,request.body.decision));
 app.get<{Params:{projectId:string};Querystring:{query:string}}>('/api/projects/:projectId/memory/search',{schema:{querystring:{type:'object',required:['query'],properties:{query:{type:'string',minLength:1,maxLength:2000}}}}},request=>{registry.getProject(request.params.projectId);return api.searchMemory(request.params.projectId,request.query.query);});
 app.get<{Params:{projectId:string;id:string}}>('/api/projects/:projectId/memory/items/:id',request=>{registry.getProject(request.params.projectId);return api.memoryItem(request.params.projectId,request.params.id);});
 app.put<{Params:{projectId:string;id:string};Body:{content:string}}>('/api/projects/:projectId/memory/items/:id',{schema:{body:{type:'object',required:['content'],additionalProperties:false,properties:{content:{type:'string',minLength:1,maxLength:100000}}}}},async request=>{registry.getProject(request.params.projectId);await api.updateMemory(request.params.projectId,request.params.id,request.body.content);return {saved:true};});
 app.delete<{Params:{projectId:string;id:string}}>('/api/projects/:projectId/memory/items/:id',async request=>{registry.getProject(request.params.projectId);await api.updateMemory(request.params.projectId,request.params.id,null);return {deleted:true};});
 app.get<{Params:{sessionId:string}}>('/api/sessions/:sessionId/research',async request=>{const session=registry.getSession(request.params.sessionId);if(!session.conversationId)return {state:registry.getResearchState(session.projectId),authority:'project_initial'};return {state:await api.researchState(session.conversationId),authority:'native_conversation'};});
 app.put<{Params:{sessionId:string};Body:{state:Record<string,unknown>}}>('/api/sessions/:sessionId/research',{schema:{body:{type:'object',required:['state'],properties:{state:{type:'object',additionalProperties:true}},additionalProperties:false}}},async request=>{const session=registry.getSession(request.params.sessionId);if(!session.conversationId){registry.setResearchState(session.projectId,request.body.state);return {state:registry.getResearchState(session.projectId),authority:'project_initial'};}return {state:await api.updateResearchState(session.conversationId,request.body.state),authority:'native_conversation'};});
 app.get<{Params:{projectId:string};Querystring:{ref:string;offset?:number;limit?:number}}>('/api/projects/:projectId/resources',{schema:{querystring:{type:'object',required:['ref'],properties:{ref:{type:'string',minLength:1},offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:65536}}}}},request=>{registry.getProject(request.params.projectId);return api.resources(request.params.projectId,request.query.ref,request.query.offset??0,request.query.limit??8192);});
}
