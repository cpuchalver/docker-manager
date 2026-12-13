import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { parse } from '../../lib/validate.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { writeAudit } from '../audit/audit.js';
import { buildClient, buildLocalClient, dockerCall, inspectTls, probe } from './docker.js';

const idParam = z.object({ id: z.string().uuid() });
const tlsSchema = z.object({
  ca: z.string().min(1).max(20000),
  cert: z.string().min(1).max(20000),
  key: z.string().min(1).max(20000),
});
const hostSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .regex(/^[a-zA-Z0-9.\-:[\]]+$/, 'Invalid host name');
const common = {
  name: z.string().trim().min(1).max(100),
  description: z.string().max(500).default(''),
  /** Check the engine is reachable with these credentials before saving. */
  verify: z.boolean().default(true),
};
const createBody = z.discriminatedUnion('kind', [
  z.object({
    ...common,
    kind: z.literal('tls'),
    host: hostSchema,
    port: z.number().int().min(1).max(65535).default(2376),
    tls: tlsSchema,
  }),
  z.object({ ...common, kind: z.literal('local') }),
]);
const updateBody = z.object({
  name: common.name.optional(),
  description: z.string().max(500).optional(),
  host: hostSchema.optional(),
  port: z.number().int().min(1).max(65535).optional(),
  tls: tlsSchema.optional(),
  verify: z.boolean().default(true),
});

const SERVER_COLUMNS = `s.id, s.name, s.description, s.kind, s.host, s.port,
  s.last_status AS "status", s.last_error AS "lastError", s.last_seen_at AS "lastSeenAt",
  s.engine_version AS "engineVersion", s.created_at AS "createdAt", s.updated_at AS "updatedAt"`;

