import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { Role } from '../src/lib/rbac.js';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://dm:dm@localhost:5432/dm_test';

/** Directory with ca.pem/cert.pem/key.pem for a reachable TLS engine (see scripts/gen-docker-tls.sh). */
export const DOCKER_TLS_DIR = process.env.TEST_DOCKER_TLS_DIR;
export const DOCKER_HOST = process.env.TEST_DOCKER_HOST ?? 'localhost';
export const DOCKER_PORT = Number(process.env.TEST_DOCKER_PORT ?? 2376);
export const hasDocker = Boolean(DOCKER_TLS_DIR && existsSync(join(DOCKER_TLS_DIR, 'cert.pem')));

export function dockerTls() {
  const dir = DOCKER_TLS_DIR!;
  return {
    ca: readFileSync(join(dir, 'ca.pem'), 'utf8'),
    cert: readFileSync(join(dir, 'cert.pem'), 'utf8'),
    key: readFileSync(join(dir, 'key.pem'), 'utf8'),
  };
}

export const PASSWORD = 'correct-horse-battery';

export interface TestCtx {
  app: FastifyInstance;
  db: pg.Pool;
  close: () => Promise<void>;
}

export async function setup(): Promise<TestCtx> {
  const db = new pg.Pool({ connectionString: TEST_DB });
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DB,
    SESSION_SECRET: 'test-secret-test-secret-test-secret-!!',
    ENCRYPTION_KEY: '0'.repeat(64),
    COOKIE_SECURE: 'false',
  });
  const app = await buildApp(config, { db, logger: false });
  await app.ready();
  return {
    app,
    db,
    close: async () => {
      await app.close();
      await db.end();
    },
  };
}

export async function createUser(db: pg.Pool, email: string, role: Role): Promise<string> {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const { rows } = await db.query('INSERT INTO users (email, name, password_hash, role) VALUES ($1, $1, $2, $3) RETURNING id', [
    email,
    hash,
    role,
  ]);
  return rows[0].id;
}

/** Logs in and returns a cookie header value for subsequent requests. */
export async function login(app: FastifyInstance, email: string, password = PASSWORD): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.statusCode} ${res.body}`);
  return cookieOf(res);
}

export function cookieOf(res: LightMyRequestResponse): string {
  const c = res.cookies.find((c) => c.name === 'dm_session');
  if (!c) throw new Error('no session cookie');
  return `dm_session=${c.value}`;
}
