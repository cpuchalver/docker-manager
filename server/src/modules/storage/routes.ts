import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import { parse } from '../../lib/validate.js';
import type { Permission } from '../../lib/rbac.js';
import { dockerCall } from '../servers/docker.js';
import { writeAudit } from '../audit/audit.js';

const serverParam = z.object({ id: z.string().uuid() });
// Image id (sha256:… or short hex) or reference like registry:5000/org/name:tag@sha256:…
const imageRef = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._\-/:@]*$/, 'Invalid image reference');
const volumeName = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/, 'Invalid volume name');

const storageRoutes: FastifyPluginAsync = async (app) => {
  async function ctx(req: FastifyRequest, permission: Permission) {
    await app.requirePermission(permission)(req, undefined as never);
    const { id } = parse(serverParam.passthrough(), req.params);
    await app.assertServerAccess(req, id);
    return { serverId: id, docker: await app.dockers.get(id) };
  }

  /* ------------------------------------------------------------ images */

  app.get('/servers/:id/images', { preHandler: app.authenticate }, async (req) => {
    const { docker } = await ctx(req, 'image:read');
    const [images, containers] = await Promise.all([
      dockerCall(() => docker.listImages({ all: false })),
      dockerCall(() => docker.listContainers({ all: true })),
    ]);
    const usedBy = new Map<string, string[]>();
    for (const c of containers) {
      const list = usedBy.get(c.ImageID) ?? [];
      list.push((c.Names[0] ?? c.Id).replace(/^\//, ''));
      usedBy.set(c.ImageID, list);
    }
    return {
      images: images.map((i) => {
        const tags = (i.RepoTags ?? []).filter((t) => t !== '<none>:<none>');
        return {
          id: i.Id,
          tags,
          digests: (i.RepoDigests ?? []).filter((d) => !d.startsWith('<none>')),
          size: i.Size,
          created: i.Created * 1000,
          dangling: tags.length === 0,
          containers: usedBy.get(i.Id) ?? [],
        };
      }),
    };
  });

  app.get('/servers/:id/images/:ref', { preHandler: app.authenticate }, async (req) => {
    const { docker } = await ctx(req, 'image:read');
    const { ref } = parse(z.object({ ref: imageRef }), { ref: (req.params as { ref: string }).ref });
    const img = docker.getImage(ref);
    const [i, history] = await Promise.all([dockerCall(() => img.inspect()), dockerCall(() => img.history())]);
    return {
      image: {
        id: i.Id,
        tags: i.RepoTags,
        digests: i.RepoDigests,
        created: i.Created,
        size: i.Size,
        architecture: i.Architecture,
        os: i.Os,
        author: i.Author,
        config: {
          cmd: i.Config?.Cmd,
          entrypoint: i.Config?.Entrypoint,
          env: req.currentUser!.role === 'admin' ? i.Config?.Env : null,
          exposedPorts: Object.keys(i.Config?.ExposedPorts ?? {}),
          workingDir: i.Config?.WorkingDir,
          user: i.Config?.User,
          labels: i.Config?.Labels,
        },
        layers: (history as { Id: string; Created: number; CreatedBy: string; Size: number; Comment: string }[]).map((h) => ({
          id: h.Id,
          created: h.Created * 1000,
          createdBy: h.CreatedBy,
          size: h.Size,
        })),
      },
    };
  });

  /**
   * Pull with live progress over WebSocket. Messages:
   * {event:'progress', id, status, current, total} … then {event:'done'} or {event:'error'}.
   */
  app.get('/servers/:id/images/pull/stream', { websocket: true, preHandler: app.authenticate }, async (socket: WebSocket, req) => {
    const send = (m: object) => socket.readyState === socket.OPEN && socket.send(JSON.stringify(m));
    let stream: NodeJS.ReadableStream | undefined;
    socket.on('close', () => (stream as unknown as { destroy?: () => void })?.destroy?.());
    try {
      const { docker, serverId } = await ctx(req, 'image:pull');
      const q = parse(z.object({ image: imageRef }), req.query);
      const reference = /[:@]/.test(q.image.split('/').pop()!) ? q.image : `${q.image}:latest`;
      stream = await dockerCall(() => docker.pull(reference) as Promise<NodeJS.ReadableStream>);
      await new Promise<void>((resolve, reject) =>
        docker.modem.followProgress(
          stream!,
          (err) => (err ? reject(err) : resolve()),
          (e: { id?: string; status?: string; progressDetail?: { current?: number; total?: number }; error?: string }) => {
            if (e.error) return reject(new Error(e.error));
            send({
              event: 'progress',
              id: e.id ?? null,
              status: e.status,
              current: e.progressDetail?.current,
              total: e.progressDetail?.total,
            });
          },
        ),
      );
      await writeAudit(app.db, req, { action: 'image.pull', serverId, target: reference });
      send({ event: 'done', image: reference });
      socket.close(1000);
    } catch (err) {
      const e = err as { statusCode?: number; message?: string };
      send({ event: 'error', status: e.statusCode ?? 500, message: e.message ?? 'Pull failed' });
      socket.close(1011);
    }
  });

  app.delete('/servers/:id/images/:ref', { preHandler: app.authenticate }, async (req) => {
    const { docker, serverId } = await ctx(req, 'image:delete');
    const { ref } = parse(z.object({ ref: imageRef }), { ref: (req.params as { ref: string }).ref });
    const { force } = parse(z.object({ force: z.enum(['true', 'false']).default('false') }), req.query);
    const removed = await dockerCall(() => docker.getImage(ref).remove({ force: force === 'true' }));
    await writeAudit(app.db, req, { action: 'image.remove', serverId, target: ref, details: { force } });
    return { removed };
  });

  app.post('/servers/:id/images/prune', { preHandler: app.authenticate }, async (req) => {
    const { docker, serverId } = await ctx(req, 'image:delete');
    // all=false: dangling only (docker image prune). all=true: every image without a container (docker image prune -a).
    const { all } = parse(z.object({ all: z.boolean().default(false) }), req.body ?? {});
    const r = await dockerCall(() => docker.pruneImages({ filters: { dangling: [all ? 'false' : 'true'] } }));
    const count = r.ImagesDeleted?.filter((d) => d.Deleted).length ?? 0;
    await writeAudit(app.db, req, { action: 'image.prune', serverId, details: { all, count, reclaimed: r.SpaceReclaimed } });
    return { deleted: count, spaceReclaimed: r.SpaceReclaimed ?? 0 };
  });

  /* ----------------------------------------------------------- volumes */

  app.get('/servers/:id/volumes', { preHandler: app.authenticate }, async (req) => {
    const { docker } = await ctx(req, 'volume:read');
    const [vols, containers] = await Promise.all([
      dockerCall(() => docker.listVolumes()),
      dockerCall(() => docker.listContainers({ all: true })),
    ]);
    const usedBy = new Map<string, string[]>();
    for (const c of containers) {
      for (const m of c.Mounts ?? []) {
        if (m.Type !== 'volume' || !m.Name) continue;
        const list = usedBy.get(m.Name) ?? [];
        list.push((c.Names[0] ?? c.Id).replace(/^\//, ''));
        usedBy.set(m.Name, list);
      }
    }
    return {
      volumes: (vols.Volumes ?? []).map((v) => {
        const created = (v as unknown as { CreatedAt?: string }).CreatedAt ?? null;
        return {
          name: v.Name,
          driver: v.Driver,
          mountpoint: v.Mountpoint,
          scope: v.Scope,
          created,
          labels: v.Labels ?? {},
          composeProject: v.Labels?.['com.docker.compose.project'] ?? null,
          anonymous: v.Labels?.['com.docker.volume.anonymous'] !== undefined || /^[0-9a-f]{64}$/.test(v.Name),
          containers: usedBy.get(v.Name) ?? [],
        };
      }),
    };
  });

  app.post('/servers/:id/volumes', { preHandler: app.authenticate }, async (req, reply) => {
    const { docker, serverId } = await ctx(req, 'volume:create');
    const body = parse(
      z.object({
        name: volumeName,
        driver: z.string().min(1).max(100).default('local'),
        labels: z.record(z.string().max(200), z.string().max(1000)).default({}),
      }),
      req.body,
    );
    await dockerCall(() => docker.createVolume({ Name: body.name, Driver: body.driver, Labels: body.labels }));
    await writeAudit(app.db, req, { action: 'volume.create', serverId, target: body.name });
    reply.code(201);
    return { volume: { name: body.name, driver: body.driver } };
  });

  app.delete('/servers/:id/volumes/:name', { preHandler: app.authenticate }, async (req, reply) => {
    const { docker, serverId } = await ctx(req, 'volume:delete');
    const { name } = parse(z.object({ name: volumeName }), { name: (req.params as { name: string }).name });
    await dockerCall(() => docker.getVolume(name).remove());
    await writeAudit(app.db, req, { action: 'volume.remove', serverId, target: name });
    reply.code(204);
  });

  app.post('/servers/:id/volumes/prune', { preHandler: app.authenticate }, async (req) => {
    const { docker, serverId } = await ctx(req, 'volume:delete');
    // Docker ≥ 23 only prunes anonymous volumes unless all=true.
    const { all } = parse(z.object({ all: z.boolean().default(false) }), req.body ?? {});
    const r = await dockerCall(() => docker.pruneVolumes(all ? { filters: { all: ['true'] } } : {}));
    const count = r.VolumesDeleted?.length ?? 0;
    await writeAudit(app.db, req, { action: 'volume.prune', serverId, details: { all, count, reclaimed: r.SpaceReclaimed } });
    return { deleted: count, spaceReclaimed: r.SpaceReclaimed ?? 0 };
  });

  /* ---------------------------------------------------- disk & networks */

  /** `docker system df`: can take a few seconds on large hosts. */
  app.get('/servers/:id/disk-usage', { preHandler: app.authenticate }, async (req) => {
    const { docker } = await ctx(req, 'image:read');
    const df = (await dockerCall(() => docker.df())) as {
      LayersSize?: number;
      Images?: { Id: string; Size: number; SharedSize: number; Containers: number }[];
      Containers?: { SizeRw?: number }[];
      Volumes?: { Name: string; UsageData?: { Size: number; RefCount: number } }[];
      BuildCache?: { Size: number; InUse: boolean }[];
    };
    const volumeSizes = Object.fromEntries((df.Volumes ?? []).map((v) => [v.Name, v.UsageData?.Size ?? -1]));
    return {
      images: { total: df.LayersSize ?? 0, count: df.Images?.length ?? 0 },
      containers: { total: (df.Containers ?? []).reduce((a, c) => a + (c.SizeRw ?? 0), 0), count: df.Containers?.length ?? 0 },
      volumes: {
        total: Object.values(volumeSizes).reduce((a, s) => a + Math.max(0, s), 0),
        count: df.Volumes?.length ?? 0,
        sizes: volumeSizes,
      },
      buildCache: { total: (df.BuildCache ?? []).reduce((a, b) => a + b.Size, 0), count: df.BuildCache?.length ?? 0 },
    };
  });

  app.get('/servers/:id/networks', { preHandler: app.authenticate }, async (req) => {
    const { docker } = await ctx(req, 'container:read');
    const nets = await dockerCall(() => docker.listNetworks());
    return {
      networks: nets.map((n) => ({
        id: n.Id,
        name: n.Name,
        driver: n.Driver,
        scope: n.Scope,
        internal: n.Internal,
        subnets: (n.IPAM?.Config ?? []).map((c) => c.Subnet).filter(Boolean),
        composeProject: n.Labels?.['com.docker.compose.project'] ?? null,
      })),
    };
  });
};

export default storageRoutes;
