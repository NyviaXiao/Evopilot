import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import { resolve } from 'node:path';
import { createDependencies } from './bootstrap.ts';
import { createApp } from './app.ts';

if (existsSync('.env')) process.loadEnvFile('.env');

const { dependencies, close } = await createDependencies();
const app = createApp(dependencies);
const port = Number(process.env.PORT ?? 3000);
const staticRoot = resolve('dist');
if (existsSync(resolve(staticRoot, 'index.html'))) {
  await app.register(fastifyStatic, { root: staticRoot, prefix: '/' });
  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api')) return reply.code(404).send({ error: 'Not found.' });
    return reply.sendFile('index.html');
  });
}
await app.listen({ host: '127.0.0.1', port });
process.stdout.write(`EvoPilot API listening on http://127.0.0.1:${port}\n`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    await close();
  });
}