const serverRoutes: FastifyPluginAsync = async (app) => {
  const read = { preHandler: app.requirePermission('server:read') };
  const manage = { preHandler: app.requirePermission('server:manage') };

  async function getServer(id: string) {
    const { rows } = await app.db.query(`SELECT ${SERVER_COLUMNS} FROM servers s WHERE s.id = $1`, [id]);
    if (!rows[0]) throw notFound('Server not found');
    return rows[0];
  }

  app.get('/servers', read, async (req) => {
    const u = req.currentUser!;
    const { rows } =
      u.role === 'admin'
        ? await app.db.query(`SELECT ${SERVER_COLUMNS} FROM servers s ORDER BY s.name`)
        : await app.db.query(
            `SELECT ${SERVER_COLUMNS} FROM servers s JOIN user_servers us ON us.server_id = s.id
              WHERE us.user_id = $1 ORDER BY s.name`,
            [u.id],
          );
    return { servers: rows };
  });

  app.get('/servers/:id', read, async (req) => {
    const { id } = parse(idParam, req.params);
    await app.assertServerAccess(req, id);
    return { server: await getServer(id) };
  });

  /** Tells the UI whether the "local socket" engine type can be offered. */
  app.get('/servers/capabilities', manage, async () => ({ localSocket: Boolean(app.config.LOCAL_DOCKER_SOCKET) }));

  app.post('/servers', manage, async (req, reply) => {
    const body = parse(createBody, req.body);
    let tlsInfo;
    let engineVersion: string | null = null;
    if (body.kind === 'tls') {
      tlsInfo = inspectTls(body.tls);
      if (body.verify) engineVersion = (await dockerCall(() => probe(buildClient(body.host, body.port, body.tls)))).engineVersion;
    } else {
      const socket = app.config.LOCAL_DOCKER_SOCKET;
      if (!socket) throw badRequest('Local engine is disabled: set LOCAL_DOCKER_SOCKET and mount the Docker socket');
      if (body.verify) engineVersion = (await dockerCall(() => probe(buildLocalClient(socket)))).engineVersion;
    }
    let id: string;
    try {
      const { rows } = await app.db.query(
        `INSERT INTO servers (name, description, kind, host, port, tls_ca, tls_cert, tls_key,
                              last_status, last_seen_at, engine_version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [
          body.name,
          body.description,
          body.kind,
          body.kind === 'tls' ? body.host : null,
          body.kind === 'tls' ? body.port : null,
          body.kind === 'tls' ? app.secrets.encrypt(body.tls.ca) : null,
          body.kind === 'tls' ? app.secrets.encrypt(body.tls.cert) : null,
          body.kind === 'tls' ? app.secrets.encrypt(body.tls.key) : null,
          engineVersion ? 'online' : 'unknown',
          engineVersion ? new Date() : null,
          engineVersion,
        ],
      );
      id = rows[0].id;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw conflict(body.kind === 'local' ? 'The local engine is already registered' : 'A server with this name already exists');
      }
      throw err;
    }
    await writeAudit(app.db, req, { action: 'server.create', serverId: id, target: body.name, details: { kind: body.kind } });
    reply.code(201);
    return { server: await getServer(id), tls: tlsInfo };
  });

  app.patch('/servers/:id', manage, async (req) => {
    const { id } = parse(idParam, req.params);
    const body = parse(updateBody, req.body);
    const current = await getServer(id);
    if (current.kind === 'local' && (body.tls || body.host || body.port)) {
      throw badRequest('Only name and description can be changed on the local engine');
    }
    let tlsInfo;
    if (body.tls) tlsInfo = inspectTls(body.tls);

    const host = body.host ?? current.host;
    const port = body.port ?? current.port;
    const connectionChanged = body.tls || body.host || body.port;
    if (connectionChanged && body.verify) {
      // Without new TLS material, verify against the stored credentials.
      const tls =
        body.tls ??
        (await (async () => {
          const { rows } = await app.db.query('SELECT tls_ca, tls_cert, tls_key FROM servers WHERE id = $1', [id]);
          return {
            ca: app.secrets.decrypt(rows[0].tls_ca),
            cert: app.secrets.decrypt(rows[0].tls_cert),
            key: app.secrets.decrypt(rows[0].tls_key),
          };
        })());
      await dockerCall(() => probe(buildClient(host, port, tls)));
    }

    const sets: string[] = [];
    const values: unknown[] = [];
    const add = (col: string, v: unknown) => {
      values.push(v);
      sets.push(`${col} = $${values.length}`);
    };
    if (body.name !== undefined) add('name', body.name);
    if (body.description !== undefined) add('description', body.description);
    if (body.host !== undefined) add('host', body.host);
    if (body.port !== undefined) add('port', body.port);
    if (body.tls) {
      add('tls_ca', app.secrets.encrypt(body.tls.ca));
      add('tls_cert', app.secrets.encrypt(body.tls.cert));
      add('tls_key', app.secrets.encrypt(body.tls.key));
    }
    if (!sets.length) throw badRequest('Nothing to update');
    values.push(id);
    try {
      await app.db.query(`UPDATE servers SET ${sets.join(', ')}, updated_at = now() WHERE id = $${values.length}`, values);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw conflict('A server with this name already exists');
      throw err;
    }
    app.dockers.forget(id);
    const { tls: _tls, ...logged } = body;
    await writeAudit(app.db, req, {
      action: 'server.update',
      serverId: id,
      target: current.name,
      details: { ...logged, tlsRotated: Boolean(body.tls) },
    });
    return { server: await getServer(id), tls: tlsInfo };
  });

  app.delete('/servers/:id', manage, async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const current = await getServer(id);
    await writeAudit(app.db, req, { action: 'server.delete', target: current.name });
    await app.db.query('DELETE FROM servers WHERE id = $1', [id]);
    app.dockers.forget(id);
    reply.code(204);
  });

  /** Live connectivity check; also refreshes the stored status. */
  app.post('/servers/:id/test', read, async (req) => {
    const { id } = parse(idParam, req.params);
    await app.assertServerAccess(req, id);
    return app.health.check(id);
  });

  /** Engine summary (version, OS, resources, object counts). */
  app.get('/servers/:id/info', read, async (req) => {
    const { id } = parse(idParam, req.params);
    await app.assertServerAccess(req, id);
    const docker = await app.dockers.get(id);
    const info = await dockerCall(() => docker.info());
    return {
      info: {
        name: info.Name,
        serverVersion: info.ServerVersion,
        operatingSystem: info.OperatingSystem,
        kernelVersion: info.KernelVersion,
        architecture: info.Architecture,
        cpus: info.NCPU,
        memTotal: info.MemTotal,
        containers: info.Containers,
        containersRunning: info.ContainersRunning,
        containersPaused: info.ContainersPaused,
        containersStopped: info.ContainersStopped,
        images: info.Images,
        storageDriver: info.Driver,
        swarm: info.Swarm?.LocalNodeState ?? 'inactive',
      },
    };
  });
};

export default serverRoutes;
