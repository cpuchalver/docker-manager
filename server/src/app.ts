import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import bcrypt from 'bcryptjs';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Config } from './config.js';
import { createPool, type Db } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { SecretBox } from './lib/crypto.js';
import { HttpError } from './lib/errors.js';
import authPlugin, { SESSION_COOKIE } from './plugins/auth.js';
import authRoutes from './modules/auth/routes.js';
import userRoutes from './modules/users/routes.js';
import serverRoutes from './modules/servers/routes.js';
import auditRoutes from './modules/audit/routes.js';
import { DockerRegistry } from './modules/servers/docker.js';
import { HealthMonitor } from './modules/servers/health.js';
import { MetricsCollector } from './modules/metrics/collector.js';
import containerRoutes from './modules/containers/routes.js';
import storageRoutes from './modules/storage/routes.js';
import stackRoutes from './modules/stacks/routes.js';
import { ComposeRunner } from './modules/stacks/runner.js';

declare module 'fastify' {
  interface FastifyInstance {
    config: Config;
    db: Db;
    secrets: SecretBox;
    dockers: DockerRegistry;
    health: HealthMonitor;
    metrics: MetricsCollector;
    compose: ComposeRunner;
  }
}

export interface BuildOptions {
  db?: Db;
  logger?: boolean;
  /** Start the periodic engine health checks (off in tests). */
  startBackground?: boolean;
}

export async function buildApp(config: Config, opts: BuildOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? true,
    trustProxy: true,
    bodyLimit: 2 * 1024 * 1024,
  });

  const db = opts.db ?? createPool(config.DATABASE_URL);
  const secrets = new SecretBox(config.ENCRYPTION_KEY);
  const dockers = new DockerRegistry(db, secrets, config.LOCAL_DOCKER_SOCKET);
  const health = new HealthMonitor(db, dockers, app.log);
  app.decorate('config', config);
  app.decorate('db', db);
  app.decorate('secrets', secrets);
  app.decorate('dockers', dockers);
  const metrics = new MetricsCollector(db, dockers, app.log, config.METRICS_INTERVAL_SECONDS * 1000);
  app.decorate('health', health);
  app.decorate('metrics', metrics);
  app.decorate('compose', new ComposeRunner(db, secrets, config.DOCKER_BIN, config.LOCAL_DOCKER_SOCKET));

  await migrate(db, (m) => app.log.info(m));
  // Operations cut short by a restart can never finish: mark them failed.
  await db.query(
    `UPDATE stack_operations SET status = 'failed', output = output || E'\n[interrompu par un redémarrage du serveur]\n', finished_at = now()
      WHERE status = 'running'`,
  );
  await db.query(`UPDATE stacks SET last_status = 'failed' WHERE last_status = 'running'`);
  await bootstrapAdmin(app);

  await app.register(cookie);
  await app.register(jwt, { secret: config.SESSION_SECRET, cookie: { cookieName: SESSION_COOKIE, signed: false } });
  await app.register(rateLimit, { global: false });
  await app.register(websocket);
  await app.register(authPlugin);

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ error: err.code, message: err.message });
    }
    const e = err as { statusCode?: number; code?: string; message: string };
    if (e.statusCode && e.statusCode < 500) {
      return reply.code(e.statusCode).send({ error: e.code ?? 'error', message: e.message });
    }
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: 'internal', message: 'Internal server error' });
  });

  await app.register(
    async (api) => {
      api.get('/health', async () => ({ ok: true }));
      await api.register(authRoutes);
      await api.register(userRoutes);
      await api.register(serverRoutes);
      await api.register(auditRoutes);
      await api.register(containerRoutes);
      await api.register(storageRoutes);
      await api.register(stackRoutes);
      api.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found', message: 'Not found' }));
    },
    { prefix: '/api' },
  );

  // Production: serve the built SPA, with client-side routing fallback.
  const webDist = config.WEB_DIST ? resolve(config.WEB_DIST) : undefined;
  if (webDist && existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api')) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'not_found', message: 'Not found' });
    });
  }

  if (opts.startBackground) {
    health.start();
    metrics.start();
  }
  app.addHook('onClose', async () => {
    health.stop();
    metrics.stop();
    if (!opts.db) await db.end();
  });

  return app;
}

async function bootstrapAdmin(app: FastifyInstance) {
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = app.config;
  const { rows } = await app.db.query('SELECT count(*)::int AS n FROM users');
  if (rows[0].n > 0) return;
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    app.log.warn('No users exist. Set ADMIN_EMAIL and ADMIN_PASSWORD to create the first admin.');
    return;
  }
  const hash = await bcrypt.hash(ADMIN_PASSWORD, 12);
  await app.db.query("INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Administrator', $2, 'admin')", [ADMIN_EMAIL, hash]);
  app.log.info({ email: ADMIN_EMAIL }, 'created bootstrap admin');
}
