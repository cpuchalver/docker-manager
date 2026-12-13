import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Docker from 'dockerode';
import WebSocket from 'ws';
import { createUser, dockerTls, DOCKER_HOST, DOCKER_PORT, hasDocker, login, setup, type TestCtx } from './helpers.js';

const IMAGE = process.env.TEST_IMAGE ?? 'alpine:3.20';
const NAME = `dmtest${Date.now().toString(36)}`;

const composeV1 = `services:
  app:
    image: ${IMAGE}
    command: ["sh", "-c", "echo $$GREETING; sleep 3600"]
    environment:
      GREETING: \${GREETING}
      LEAK: "x\${SESSION_SECRET}x"
    volumes:
      - data:/data
volumes:
  data: {}
`;
const composeV2 = composeV1.replace('services:\n', `services:\n  sidecar:\n    image: ${IMAGE}\n    command: ["sleep", "3600"]\n`);

describe.runIf(hasDocker)('compose stacks', () => {
  let ctx: TestCtx;
  let admin: string;
  let operator: string;
  let viewer: string;
  let serverId: string;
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
    base = await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  });

  afterAll(async () => {
    const leftovers = await docker?.listContainers({ all: true, filters: { label: [`com.docker.compose.project=${NAME}`] } });
    for (const c of leftovers ?? []) await docker.getContainer(c.Id).remove({ force: true });
    await docker
      ?.getVolume(`${NAME}_data`)
      .remove()
      .catch(() => {});
    await ctx?.close();
  });

  const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) =>
    ctx.app.inject({ method, url: `/api/servers/${serverId}${url}`, headers: { cookie }, payload });

  async function runAndWait(method: 'POST' | 'DELETE', url: string, cookie: string) {
    const res = await req(method, url, cookie);
    expect(res.statusCode).toBe(202);
    const opId = res.json().operationId as string;
    await ctx.app.compose.waitFor(opId);
    const op = await req('GET', `/stacks/${NAME}/operations/${opId}`, cookie);
    return op.json().operation as { status: string; output: string; exitCode: number };
  }

  it('validates names and YAML', async () => {
    expect((await req('POST', '/stacks', operator, { name: 'Bad Name', compose: composeV1 })).statusCode).toBe(400);
    const bad = await req('POST', '/stacks', operator, { name: NAME, compose: 'services: [' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().message).toMatch(/Invalid YAML/);
    expect((await req('POST', '/stacks', operator, { name: NAME, compose: 'foo: 1' })).json().message).toMatch(/services/);
  });

  it('forbids viewers from creating stacks', async () => {
    expect((await req('POST', '/stacks', viewer, { name: NAME, compose: composeV1 })).statusCode).toBe(403);
  });

  it('creates a stack with an encrypted .env', async () => {
    const res = await req('POST', '/stacks', operator, { name: NAME, compose: composeV1, env: 'GREETING=bonjour' });
    expect(res.statusCode).toBe(201);
    const { rows } = await ctx.db.query('SELECT env FROM stacks WHERE name = $1', [NAME]);
    expect(rows[0].env.startsWith('v1:')).toBe(true);
    expect((await req('POST', '/stacks', operator, { name: NAME, compose: composeV1 })).statusCode).toBe(409);
  });

  it('runs docker compose config without leaking the manager environment', async () => {
    process.env.SESSION_SECRET = 'test-secret-must-not-leak';
    const res = await req('POST', `/stacks/${NAME}/validate`, operator, { compose: composeV1, env: 'GREETING=salut' });
    delete process.env.SESSION_SECRET;
    expect(res.json().ok).toBe(true);
    expect(res.json().output).toContain('GREETING: salut');
    expect(res.json().output).toContain('LEAK: xx');
    expect(res.json().output).not.toContain('test-secret');
    const broken = await req('POST', `/stacks/${NAME}/validate`, operator, { compose: 'services:\n  a:\n    image: 3\n    ports: nope\n' });
    expect(broken.json().ok).toBe(false);
  });

  it('deploys the stack and reports its containers', async () => {
    const op = await runAndWait('POST', `/stacks/${NAME}/deploy`, operator);
    expect(op.status).toBe('success');
    expect(op.output).toContain(`docker compose -p ${NAME} up -d`);
    expect(op.output).not.toMatch(/dm-stack-/); // temp path scrubbed

    const detail = await req('GET', `/stacks/${NAME}`, viewer);
    const s = detail.json().stack;
    expect(s.managed).toBe(true);
    expect(s.env).toBeNull(); // viewer
    expect(s.containers).toHaveLength(1);
    expect(s.containers[0]).toMatchObject({ state: 'running', composeService: 'app' });
    expect((await req('GET', `/stacks/${NAME}`, operator)).json().stack.env).toBe('GREETING=bonjour');

    const logs = await docker.getContainer(s.containers[0].id).logs({ stdout: true, stderr: true });
    expect(logs.toString()).toContain('bonjour');
  }, 120_000);

  it('lists managed stacks with container counts', async () => {
    const res = await req('GET', '/stacks', viewer);
    expect(res.json().stacks.find((s: { name: string }) => s.name === NAME)).toMatchObject({
      managed: true,
      running: 1,
      total: 1,
      lastStatus: 'success',
    });
  });

  it('streams operation output over WebSocket', async () => {
    const res = await req('POST', `/stacks/${NAME}/restart`, operator);
    const opId = res.json().operationId;
    const ws = new WebSocket(`${base.replace('http', 'ws')}/api/servers/${serverId}/stacks/${NAME}/operations/${opId}/stream`, {
      headers: { cookie: viewer },
    });
    const { text, end } = await new Promise<{ text: string; end: { status: string } }>((resolve, reject) => {
      let text = '';
      ws.on('message', (m) => {
        const msg = JSON.parse(String(m));
        if (msg.data) text += msg.data;
        if (msg.event === 'end') resolve({ text, end: msg });
      });
      setTimeout(() => reject(new Error('timeout')), 60_000);
    });
    expect(end.status).toBe('success');
    expect(text).toContain('restart');
  }, 90_000);

  it('refuses concurrent operations on the same stack', async () => {
    const a = await req('POST', `/stacks/${NAME}/restart`, operator);
    const b = await req('POST', `/stacks/${NAME}/restart`, operator);
    expect(a.statusCode).toBe(202);
    expect(b.statusCode).toBe(409);
    await ctx.app.compose.waitFor(a.json().operationId);
  }, 90_000);

  it('updates and redeploys, then rolls back to an earlier version', async () => {
    expect((await req('PUT', `/stacks/${NAME}`, operator, { compose: composeV2, env: 'GREETING=bonjour' })).statusCode).toBe(200);
    const op = await runAndWait('POST', `/stacks/${NAME}/deploy`, operator);
    expect(op.status).toBe('success');
    let detail = (await req('GET', `/stacks/${NAME}`, operator)).json().stack;
    expect(detail.containers.map((c: { composeService: string }) => c.composeService).sort()).toEqual(['app', 'sidecar']);

    const first = detail.operations
      .filter((o: { action: string; status: string }) => o.action === 'deploy' && o.status === 'success')
      .at(-1);
    const rb = await req('POST', `/stacks/${NAME}/operations/${first.id}/redeploy`, operator);
    expect(rb.statusCode).toBe(202);
    await ctx.app.compose.waitFor(rb.json().operationId);
    detail = (await req('GET', `/stacks/${NAME}`, operator)).json().stack;
    expect(detail.containers.map((c: { composeService: string }) => c.composeService)).toEqual(['app']); // --remove-orphans
    expect(detail.compose).toBe(composeV1);
  }, 180_000);

  it('records a failed deployment with its output', async () => {
    await req('PUT', `/stacks/${NAME}`, operator, { compose: composeV1.replace(IMAGE, 'docker-manager-missing/image:0'), env: '' });
    const op = await runAndWait('POST', `/stacks/${NAME}/deploy`, operator);
    expect(op.status).toBe('failed');
    expect(op.exitCode).not.toBe(0);
    expect(op.output.length).toBeGreaterThan(0);
    await req('PUT', `/stacks/${NAME}`, operator, { compose: composeV1, env: 'GREETING=bonjour' });
  }, 120_000);

  it('discovers compose projects deployed outside Docker Manager', async () => {
    const c = await docker.createContainer({
      Image: IMAGE,
      name: `${NAME}-ext`,
      Cmd: ['true'],
      Labels: { 'com.docker.compose.project': `${NAME}ext`, 'com.docker.compose.service': 'web' },
    });
    try {
      const list = await req('GET', '/stacks', viewer);
      expect(list.json().stacks.find((s: { name: string }) => s.name === `${NAME}ext`)).toMatchObject({
        managed: false,
        total: 1,
        services: ['web'],
      });
      const detail = await req('GET', `/stacks/${NAME}ext`, viewer);
      expect(detail.json().stack).toMatchObject({ managed: false, compose: null });
    } finally {
      await c.remove({ force: true });
    }
  });

  it('only lets admins delete a stack, which runs compose down', async () => {
    expect((await req('DELETE', `/stacks/${NAME}?volumes=true`, operator)).statusCode).toBe(403);
    const res = await req('DELETE', `/stacks/${NAME}?volumes=true`, admin);
    expect(res.statusCode).toBe(202);
    await ctx.app.compose.waitFor(res.json().operationId);
    const left = await docker.listContainers({ all: true, filters: { label: [`com.docker.compose.project=${NAME}`] } });
    expect(left).toHaveLength(0);
    expect((await req('GET', `/stacks/${NAME}`, admin)).statusCode).toBe(404);
    await expect(docker.getVolume(`${NAME}_data`).inspect()).rejects.toThrow();
  }, 120_000);
});
