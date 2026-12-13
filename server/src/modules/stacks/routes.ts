import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { parse } from '../../lib/validate.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { can, type Permission } from '../../lib/rbac.js';
import { dockerCall } from '../servers/docker.js';
import { writeAudit } from '../audit/audit.js';
import { summarizeContainer } from '../containers/routes.js';
import { STACK_ACTIONS, type StackAction } from './runner.js';

const serverParam = z.object({ id: z.string().uuid() });
const stackName = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/, 'Use lowercase letters, digits, "-" and "_" (compose project name)');
const stackParam = serverParam.extend({ name: stackName });
const opParam = stackParam.extend({ opId: z.string().uuid() });
const definition = z.object({
  compose: z
    .string()
    .min(1)
    .max(256 * 1024),
  env: z
    .string()
    .max(64 * 1024)
    .default(''),
});

/** Cheap structural check before handing the file to `docker compose config`. */
function checkComposeYaml(text: string) {
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch (err) {
    throw badRequest(`Invalid YAML: ${(err as Error).message.split('\n')[0]}`);
  }
  if (!doc || typeof doc !== 'object' || !('services' in doc) || typeof (doc as { services: unknown }).services !== 'object') {
    throw badRequest('A compose file needs a top-level "services" map');
  }
}

const stackRoutes: FastifyPluginAsync = async (app) => {
  async function ctx(req: FastifyRequest, permission: Permission) {
    await app.requirePermission(permission)(req, undefined as never);
    const { id } = parse(serverParam.passthrough(), req.params);
    await app.assertServerAccess(req, id);
    return id;
  }

  async function getStack(serverId: string, name: string) {
    const { rows } = await app.db.query('SELECT * FROM stacks WHERE server_id = $1 AND name = $2', [serverId, name]);
    if (!rows[0]) throw notFound('Stack not found');
    return rows[0];
  }

  /** Managed stacks plus compose projects found on the engine that Docker Manager didn't deploy. */
  app.get('/servers/:id/stacks', { preHandler: app.authenticate }, async (req) => {
    const serverId = await ctx(req, 'stack:read');
    const docker = await app.dockers.get(serverId);
    const [{ rows }, containers] = await Promise.all([
      app.db.query(
        `SELECT s.name, s.last_status AS "lastStatus", s.last_action AS "lastAction", s.updated_at AS "updatedAt",
                (SELECT max(started_at) FROM stack_operations o WHERE o.stack_id = s.id) AS "lastOperationAt"
           FROM stacks s WHERE s.server_id = $1 ORDER BY s.name`,
        [serverId],
      ),
      dockerCall(() => docker.listContainers({ all: true, filters: { label: ['com.docker.compose.project'] } })),
    ]);
    const counts = new Map<string, { running: number; total: number; services: Set<string> }>();
    for (const c of containers) {
      const p = c.Labels['com.docker.compose.project'];
      const e = counts.get(p) ?? { running: 0, total: 0, services: new Set<string>() };
      e.total++;
      if (c.State === 'running') e.running++;
      if (c.Labels['com.docker.compose.service']) e.services.add(c.Labels['com.docker.compose.service']);
      counts.set(p, e);
    }
    const managed = rows.map((r) => {
      const c = counts.get(r.name);
      counts.delete(r.name);
      return { ...r, managed: true, running: c?.running ?? 0, total: c?.total ?? 0, services: [...(c?.services ?? [])] };
    });
    const external = [...counts.entries()].map(([name, c]) => ({
      name,
      managed: false,
      lastStatus: null,
      running: c.running,
      total: c.total,
      services: [...c.services],
    }));
    return { stacks: [...managed, ...external].sort((a, b) => a.name.localeCompare(b.name)) };
  });

  app.post('/servers/:id/stacks', { preHandler: app.authenticate }, async (req, reply) => {
    const serverId = await ctx(req, 'stack:deploy');
    const body = parse(definition.extend({ name: stackName }), req.body);
    checkComposeYaml(body.compose);
    try {
      await app.db.query('INSERT INTO stacks (server_id, name, compose_yaml, env, created_by) VALUES ($1, $2, $3, $4, $5)', [
        serverId,
        body.name,
        body.compose,
        body.env ? app.secrets.encrypt(body.env) : null,
        req.currentUser!.id,
      ]);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw conflict('A stack with this name already exists on this server');
      throw err;
    }
    await writeAudit(app.db, req, { action: 'stack.create', serverId, target: body.name });
    reply.code(201);
    return { ok: true };
  });

  app.get('/servers/:id/stacks/:name', { preHandler: app.authenticate }, async (req) => {
    const serverId = await ctx(req, 'stack:read');
    const { name } = parse(stackParam, req.params);
    const docker = await app.dockers.get(serverId);
    const containers = await dockerCall(() =>
      docker.listContainers({ all: true, filters: { label: [`com.docker.compose.project=${name}`] } }),
    );
    const { rows } = await app.db.query('SELECT * FROM stacks WHERE server_id = $1 AND name = $2', [serverId, name]);
    const s = rows[0];
    if (!s && containers.length === 0) throw notFound('Stack not found');
    // Env may contain secrets: only shown to those who can redeploy.
    const canEdit = can(req.currentUser!.role, 'stack:deploy');
    const ops = s
      ? (
          await app.db.query(
            `SELECT id, action, status, exit_code AS "exitCode", user_email AS "userEmail",
                    started_at AS "startedAt", finished_at AS "finishedAt"
               FROM stack_operations WHERE stack_id = $1 ORDER BY started_at DESC LIMIT 30`,
            [s.id],
          )
        ).rows
      : [];
    return {
      stack: {
        name,
        managed: Boolean(s),
        compose: s?.compose_yaml ?? null,
        env: s && canEdit ? (s.env ? app.secrets.decrypt(s.env) : '') : null,
        lastStatus: s?.last_status ?? null,
        lastAction: s?.last_action ?? null,
        busy: s ? app.compose.isBusy(s.id) : false,
        updatedAt: s?.updated_at ?? null,
        containers: containers.map(summarizeContainer).sort((a, b) => (a.composeService ?? '').localeCompare(b.composeService ?? '')),
        operations: ops,
      },
    };
  });

  app.put('/servers/:id/stacks/:name', { preHandler: app.authenticate }, async (req) => {
    const serverId = await ctx(req, 'stack:deploy');
    const { name } = parse(stackParam, req.params);
    const body = parse(definition, req.body);
    checkComposeYaml(body.compose);
    const s = await getStack(serverId, name);
    await app.db.query('UPDATE stacks SET compose_yaml = $2, env = $3, updated_at = now() WHERE id = $1', [
      s.id,
      body.compose,
      body.env ? app.secrets.encrypt(body.env) : null,
    ]);
    await writeAudit(app.db, req, { action: 'stack.update', serverId, target: name });
    return { ok: true };
  });

  app.post('/servers/:id/stacks/:name/validate', { preHandler: app.authenticate }, async (req) => {
    const serverId = await ctx(req, 'stack:deploy');
    const { name } = parse(stackParam, req.params);
    const body = parse(definition, req.body);
    checkComposeYaml(body.compose);
    return app.compose.validate(serverId, name, body.compose, body.env);
  });

  for (const action of STACK_ACTIONS) {
    app.post(`/servers/:id/stacks/:name/${action}`, { preHandler: app.authenticate }, async (req, reply) => {
      const serverId = await ctx(req, 'stack:deploy');
      const { name } = parse(stackParam, req.params);
      const s = await getStack(serverId, name);
      const opId = await app.compose.start({
        stackId: s.id,
        serverId,
        project: name,
        action: action as StackAction,
        compose: s.compose_yaml,
        envText: s.env ? app.secrets.decrypt(s.env) : '',
        userEmail: req.currentUser!.email,
      });
      await writeAudit(app.db, req, { action: `stack.${action}`, serverId, target: name, details: { operationId: opId } });
      reply.code(202);
      return { operationId: opId };
    });
  }

  /** Roll back: redeploy the compose file of an earlier successful operation. */
  app.post('/servers/:id/stacks/:name/operations/:opId/redeploy', { preHandler: app.authenticate }, async (req, reply) => {
    const serverId = await ctx(req, 'stack:deploy');
    const { name, opId } = parse(opParam, req.params);
    const s = await getStack(serverId, name);
    const { rows } = await app.db.query('SELECT compose_yaml FROM stack_operations WHERE id = $1 AND stack_id = $2', [opId, s.id]);
    if (!rows[0]) throw notFound('Operation not found');
    await app.db.query('UPDATE stacks SET compose_yaml = $2, updated_at = now() WHERE id = $1', [s.id, rows[0].compose_yaml]);
    const newOp = await app.compose.start({
      stackId: s.id,
      serverId,
      project: name,
      action: 'deploy',
      compose: rows[0].compose_yaml,
      envText: s.env ? app.secrets.decrypt(s.env) : '',
      userEmail: req.currentUser!.email,
    });
    await writeAudit(app.db, req, { action: 'stack.rollback', serverId, target: name, details: { from: opId, operationId: newOp } });
    reply.code(202);
    return { operationId: newOp };
  });

  app.get('/servers/:id/stacks/:name/operations/:opId', { preHandler: app.authenticate }, async (req) => {
    const serverId = await ctx(req, 'stack:read');
    const { name, opId } = parse(opParam, req.params);
    const s = await getStack(serverId, name);
    const { rows } = await app.db.query(
      `SELECT id, action, status, output, exit_code AS "exitCode", compose_yaml AS compose, user_email AS "userEmail",
              started_at AS "startedAt", finished_at AS "finishedAt"
         FROM stack_operations WHERE id = $1 AND stack_id = $2`,
      [opId, s.id],
    );
    if (!rows[0]) throw notFound('Operation not found');
    return { operation: rows[0] };
  });

  /** Live output of an operation: {data} chunks then {event:'end', status}. */
  app.get(
    '/servers/:id/stacks/:name/operations/:opId/stream',
    { websocket: true, preHandler: app.authenticate },
    async (socket: WebSocket, req) => {
      const send = (m: object) => socket.readyState === socket.OPEN && socket.send(JSON.stringify(m));
      try {
        const serverId = await ctx(req, 'stack:read');
        const { name, opId } = parse(opParam, req.params);
        const s = await getStack(serverId, name);
        const live = app.compose.live.get(opId);
        if (!live) {
          const { rows } = await app.db.query('SELECT status, output FROM stack_operations WHERE id = $1 AND stack_id = $2', [opId, s.id]);
          if (!rows[0]) throw notFound('Operation not found');
          send({ data: rows[0].output });
          send({ event: 'end', status: rows[0].status });
          return socket.close(1000);
        }
        send({ data: live.output });
        const onData = (d: string) => send({ data: d });
        const onEnd = (e: { status: string }) => {
          send({ event: 'end', status: e.status });
          socket.close(1000);
        };
        live.emitter.on('data', onData);
        live.emitter.once('end', onEnd);
        socket.on('close', () => {
          live.emitter.off('data', onData);
          live.emitter.off('end', onEnd);
        });
      } catch (err) {
        const e = err as { statusCode?: number; message?: string };
        send({ event: 'error', status: e.statusCode ?? 500, message: e.message });
        socket.close(1011);
      }
    },
  );

  /** Removes the stack: `compose down` (optionally with volumes), then forgets the definition. */
  app.delete('/servers/:id/stacks/:name', { preHandler: app.authenticate }, async (req, reply) => {
    const serverId = await ctx(req, 'stack:delete');
    const { name } = parse(stackParam, req.params);
    const { volumes } = parse(z.object({ volumes: z.enum(['true', 'false']).default('false') }), req.query);
    const s = await getStack(serverId, name);
    const opId = await app.compose.start({
      stackId: s.id,
      serverId,
      project: name,
      action: 'down',
      compose: s.compose_yaml,
      envText: s.env ? app.secrets.decrypt(s.env) : '',
      userEmail: req.currentUser!.email,
      removeVolumes: volumes === 'true',
      onFinish: async (r) => {
        if (r.exitCode === 0) await app.db.query('DELETE FROM stacks WHERE id = $1', [s.id]);
      },
    });
    await writeAudit(app.db, req, { action: 'stack.delete', serverId, target: name, details: { volumes, operationId: opId } });
    reply.code(202);
    return { operationId: opId };
  });
};

export default stackRoutes;
