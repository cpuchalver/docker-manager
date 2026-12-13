import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Docker from 'dockerode';
import WebSocket from 'ws';
import { createUser, dockerTls, DOCKER_HOST, DOCKER_PORT, hasDocker, login, setup, type TestCtx } from './helpers.js';

const IMAGE = process.env.TEST_IMAGE ?? 'alpine:3.20';

describe.runIf(hasDocker)('containers, logs and metrics', () => {
  let ctx: TestCtx;
  let admin: string;
  let operator: string;
  let viewer: string;
  let serverId: string;
  let cid: string;
  let base: string;
  const docker = hasDocker ? new Docker({ protocol: 'https', host: DOCKER_HOST, port: DOCKER_PORT, ...dockerTls() }) : (null as never);

  beforeAll(async () => {
    ctx = await setup();
    await createUser(ctx.db, 'admin@example.com', 'admin');
    const opId = await createUser(ctx.db, 'op@example.com', 'operator');
    const viewerId = await createUser(ctx.db, 'viewer@example.com', 'viewer');
    admin = await login(ctx.app, 'admin@example.com');
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/servers',
      headers: { cookie: admin },
      payload: { kind: 'tls', name: 'local', host: DOCKER_HOST, port: DOCKER_PORT, tls: dockerTls() },
    });
    serverId = res.json().server.id;
    await ctx.db.query('INSERT INTO user_servers VALUES ($1, $3), ($2, $3)', [opId, viewerId, serverId]);
    operator = await login(ctx.app, 'op@example.com');
    viewer = await login(ctx.app, 'viewer@example.com');

    await new Promise<void>((resolve, reject) =>
      docker.pull(IMAGE, (err: Error | null, stream: NodeJS.ReadableStream) =>
        err ? reject(err) : docker.modem.followProgress(stream, (e) => (e ? reject(e) : resolve())),
      ),
    );
    const c = await docker.createContainer({
      Image: IMAGE,
      name: `dm-test-${Date.now()}`,
      Env: ['SECRET_TOKEN=hunter2'],
      Cmd: ['sh', '-c', 'i=0; while true; do echo "out $i"; echo "err $i" >&2; i=$((i+1)); sleep 0.2; done'],
      Labels: { 'com.docker.compose.project': 'demo' },
    });
    await c.start();
    cid = c.id;
    base = await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    await new Promise((r) => setTimeout(r, 800));
  });

  afterAll(async () => {
    await docker
      ?.getContainer(cid)
      .remove({ force: true })
      .catch(() => {});
    await ctx?.close();
  });

  const get = (url: string, cookie: string) => ctx.app.inject({ method: 'GET', url, headers: { cookie } });

  it('lists containers with compose metadata', async () => {
    const res = await get(`/api/servers/${serverId}/containers`, viewer);
    expect(res.statusCode).toBe(200);
    const c = res.json().containers.find((x: { id: string }) => x.id === cid);
    expect(c).toMatchObject({ state: 'running', image: IMAGE, composeProject: 'demo' });
  });

  it('hides environment variables from non-admins', async () => {
    const v = await get(`/api/servers/${serverId}/containers/${cid}`, viewer);
    expect(v.json().container.env).toBeNull();
    const a = await get(`/api/servers/${serverId}/containers/${cid}`, admin);
    expect(a.json().container.env).toContain('SECRET_TOKEN=hunter2');
  });

  it('returns demultiplexed stdout and stderr logs', async () => {
    const res = await get(`/api/servers/${serverId}/containers/${cid}/logs?tail=20`, viewer);
    const lines = res.json().lines as { stream: string; text: string; ts: string }[];
    expect(lines.some((l) => l.stream === 'stdout' && l.text.startsWith('out '))).toBe(true);
    expect(lines.some((l) => l.stream === 'stderr' && l.text.startsWith('err '))).toBe(true);
    expect(lines[0].ts).toMatch(/^\d{4}-/);
  });

  it('streams logs over WebSocket', async () => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/api/servers/${serverId}/containers/${cid}/logs/stream?tail=5`, {
      headers: { cookie: viewer },
    });
    const got = await new Promise<{ text: string }[]>((resolve, reject) => {
      const acc: { text: string }[] = [];
      ws.on('message', (m) => {
        acc.push(...JSON.parse(String(m)).lines);
        if (acc.length >= 10) resolve(acc);
      });
      ws.on('error', reject);
      setTimeout(() => reject(new Error('timeout')), 8000);
    });
    ws.close();
    expect(got.length).toBeGreaterThanOrEqual(10);
  });

  it('rejects unauthenticated WebSocket connections', async () => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/api/servers/${serverId}/containers/${cid}/logs/stream`);
    const status = await new Promise<number>((resolve) => ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0)));
    expect(status).toBe(401);
  });

  it('streams live stats over WebSocket', async () => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/api/servers/${serverId}/containers/${cid}/stats/stream`, {
      headers: { cookie: viewer },
    });
    const msg = await new Promise<Record<string, number>>((resolve, reject) => {
      ws.once('message', (m) => resolve(JSON.parse(String(m))));
      setTimeout(() => reject(new Error('timeout')), 8000);
    });
    ws.close();
    expect(msg.memUsage).toBeGreaterThan(0);
    expect(msg).toHaveProperty('cpuPercent');
    expect(msg.pids).toBeGreaterThan(0);
  });

  it('collects a metrics history', async () => {
    await ctx.app.metrics.collectServer(serverId);
    await ctx.app.metrics.collectServer(serverId);
    const s = await get(`/api/servers/${serverId}/metrics`, viewer);
    expect(s.json().samples).toHaveLength(2);
    expect(s.json().containers.some((c: { id: string }) => c.id === cid)).toBe(true);
    const c = await get(`/api/servers/${serverId}/containers/${cid.slice(0, 12)}/metrics`, viewer);
    expect(c.json().samples).toHaveLength(2);
    expect(c.json().latest.memUsage).toBeGreaterThan(0);
  });

  it('lets operators but not viewers stop and start containers, and audits it', async () => {
    const denied = await ctx.app.inject({
      method: 'POST',
      url: `/api/servers/${serverId}/containers/${cid}/stop`,
      headers: { cookie: viewer },
    });
    expect(denied.statusCode).toBe(403);
    const stop = await ctx.app.inject({
      method: 'POST',
      url: `/api/servers/${serverId}/containers/${cid}/stop`,
      headers: { cookie: operator },
    });
    expect(stop.statusCode).toBe(200);
    expect((await docker.getContainer(cid).inspect()).State.Running).toBe(false);
    const start = await ctx.app.inject({
      method: 'POST',
      url: `/api/servers/${serverId}/containers/${cid}/start`,
      headers: { cookie: operator },
    });
    expect(start.statusCode).toBe(200);
    const audit = await get('/api/audit', admin);
    expect(audit.json().entries.map((e: { action: string }) => e.action)).toEqual(
      expect.arrayContaining(['container.stop', 'container.start']),
    );
  });

  it('returns 404 for an unknown container and 400 for a malformed id', async () => {
    expect((await get(`/api/servers/${serverId}/containers/doesnotexist`, viewer)).statusCode).toBe(404);
    expect((await get(`/api/servers/${serverId}/containers/..%2Fetc`, viewer)).statusCode).toBe(400);
  });

  it('only lets admins remove containers', async () => {
    const op = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/servers/${serverId}/containers/${cid}?force=true`,
      headers: { cookie: operator },
    });
    expect(op.statusCode).toBe(403);
    const ad = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/servers/${serverId}/containers/${cid}?force=true`,
      headers: { cookie: admin },
    });
    expect(ad.statusCode).toBe(204);
  });
});
