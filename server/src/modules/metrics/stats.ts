/** Subset of the Engine API /containers/{id}/stats payload we use. */
export interface RawStats {
  read: string;
  cpu_stats: { cpu_usage: { total_usage: number; percpu_usage?: number[] }; system_cpu_usage?: number; online_cpus?: number };
  precpu_stats: { cpu_usage: { total_usage: number }; system_cpu_usage?: number };
  memory_stats: { usage?: number; limit?: number; stats?: Record<string, number> };
  networks?: Record<string, { rx_bytes: number; tx_bytes: number }>;
  blkio_stats?: { io_service_bytes_recursive?: { op: string; value: number }[] | null };
  pids_stats?: { current?: number };
}

export interface StatPoint {
  t: number; // epoch ms
  cpuPercent: number; // 100 = one full core
  onlineCpus: number;
  memUsage: number;
  memLimit: number;
  netRx: number; // cumulative bytes
  netTx: number;
  blkRead: number;
  blkWrite: number;
  pids: number;
}

/** Same formulas as `docker stats`. */
export function computeStats(s: RawStats): StatPoint {
  const cpuDelta = s.cpu_stats.cpu_usage.total_usage - (s.precpu_stats.cpu_usage?.total_usage ?? 0);
  const sysDelta = (s.cpu_stats.system_cpu_usage ?? 0) - (s.precpu_stats.system_cpu_usage ?? 0);
  const onlineCpus = s.cpu_stats.online_cpus ?? s.cpu_stats.cpu_usage.percpu_usage?.length ?? 1;
  const cpuPercent = sysDelta > 0 && cpuDelta > 0 ? (cpuDelta / sysDelta) * onlineCpus * 100 : 0;

  const ms = s.memory_stats;
  // cgroup v2 reports inactive_file, v1 reports total_inactive_file; docker CLI subtracts it as page cache.
  const cache = ms.stats?.inactive_file ?? ms.stats?.total_inactive_file ?? 0;
  const memUsage = Math.max(0, (ms.usage ?? 0) - cache);

  let netRx = 0;
  let netTx = 0;
  for (const n of Object.values(s.networks ?? {})) {
    netRx += n.rx_bytes;
    netTx += n.tx_bytes;
  }
  let blkRead = 0;
  let blkWrite = 0;
  for (const e of s.blkio_stats?.io_service_bytes_recursive ?? []) {
    if (e.op.toLowerCase() === 'read') blkRead += e.value;
    if (e.op.toLowerCase() === 'write') blkWrite += e.value;
  }
  return {
    t: s.read && !s.read.startsWith('0001') ? Date.parse(s.read) : Date.now(),
    cpuPercent: Math.round(cpuPercent * 100) / 100,
    onlineCpus,
    memUsage,
    memLimit: ms.limit ?? 0,
    netRx,
    netTx,
    blkRead,
    blkWrite,
    pids: s.pids_stats?.current ?? 0,
  };
}

/** Bytes per second between two cumulative counters, robust to counter resets. */
export function rate(prev: number, cur: number, dtMs: number): number {
  if (dtMs <= 0 || cur < prev) return 0;
  return Math.round(((cur - prev) * 1000) / dtMs);
}
