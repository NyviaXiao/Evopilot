import {readFile} from 'node:fs/promises';
import {parse} from 'yaml';
import type {SubagentProfile} from '../agent/subagents.ts';
import {validateModelConfiguration, type ModelConfiguration, validateEndpoint} from './model-configuration.ts';
export interface AppConfiguration {
 model?: ModelConfiguration;
 execution?: { mode: 'disabled' | 'trusted-dedicated' | 'docker'; sharedReadOnlyRoots: string[]; image?: string };
 memory?: { embeddings?: { provider: 'openai' | 'openai-compatible'; model?: string; baseURL?: string; keyEnv?: string } };
 subagentProfiles?: SubagentProfile[];
 contextReserveTokens?: number;
 maxConcurrentSubagents?: number;
}
export async function loadAppConfiguration(path:string|undefined):Promise<AppConfiguration>{
 if(!path)return {};
 const value=parse(await readFile(path,'utf8')) as AppConfiguration;
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Application configuration must be a YAML object');
 if(value.model!==undefined)validateModelConfiguration(value.model);
 if(value.memory!==undefined){
  if(!value.memory||typeof value.memory!=='object'||Array.isArray(value.memory))throw new Error('memory must be a YAML object');
  const embeddings=value.memory.embeddings;
  if(embeddings!==undefined){
   if(!embeddings||typeof embeddings!=='object'||Array.isArray(embeddings)||!['openai','openai-compatible'].includes(embeddings.provider))throw new Error('memory.embeddings.provider must be openai or openai-compatible');
   for(const key of ['model','keyEnv'] as const)if(embeddings[key]!==undefined&&(typeof embeddings[key]!=='string'||!embeddings[key]!.trim()))throw new Error(`memory.embeddings.${key} must be a non-empty string`);
   if(embeddings.baseURL!==undefined)validateEndpoint(embeddings.baseURL);
   if(embeddings.keyEnv!==undefined&&!/^[A-Za-z_][A-Za-z0-9_]*$/.test(embeddings.keyEnv))throw new Error('Invalid memory.embeddings.keyEnv');
   if(embeddings.provider==='openai-compatible'&&(!embeddings.baseURL||!embeddings.keyEnv||!embeddings.model))throw new Error('Compatible embeddings require baseURL, keyEnv and model');
  }
 }
 if(value.execution&&(!['disabled','trusted-dedicated','docker'].includes(value.execution.mode)||!Array.isArray(value.execution.sharedReadOnlyRoots)||value.execution.sharedReadOnlyRoots.some(path=>typeof path!=='string')))throw new Error('Invalid execution mode or readonly roots');
 for(const key of ['contextReserveTokens','maxConcurrentSubagents'] as const)if(value[key]!==undefined&&(!Number.isSafeInteger(value[key])||value[key]!<1))throw new Error(`${key} must be a positive integer`);
 if(value.subagentProfiles){
  if(!Array.isArray(value.subagentProfiles))throw new Error('subagentProfiles must be an array');
  const names=new Set<string>();
  for(const profile of value.subagentProfiles){
   if(typeof profile.name!=='string'||!profile.name.trim()||typeof profile.instructions!=='string'||!profile.instructions.trim()||!Array.isArray(profile.capabilities)||!Array.isArray(profile.outputFields)||!profile.outputFields.length||profile.outputFields.some(field=>typeof field!=='string'||!field.trim())||!['fresh','selective','fork'].includes(profile.contextMode))throw new Error('Invalid subagent profile');
   if(names.has(profile.name))throw new Error(`Duplicate subagent profile: ${profile.name}`);
   names.add(profile.name);
   if(profile.capabilities.some(capability=>!['skills','memory','scientific','execution','literature','coding'].includes(capability)))throw new Error('Unknown subagent capability');
   if(!profile.outputFieldTypes||typeof profile.outputFieldTypes!=='object'||Array.isArray(profile.outputFieldTypes)||profile.outputFields.some(field=>!['string','string[]','number','boolean','object','object[]'].includes(profile.outputFieldTypes![field]!))||Object.keys(profile.outputFieldTypes).some(field=>!profile.outputFields.includes(field)))throw new Error(`Profile ${profile.name} requires a valid outputFieldTypes entry for every output field`);
   for(const key of ['maxConcurrent','maxTurns'] as const)if(profile[key]!==undefined&&(!Number.isSafeInteger(profile[key])||profile[key]!<1))throw new Error(`Profile ${profile.name}.${key} must be a positive integer`);
   if(profile.readOnly!==undefined&&typeof profile.readOnly!=='boolean')throw new Error(`Profile ${profile.name}.readOnly must be boolean`);
  }
 }
 return value;
}
