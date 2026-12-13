import type Docker from 'dockerode';
import type { Db } from '../../db/pool.js';
import type { DockerRegistry } from '../servers/docker.js';
import { computeStats, rate, type RawStats, type StatPoint } from './stats.js';

export interface ContainerSample {
  t: number;
  cpu: number; // % of one core
  mem: number; // bytes
  netRx: number; // bytes/s
  netTx: number; // bytes/s
}

export interface ServerSample {
  t: number;
  cpu: number; // % of the whole host (0-100)
  mem: number; // bytes used by containers
  running: number;
}

export interface ContainerLatest extends StatPoint {
  id: string;
  name: string;
  netRxRate: number;
  netTxRate: number;
}

interface ContainerSeries {
  name: string;
  last?: StatPoint;
  latest?: ContainerLatest;
  samples: ContainerSample[];
}

interface ServerState {
  containers: Map<string, ContainerSeries>;
  samples: ServerSample[];
  memTotal?: number;
  ncpu?: number;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<(R | undefined)[]> {
  const out: (R | undefined)[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]).catch(() => undefined);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * Polls `docker stats` for every running container of every server and keeps a
 * short in-memory history (default: 1 hour at 15 s), enough for live charts
 * without a time-series database.
 */
export class MetricsCollector {
  private state = new Map<string, ServerState>();
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly db: Db,
    private readonly dockers: DockerRegistry,
    private readonly log: { warn: (o: object, msg: string) => void },
    readonly intervalMs = 15_000,
    private readonly historyMs = 3_600_000,
  ) {}

  private serverState(serverId: string): ServerState {
    let s = this.state.get(serverId);
    if (!s) {
      s = { containers: new Map(), samples: [] };
      this.state.set(serverId, s);
    }
    return s;
  }

  async collectServer(serverId: string): Promise<void> {
    const docker: Docker = await this.dockers.get(serverId);
    const st = this.serverState(serverId);
    if (st.memTotal === undefined) {
      const info = await docker.info();
      st.memTotal = info.MemTotal;
      st.ncpu = info.NCPU;
    }
    const list = await docker.listContainers();
    const results = await mapLimit(list, 8, async (c) => {
      const raw = (await docker.getContainer(c.Id).stats({ stream: false })) as unknown as RawStats;
      return { id: c.Id, name: (c.Names[0] ?? c.Id).replace(/^\//, ''), point: computeStats(raw) };
    });

    const now = Date.now();
    const cutoff = now - this.historyMs;
    const seen = new Set<string>();
    let cpuSum = 0;
    let memSum = 0;
    for (const r of results) {
      if (!r) continue;
      seen.add(r.id);
      const series = st.containers.get(r.id) ?? { name: r.name, samples: [] };
      const prev = series.last;
      const dt = prev ? r.point.t - prev.t : 0;
      const netRxRate = prev ? rate(prev.netRx, r.point.netRx, dt) : 0;
      const netTxRate = prev ? rate(prev.netTx, r.point.netTx, dt) : 0;
      series.name = r.name;
      series.last = r.point;
      series.latest = { ...r.point, id: r.id, name: r.name, netRxRate, netTxRate };
      series.samples.push({ t: now, cpu: r.point.cpuPercent, mem: r.point.memUsage, netRx: netRxRate, netTx: netTxRate });
      while (series.samples.length && series.samples[0].t < cutoff) series.samples.shift();
      st.containers.set(r.id, series);
      cpuSum += r.point.cpuPercent;
      memSum += r.point.memUsage;
    }
    // Stopped containers keep their history until it ages out, but lose their "latest" reading.
    for (const [id, series] of st.containers) {
      if (!seen.has(id)) {
        series.latest = undefined;
        series.last = undefined;
        if (!series.samples.length || series.samples[series.samples.length - 1].t < cutoff) st.containers.delete(id);
      }
    }
    const ncpu = st.ncpu || 1;
    st.samples.push({ t: now, cpu: Math.round((cpuSum / ncpu) * 100) / 100, mem: memSum, running: seen.size });
    while (st.samples.length && st.samples[0].t < cutoff) st.samples.shift();
  }

  async collectAll(): Promise<void> {
    if (this.running) return; // skip a tick rather than pile up when engines are slow
    this.running = true;
    try {
      const { rows } = await this.db.query<{ id: string }>("SELECT id FROM servers WHERE last_status <> 'offline'");
      const live = new Set(rows.map((r) => r.id));
      for (const id of this.state.keys()) if (!live.has(id)) this.state.delete(id);
      await Promise.all(
        rows.map((r) => this.collectServer(r.id).catch((err) => this.log.warn({ err, serverId: r.id }, 'metrics collection failed'))),
      );
    } finally {
      this.running = false;
    }
  }

  serverMetrics(serverId: string) {
    const st = this.state.get(serverId);
    return {
      intervalMs: this.intervalMs,
      memTotal: st?.memTotal ?? null,
      ncpu: st?.ncpu ?? null,
      samples: st?.samples ?? [],
      containers: [...(st?.containers.values() ?? [])].flatMap((c) => (c.latest ? [c.latest] : [])),
    };
  }

  containerMetrics(serverId: string, containerId: string) {
    const st = this.state.get(serverId);
    const series = st?.containers.get(containerId);
    return { intervalMs: this.intervalMs, samples: series?.samples ?? [], latest: series?.latest ?? null };
  }

  start() {
    const tick = () => this.collectAll().catch((err) => this.log.warn({ err }, 'metrics tick failed'));
    tick();
    this.timer = setInterval(tick, this.intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }
}
