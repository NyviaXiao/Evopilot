import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAppConfiguration } from '../server/configuration.ts';
import { createMemoryStoreOptions } from '../server/memory-configuration.ts';

test('memory embedding defaults to keyword and configured OpenAI embeddings use the server key', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-memory-config-'));
 const priorKey = process.env.OPENAI_API_KEY;
 const priorFetch = globalThis.fetch;
 try {
  delete process.env.OPENAI_API_KEY;
  const defaults = await loadAppConfiguration(undefined);
  assert.equal(createMemoryStoreOptions(defaults).embed, undefined);

  const configPath = join(workspace, 'evopilot.yaml');
  await writeFile(configPath, 'memory:\n  embeddings:\n    provider: openai\n    model: text-embedding-3-small\n', 'utf8');
  const configuration = await loadAppConfiguration(configPath);
  assert.throws(() => createMemoryStoreOptions(configuration), /OPENAI_API_KEY/);

  process.env.OPENAI_API_KEY = 'test-only-secret';
  const options = createMemoryStoreOptions(configuration);
  assert.equal(options.embed?.id, 'openai:text-embedding-3-small');
  globalThis.fetch = async (input, init) => {
   assert.equal(String(input), 'https://api.openai.com/v1/embeddings');
   assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-only-secret');
   assert.deepEqual(JSON.parse(String(init?.body)), { model: 'text-embedding-3-small', input: 'memory query', encoding_format: 'float' });
   return new Response(JSON.stringify({ data: [{ embedding: [0.25, -0.75] }] }), { status: 200 });
  };
  assert.deepEqual(await options.embed!.embed('memory query'), [0.25, -0.75]);

  globalThis.fetch = async () => new Response('secret must not be surfaced', { status: 503 });
  await assert.rejects(options.embed!.embed('memory query'), (error: Error) => {
   assert.match(error.message, /HTTP 503/);
   assert.doesNotMatch(error.message, /test-only-secret|secret must not be surfaced/);
   return true;
  });
 } finally {
  if (priorKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = priorKey;
  globalThis.fetch = priorFetch;
  await rm(workspace, { recursive: true });
 }
});
