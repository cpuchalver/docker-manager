import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import { parse } from '../../lib/validate.js';
import { dockerCall } from '../servers/docker.js';
import { writeAudit } from '../audit/audit.js';
import { computeStats, rate, type RawStats, type StatPoint } from '../metrics/stats.js';
import { demuxBuffer, readLines, type LogLine } from './logs.js';

const serverParam = z.object({ id: z.string().uuid() });
const containerParam = serverParam.extend({ cid: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/, 'Invalid container id') });
const listQuery = z.object({ all: z.enum(['true', 'false']).default('true') });
const logsQuery = z.object({
  tail: z.coerce.number().int().min(1).max(10000).default(500),
  since: z.coerce.number().int().min(0).optional(), // epoch seconds
  stdout: z.enum(['true', 'false']).default('true'),
  stderr: z.enum(['true', 'false']).default('true'),
});
const removeQuery = z.object({ force: z.enum(['true', 'false']).default('false'), volumes: z.enum(['true', 'false']).default('false') });
const ACTIONS = ['start', 'stop', 'restart', 'pause', 'unpause', 'kill'] as const;

export function summarizeContainer(c: import('dockerode').ContainerInfo) {
  return {
    id: c.Id,
    name: (c.Names[0] ?? c.Id).replace(/^\//, ''),
    image: c.Image,
    imageId: c.ImageID,
    command: c.Command,
    created: c.Created * 1000,
    state: c.State,
    status: c.Status,
    ports: (c.Ports ?? []).map((p) => ({ ip: p.IP, private: p.PrivatePort, public: p.PublicPort, type: p.Type })),
    composeProject: c.Labels?.['com.docker.compose.project'] ?? null,
    composeService: c.Labels?.['com.docker.compose.service'] ?? null,
    networks: Object.keys(c.NetworkSettings?.Networks ?? {}),
    mounts: (c.Mounts ?? []).map((m) => ({ type: m.Type, name: m.Name ?? null, source: m.Source, destination: m.Destination })),
  };
}

const containerRoutes: FastifyPluginAsync = async (app) => {
  /** Resolves params, checks the permission and server assignment, returns a docker client. */
  async function ctx(req: FastifyRequest, permission: Parameters<typeof app.requirePermission>[0]) {
    await app.requirePermission(permission)(req, undefined as never);
    const p = parse(containerParam.partial({ cid: true }), req.params);
    await app.assertServerAccess(req, p.id);
    return { serverId: p.id, cid: p.cid, docker: await app.dockers.get(p.id) };
  }

  app.get('/servers/:id/containers', { preHandler: app.authenticate }, async (req) => {
    const { docker } = await ctx(req, 'container:read');
    const q = parse(listQuery, req.query);
    const list = await dockerCall(() => docker.listContainers({ all: q.all === 'true' }));
    return { containers: list.map(summarizeContainer) };
  });

  app.get('/servers/:id/containers/:cid', { preHandler: app.authenticate }, async (req) => {
    const { docker, cid } = await ctx(req, 'container:read');
    const i = await dockerCall(() => docker.getContainer(cid!).inspect());
    const isAdmin = req.currentUser!.role === 'admin';
    return {
      container: {
        id: i.Id,
        name: i.Name.replace(/^\//, ''),
        image: i.Config.Image,
        imageId: i.Image,
        created: i.Created,
        state: i.State,
        restartCount: i.RestartCount,
        tty: i.Config.Tty,
        cmd: i.Config.Cmd,
        entrypoint: i.Config.Entrypoint,
        workingDir: i.Config.WorkingDir,
        // Environment often holds secrets: admins only.
        env: isAdmin ? i.Config.Env : null,
        labels: i.Config.Labels,
        restartPolicy: i.HostConfig.RestartPolicy,
        memoryLimit: i.HostConfig.Memory,
        nanoCpus: i.HostConfig.NanoCpus,
        ports: i.NetworkSettings.Ports,
        networks: Object.fromEntries(
          Object.entries(i.NetworkSettings.Networks ?? {}).map(([k, v]) => [
            k,
            { ip: v.IPAddress, gateway: v.Gateway, aliases: v.Aliases },
          ]),
        ),
        mounts: i.Mounts,
        healthcheck: i.State.Health ?? null,
      },
    };
  });

  for (const action of ACTIONS) {
    app.post(`/servers/:id/containers/:cid/${action}`, { preHandler: app.authenticate }, async (req) => {
      const { docker, cid, serverId } = await ctx(req, 'container:operate');
      const c = docker.getContainer(cid!);
      await dockerCall(() => (c[action] as () => Promise<unknown>).call(c));
      await writeAudit(app.db, req, { action: `container.${action}`, serverId, target: cid });
      return { ok: true };
    });
  }

  app.delete('/servers/:id/containers/:cid', { preHandler: app.authenticate }, async (req, reply) => {
    const { docker, cid, serverId } = await ctx(req, 'container:delete');
    const q = parse(removeQuery, req.query);
    await dockerCall(() => docker.getContainer(cid!).remove({ force: q.force === 'true', v: q.volumes === 'true' }));
    await writeAudit(app.db, req, { action: 'container.remove', serverId, target: cid, details: q });
    reply.code(204);
  });

  /** Log snapshot (no follow). */
  app.get('/servers/:id/containers/:cid/logs', { preHandler: app.authenticate }, async (req) => {
    const { docker, cid } = await ctx(req, 'container:logs');
    const q = parse(logsQuery, req.query);
    const c = docker.getContainer(cid!);
    const info = await dockerCall(() => c.inspect());
    const buf = (await dockerCall(() =>
      c.logs({ follow: false, stdout: q.stdout === 'true', stderr: q.stderr === 'true', timestamps: true, tail: q.tail, since: q.since }),
    )) as unknown as Buffer;
    return { lines: demuxBuffer(buf, info.Config.Tty) };
  });

  /** Live logs over WebSocket: sends {lines: LogLine[]} batches every 150 ms. */
  app.get('/servers/:id/containers/:cid/logs/stream', { websocket: true, preHandler: app.authenticate }, async (socket: WebSocket, req) => {
    let cleanup: (() => void) | undefined;
    socket.on('close', () => cleanup?.());
    try {
      const { docker, cid } = await ctx(req, 'container:logs');
      const q = parse(logsQuery, req.query);
      const c = docker.getContainer(cid!);
      const info = await dockerCall(() => c.inspect());
      const stream = (await dockerCall(() =>
        c.logs({ follow: true, stdout: q.stdout === 'true', stderr: q.stderr === 'true', timestamps: true, tail: q.tail, since: q.since }),
      )) as unknown as import('node:stream').Readable;
      let batch: LogLine[] = [];
      const flush = setInterval(() => {
        if (batch.length && socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify({ lines: batch }));
          batch = [];
        }
      }, 150);
      const stop = readLines(docker, stream, info.Config.Tty, (l) => {
        batch.push(l);
        if (batch.length > 2000) batch = batch.slice(-2000); // slow client: drop oldest
      });
      stream.on('end', () => {
        setTimeout(() => {
          if (socket.readyState === socket.OPEN) {
            if (batch.length) socket.send(JSON.stringify({ lines: batch }));
            socket.send(JSON.stringify({ event: 'end' }));
            socket.close(1000);
          }
        }, 200);
      });
      cleanup = () => {
        clearInterval(flush);
        stop();
      };
      if (socket.readyState !== socket.OPEN) cleanup();
    } catch (err) {
      sendError(socket, err);
    }
  });

  /** Live stats over WebSocket, one message per Docker sample (~1 s). */
  app.get(
    '/servers/:id/containers/:cid/stats/stream',
    { websocket: true, preHandler: app.authenticate },
    async (socket: WebSocket, req) => {
      let stream: import('node:stream').Readable | undefined;
      socket.on('close', () => stream?.destroy());
      try {
        const { docker, cid } = await ctx(req, 'container:read');
        stream = (await dockerCall(() => docker.getContainer(cid!).stats({ stream: true }))) as unknown as import('node:stream').Readable;
        if (socket.readyState !== socket.OPEN) return stream.destroy();
        let buf = '';
        let prev: StatPoint | undefined;
        stream.setEncoding('utf8');
        stream.on('data', (chunk: string) => {
          buf += chunk;
          let idx;
          while ((idx = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, idx).trim();
            buf = buf.slice(idx + 1);
            if (!line) continue;
            const p = computeStats(JSON.parse(line) as RawStats);
            const dt = prev ? p.t - prev.t : 0;
            const msg = {
              ...p,
              netRxRate: prev ? rate(prev.netRx, p.netRx, dt) : 0,
              netTxRate: prev ? rate(prev.netTx, p.netTx, dt) : 0,
              blkReadRate: prev ? rate(prev.blkRead, p.blkRead, dt) : 0,
              blkWriteRate: prev ? rate(prev.blkWrite, p.blkWrite, dt) : 0,
            };
            prev = p;
            if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
          }
        });
        stream.on('end', () => socket.readyState === socket.OPEN && socket.close(1000));
      } catch (err) {
        sendError(socket, err);
      }
    },
  );

  /** Short metrics history collected in the background (server aggregate + per container latest). */
  app.get('/servers/:id/metrics', { preHandler: app.authenticate }, async (req) => {
    const { serverId } = await ctx(req, 'container:read');
    return app.metrics.serverMetrics(serverId);
  });

  app.get('/servers/:id/containers/:cid/metrics', { preHandler: app.authenticate }, async (req) => {
    const { serverId, docker, cid } = await ctx(req, 'container:read');
    // Accept names as well as ids: history is keyed by full id.
    const fullId = cid!.length === 64 ? cid! : (await dockerCall(() => docker.getContainer(cid!).inspect())).Id;
    return app.metrics.containerMetrics(serverId, fullId);
  });

  function sendError(socket: WebSocket, err: unknown) {
    const e = err as { statusCode?: number; message?: string };
    if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify({ event: 'error', status: e.statusCode ?? 500, message: e.message ?? 'error' }));
      socket.close(1011);
    }
  }
};

export default containerRoutes;
