import {createModels, createProvider, envApiKeyAuth, type Model, type Models, type Provider} from '@earendil-works/pi-ai';
import {builtinProviders} from '@earendil-works/pi-ai/providers/all';
import {openAICompletionsApi} from '@earendil-works/pi-ai/api/openai-completions.lazy';
import type {AppConfiguration} from './configuration.ts';

export interface ModelConfiguration {
 provider: string;
 modelId: string;
 baseURL?: string;
 keyEnv?: string;
 contextWindow?: number;
 maxTokens?: number;
 input?: ('text' | 'image')[];
 reasoning?: boolean;
 tools?: boolean;
 maxRetries?: number;
 maxRetryDelayMs?: number;
}

export function validateEndpoint(value: string): void {
 const url = new URL(value);
 if(!['http:', 'https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw new Error('baseURL requires an HTTP(S) URL without credentials, query or fragment');
}

export function validateModelConfiguration(value: ModelConfiguration): void {
 if(!value||typeof value!=='object'||Array.isArray(value)||typeof value.provider!=='string'||!value.provider.trim()||typeof value.modelId!=='string'||!value.modelId.trim())throw new Error('Configured model requires provider and modelId');
 if(value.baseURL!==undefined)validateEndpoint(value.baseURL);
 if(value.keyEnv!==undefined&&(typeof value.keyEnv!=='string'||!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value.keyEnv)))throw new Error('model.keyEnv must be an environment variable name');
 for(const key of ['contextWindow','maxTokens','maxRetryDelayMs'] as const)if(value[key]!==undefined&&(!Number.isSafeInteger(value[key])||value[key]!<1))throw new Error(`model.${key} must be a positive integer`);
 if(value.maxRetries!==undefined&&(!Number.isSafeInteger(value.maxRetries)||value.maxRetries<0||value.maxRetries>5))throw new Error('model.maxRetries must be between 0 and 5');
 if(value.maxTokens!==undefined&&value.contextWindow!==undefined&&value.maxTokens>value.contextWindow)throw new Error('model.maxTokens must not exceed contextWindow');
 if(value.input!==undefined&&(!Array.isArray(value.input)||!value.input.includes('text')||value.input.some(item=>!['text','image'].includes(item))))throw new Error('model.input must contain text and optionally image');
 for(const key of ['reasoning','tools'] as const)if(value[key]!==undefined&&typeof value[key]!=='boolean')throw new Error(`model.${key} must be boolean`);
 if(value.tools===false)throw new Error('EvoPilot requires a model with tool calling support');
}

/** Register a real Pi provider; construction performs no inference or catalog requests. */
export function createModelConfiguration(configuration: AppConfiguration, selected: ModelConfiguration | null | undefined = configuration.model): {model: {provider:string;modelId:string} | undefined; models:Models} {
 const models=createModels();
 if(!selected)return {model:undefined,models};
 validateModelConfiguration(selected);
 const custom=selected.provider==='openai-compatible';
 let provider:Provider|undefined=custom?undefined:builtinProviders().find(item=>item.id===selected.provider);
 if(!custom&&!provider)throw new Error(`Unknown Pi provider: ${selected.provider}`);
 const existing=provider?.getModels().find(item=>item.id===selected.modelId);
 if(!existing){
  if(!selected.baseURL||!selected.keyEnv||!selected.contextWindow||!selected.maxTokens||!selected.input||selected.reasoning===undefined||selected.tools!==true)throw new Error('Custom model requires baseURL, keyEnv, contextWindow, maxTokens, input, reasoning and tools: true');
  if(!custom&&selected.provider!=='zai'&&selected.provider!=='zai-coding-cn')throw new Error('Custom model IDs require openai-compatible or zai provider');
  const model:Model<'openai-completions'>={
   id:selected.modelId,name:selected.modelId,provider:selected.provider,api:'openai-completions',
   baseUrl:selected.baseURL!,reasoning:selected.reasoning!,input:selected.input!,contextWindow:selected.contextWindow!,maxTokens:selected.maxTokens!,
   cost:{input:0,output:0,cacheRead:0,cacheWrite:0},
   compat: selected.provider.startsWith('zai') ? {supportsStore:false,supportsReasoningEffort:false,maxTokensField:'max_tokens',thinkingFormat:'zai',zaiToolStream:true} : {supportsStore:false,maxTokensField:'max_tokens'},
  };
  provider=createProvider({id:selected.provider,baseUrl:selected.baseURL,auth:{apiKey:envApiKeyAuth(selected.provider,[selected.keyEnv!])},models:[model],api:openAICompletionsApi()});
 }
 const configured=provider!;
 const registered=configured.getModels().find(model=>model.id===selected.modelId)!;
 const effective={...registered,baseUrl:selected.baseURL??registered.baseUrl,contextWindow:selected.contextWindow??registered.contextWindow,maxTokens:selected.maxTokens??registered.maxTokens,input:selected.input??registered.input,reasoning:selected.reasoning??registered.reasoning};
 if(effective.maxTokens>effective.contextWindow)throw new Error('model.maxTokens must not exceed contextWindow');
 const defaults={maxRetries:selected.maxRetries??2,maxRetryDelayMs:selected.maxRetryDelayMs??10000};
 models.setProvider({...configured,
  baseUrl:selected.baseURL??configured.baseUrl,
  auth:selected.keyEnv?{apiKey:envApiKeyAuth(selected.provider,[selected.keyEnv])}:configured.auth,
  getModels:()=>[effective],
  getAllModels:()=>[effective],
  stream:(model,context,options)=>configured.stream(model,context,Object.assign({},options,defaults)),
  streamSimple:(model,context,options)=>configured.streamSimple(model,context,{...options,...defaults}),
 });
 return {model:{provider:selected.provider,modelId:selected.modelId},models};
}
