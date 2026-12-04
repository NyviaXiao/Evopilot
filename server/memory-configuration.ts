import type { MemoryStoreOptions } from '../agent/resources.ts';
import type { AppConfiguration } from './configuration.ts';

const DEFAULT_OPENAI_EMBEDDING_MODEL = 'text-embedding-3-small';

export function createMemoryStoreOptions(
 configuration: AppConfiguration,
): MemoryStoreOptions {
 const embedding = configuration.memory?.embeddings;
 if (!embedding) return {};

 const keyEnv = embedding.keyEnv ?? 'OPENAI_API_KEY';
 const apiKey = process.env[keyEnv];
 if (!apiKey?.trim()) throw new Error(`memory.embeddings requires ${keyEnv} in the server environment.`);

 const model = embedding.model ?? DEFAULT_OPENAI_EMBEDDING_MODEL;
 const baseURL = (embedding.baseURL ?? 'https://api.openai.com/v1').replace(/\/$/, '');
 return {
  embed: {
   id: embedding.baseURL ? `${embedding.provider}:${baseURL}:${model}` : `openai:${model}`,
   async embed(input: string): Promise<number[]> {
    const response = await fetch(`${baseURL}/embeddings`, {
     method: 'POST',
     headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
     },
     body: JSON.stringify({ model, input, encoding_format: 'float' }),
    });
    if (!response.ok) throw new Error(`OpenAI embedding request failed with HTTP ${response.status}.`);

    const payload: unknown = await response.json();
    if (!payload || typeof payload !== 'object' || !('data' in payload) || !Array.isArray(payload.data)) {
     throw new Error('OpenAI embedding response did not contain a data array.');
    }
    const first = payload.data[0];
    if (!first || typeof first !== 'object' || !('embedding' in first) || !Array.isArray(first.embedding)) {
     throw new Error('OpenAI embedding response did not contain a finite embedding vector.');
    }
    const vector: unknown[] = first.embedding;
    if (vector.length === 0 || vector.some((value: unknown) => typeof value !== 'number' || !Number.isFinite(value))) {
     throw new Error('OpenAI embedding response did not contain a finite embedding vector.');
    }
    return vector as number[];
   },
  },
 };
}
