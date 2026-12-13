import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Docker from 'dockerode';
import WebSocket from 'ws';
import { createUser, dockerTls, DOCKER_HOST, DOCKER_PORT, hasDocker, login, setup, type TestCtx } from './helpers.js';

const IMAGE = process.env.TEST_IMAGE ?? 'alpine:3.20';
const PULL_IMAGE = process.env.TEST_PULL_IMAGE ?? 'busybox:1.36';

describe.runIf(hasDocker)('images and volumes', () => {
  let ctx: TestCtx;
  let admin: string;
  let operator: string;
  let viewer: string;
  let serverId: string;
  let base: string;
  const vol = `dm-test-vol-${Date.now()}`;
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
    await docker
      .getImage(PULL_IMAGE)
      .remove({ force: true })
      .catch(() => {});
    base = await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  });

  afterAll(async () => {
    await docker
      ?.getVolume(vol)
      .remove()
      .catch(() => {});
    await ctx?.close();
  });

  const req = (method: 'GET' | 'POST' | 'DELETE', url: string, cookie: string, payload?: object) =>
    ctx.app.inject({ method, url: `/api/servers/${serverId}${url}`, headers: { cookie }, payload });

  function pull(cookie: string, image: string) {
    const ws = new WebSocket(
      `${base.replace('http', 'ws')}/api/servers/${serverId}/images/pull/stream?image=${encodeURIComponent(image)}`,
      {
        headers: { cookie },
      },
    );
    return new Promise<{ events: { event: string; status?: string; message?: string }[] }>((resolve, reject) => {
      const events: { event: string }[] = [];
      ws.on('message', (m) => {
        const e = JSON.parse(String(m));
        events.push(e);
        if (e.event === 'done' || e.event === 'error') resolve({ events: events as never });
      });
      ws.on('unexpected-response', (_r, res) => resolve({ events: [{ event: 'http', status: String(res.statusCode) } as never] }));
      ws.on('error', reject);
      setTimeout(() => reject(new Error('pull timeout')), 90_000);
    });
  }

  it('forbids viewers from pulling', async () => {
    const r = await pull(viewer, PULL_IMAGE);
    expect(r.events.at(-1)).toMatchObject({ event: 'error', status: 403 });
  });

  it('pulls an image with progress events (operator)', async () => {
    const r = await pull(operator, PULL_IMAGE);
    expect(r.events.at(-1)).toMatchObject({ event: 'done', image: PULL_IMAGE });
    expect(r.events.some((e) => e.event === 'progress')).toBe(true);
  }, 120_000);

  it('reports a clean error for an unknown image', async () => {
    const r = await pull(operator, 'docker-manager-does-not-exist/nope:1');
    expect(r.events.at(-1)?.event).toBe('error');
  }, 60_000);

  it('lists images with the containers using them', async () => {
    const c = await docker.createContainer({ Image: IMAGE, name: `dm-img-user-${Date.now()}`, Cmd: ['true'] });
    try {
      const res = await req('GET', '/images', viewer);
      const imgs = res.json().images as { tags: string[]; containers: string[]; size: number }[];
      const alpine = imgs.find((i) => i.tags.includes(IMAGE))!;
      expect(alpine.size).toBeGreaterThan(0);
      expect(alpine.containers.length).toBeGreaterThan(0);
      expect(imgs.some((i) => i.tags.includes(PULL_IMAGE))).toBe(true);
    } finally {
      await c.remove({ force: true });
    }
  });

  it('inspects an image with its layers', async () => {
    const res = await req('GET', `/images/${encodeURIComponent(PULL_IMAGE)}`, viewer);
    expect(res.statusCode).toBe(200);
    expect(res.json().image.layers.length).toBeGreaterThan(0);
    expect(res.json().image.config.env).toBeNull();
  });

  it('only lets admins remove images', async () => {
    expect((await req('DELETE', `/images/${encodeURIComponent(PULL_IMAGE)}`, operator)).statusCode).toBe(403);
    const ok = await req('DELETE', `/images/${encodeURIComponent(PULL_IMAGE)}`, admin);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().removed.length).toBeGreaterThan(0);
  });

  it('refuses to remove an image used by a container without force', async () => {
    const c = await docker.createContainer({ Image: IMAGE, name: `dm-img-lock-${Date.now()}`, Cmd: ['true'] });
    try {
      const res = await req('DELETE', `/images/${encodeURIComponent(IMAGE)}`, admin);
      expect(res.statusCode).toBe(409);
    } finally {
      await c.remove({ force: true });
    }
  });

  it('prunes dangling images', async () => {
    const res = await req('POST', '/images/prune', admin, { all: false });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveProperty('spaceReclaimed');
  });

  it('creates, lists and removes volumes with role checks', async () => {
    expect((await req('POST', '/volumes', viewer, { name: vol })).statusCode).toBe(403);
    expect((await req('POST', '/volumes', operator, { name: vol, labels: { team: 'ops' } })).statusCode).toBe(201);
    expect((await req('POST', '/volumes', operator, { name: '../etc' })).statusCode).toBe(400);

    const c = await docker.createContainer({
      Image: IMAGE,
      name: `dm-vol-user-${Date.now()}`,
      Cmd: ['true'],
      HostConfig: { Binds: [`${vol}:/data`] },
    });
    const list = await req('GET', '/volumes', viewer);
    const v = list.json().volumes.find((x: { name: string }) => x.name === vol);
    expect(v).toMatchObject({ driver: 'local', labels: { team: 'ops' }, anonymous: false });
    expect(v.containers).toHaveLength(1);

    expect((await req('DELETE', `/volumes/${vol}`, operator)).statusCode).toBe(403);
    expect((await req('DELETE', `/volumes/${vol}`, admin)).statusCode).toBe(409); // in use
    await c.remove({ force: true });
    expect((await req('DELETE', `/volumes/${vol}`, admin)).statusCode).toBe(204);
  });

  it('reports disk usage and networks', async () => {
    const df = await req('GET', '/disk-usage', viewer);
    expect(df.statusCode).toBe(200);
    expect(df.json().images.total).toBeGreaterThan(0);
    const nets = await req('GET', '/networks', viewer);
    expect(nets.json().networks.map((n: { name: string }) => n.name)).toContain('bridge');
  });

  it('audits destructive operations', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/audit', headers: { cookie: admin } });
    const actions = res.json().entries.map((e: { action: string }) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['image.pull', 'image.remove', 'image.prune', 'volume.create', 'volume.remove']));
  });
});
