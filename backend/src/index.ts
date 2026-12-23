import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { LogController, type FastifyError } from 'fastify';
import { initAuth } from './auth.ts';
import { config, DEFAULT_PASSWORD } from './config.ts';
import { migrate, pool, waitForDatabase } from './db.ts';
import { prepareStorage } from './images.ts';
import { sweepMusic } from './music.ts';
import { getPlans } from './plan.ts';
import { adminRoutes } from './routes/admin.ts';
import { authRoutes } from './routes/auth.ts';
import { publicRoutes } from './routes/public.ts';

const app = Fastify({
  // Only the bundled nginx (one hop) sits in front, so only its header is believed.
  trustProxy: (_address, hop) => hop < 1,
  logger: { level: process.env.LOG_LEVEL || 'info' },
  logController: new LogController({ disableRequestLogging: true }),
  ajv: { customOptions: { allowUnionTypes: true } },
});

await prepareStorage();
await waitForDatabase();
await migrate();
await initAuth();
const { draft, published } = await getPlans();
await sweepMusic([draft, published]).catch((error) => app.log.error(error));

await app.register(cookie);
await app.register(rateLimit, { global: false });
await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 200 } });

// nginx serves /media straight from the volume in production; this covers development.
await app.register(fastifyStatic, {
  root: config.publicDir,
  prefix: '/media/',
  index: false,
  immutable: true,
  maxAge: '365d',
});

app.setErrorHandler((error: FastifyError & { error?: string }, request, reply) => {
  const status = error.statusCode ?? 500;
  if (status >= 500) request.log.error(error);
  // Fastify's own `error` field is a status name; clients want one readable sentence.
  const message = status === 429 ? String(error.error ?? error.message) : error.message;
  void reply.code(status).send({ error: status >= 500 ? 'Something went wrong on the server.' : message });
});

await app.register(publicRoutes, { prefix: '/api' });
await app.register(authRoutes, { prefix: '/api/auth' });
await app.register(adminRoutes, { prefix: '/api/admin' });

if (config.adminPassword === DEFAULT_PASSWORD) {
  app.log.warn('ADMIN_PASSWORD is the default. Set your own in .env before making the site public.');
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  });
}

await app.listen({ port: config.port, host: '0.0.0.0' });
