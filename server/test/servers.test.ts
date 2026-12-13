import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { createUser, dockerTls, DOCKER_HOST, DOCKER_PORT, hasDocker, login, setup, type TestCtx } from './helpers.js';

let ctx: TestCtx;
let admin: string;
let viewer: string;
let viewerId: string;
beforeAll(async () => {
  ctx = await setup();
  await createUser(ctx.db, 'admin@example.com', 'admin');
  viewerId = await createUser(ctx.db, 'viewer@example.com', 'viewer');
  admin = await login(ctx.app, 'admin@example.com');
  viewer = await login(ctx.app, 'viewer@example.com');
});
afterAll(() => ctx?.close());

describe('servers: validation and access', () => {
  it('rejects invalid TLS material', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/servers',
      headers: { cookie: admin },
      payload: { kind: 'tls', name: 'bad', host: 'example.com', tls: { ca: 'x', cert: 'y', key: 'z' } },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toMatch(/tls\.ca/);
  });

  it.runIf(hasDocker)('rejects a key that does not match the certificate', async () => {
    const tls = dockerTls();
    const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/servers',
      headers: { cookie: admin },
      payload: { kind: 'tls', name: 'mismatch', host: DOCKER_HOST, port: DOCKER_PORT, tls: { ...tls, key: otherKey } },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toMatch(/does not match/);
  });

  it('refuses the local engine when no socket is configured', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/servers',
      headers: { cookie: admin },
      payload: { kind: 'local', name: 'local' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toMatch(/LOCAL_DOCKER_SOCKET/);
  });

  it('forbids viewers from registering servers', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/servers',
      headers: { cookie: viewer },
      payload: { kind: 'tls', name: 'x', host: 'example.com', tls: { ca: 'x', cert: 'y', key: 'z' } },
    });
    expect(res.statusCode).toBe(403);
  });
});

describe.runIf(hasDocker)('servers: against a real TLS engine', () => {
  let serverId: string;

  it('registers an engine after verifying the connection', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/servers',
      headers: { cookie: admin },
      payload: { kind: 'tls', name: 'local', host: DOCKER_HOST, port: DOCKER_PORT, tls: dockerTls() },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().server).toMatchObject({ name: 'local', status: 'online' });
    expect(res.json().server).not.toHaveProperty('tls_key');
    expect(res.json().tls.certExpiresAt).toBeTruthy();
    serverId = res.json().server.id;
  });

  it('stores TLS material encrypted', async () => {
    const { rows } = await ctx.db.query('SELECT tls_key FROM servers WHERE id = $1', [serverId]);
    expect(rows[0].tls_key.startsWith('v1:')).toBe(true);
    expect(rows[0].tls_key).not.toContain('PRIVATE KEY');
  });

  it('refuses an unreachable engine', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/servers',
      headers: { cookie: admin },
      payload: { kind: 'tls', name: 'down', host: '127.0.0.1', port: 1, tls: dockerTls() },
    });
    expect(res.statusCode).toBe(502);
  });

  it('hides unassigned servers from non-admins, then shows them once assigned', async () => {
    let list = await ctx.app.inject({ method: 'GET', url: '/api/servers', headers: { cookie: viewer } });
    expect(list.json().servers).toHaveLength(0);
    const info = await ctx.app.inject({ method: 'GET', url: `/api/servers/${serverId}/info`, headers: { cookie: viewer } });
    expect(info.statusCode).toBe(404);

    await ctx.app.inject({
      method: 'PATCH',
      url: `/api/users/${viewerId}`,
      headers: { cookie: admin },
      payload: { serverIds: [serverId] },
    });
    viewer = await login(ctx.app, 'viewer@example.com');
    list = await ctx.app.inject({ method: 'GET', url: '/api/servers', headers: { cookie: viewer } });
    expect(list.json().servers.map((s: { id: string }) => s.id)).toEqual([serverId]);
  });

  it('returns engine info and live status', async () => {
    const info = await ctx.app.inject({ method: 'GET', url: `/api/servers/${serverId}/info`, headers: { cookie: viewer } });
    expect(info.statusCode).toBe(200);
    expect(info.json().info.serverVersion).toBeTruthy();
    const test = await ctx.app.inject({ method: 'POST', url: `/api/servers/${serverId}/test`, headers: { cookie: viewer } });
    expect(test.json()).toMatchObject({ status: 'online' });
  });

  it('marks a server offline when its endpoint stops answering', async () => {
    await ctx.app.inject({
      method: 'PATCH',
      url: `/api/servers/${serverId}`,
      headers: { cookie: admin },
      payload: { port: 1, verify: false },
    });
    const test = await ctx.app.inject({ method: 'POST', url: `/api/servers/${serverId}/test`, headers: { cookie: admin } });
    expect(test.json().status).toBe('offline');
    await ctx.app.inject({ method: 'PATCH', url: `/api/servers/${serverId}`, headers: { cookie: admin }, payload: { port: DOCKER_PORT } });
  });
});
