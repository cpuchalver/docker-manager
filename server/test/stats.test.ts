import { describe, expect, it } from 'vitest';
import { computeStats, rate } from '../src/modules/metrics/stats.js';
import { demuxBuffer, parseLine } from '../src/modules/containers/logs.js';

describe('computeStats', () => {
  it('matches the docker CLI formulas', () => {
    const p = computeStats({
      read: '2024-01-01T00:00:01Z',
      cpu_stats: { cpu_usage: { total_usage: 2_000_000 }, system_cpu_usage: 20_000_000, online_cpus: 4 },
      precpu_stats: { cpu_usage: { total_usage: 1_000_000 }, system_cpu_usage: 10_000_000 },
      memory_stats: { usage: 300, limit: 1000, stats: { inactive_file: 100 } },
      networks: { eth0: { rx_bytes: 10, tx_bytes: 20 }, eth1: { rx_bytes: 1, tx_bytes: 2 } },
      blkio_stats: {
        io_service_bytes_recursive: [
          { op: 'read', value: 5 },
          { op: 'write', value: 7 },
        ],
      },
      pids_stats: { current: 3 },
    });
    expect(p.cpuPercent).toBe(40); // 1M / 10M * 4 cores * 100
    expect(p.memUsage).toBe(200);
    expect(p).toMatchObject({ netRx: 11, netTx: 22, blkRead: 5, blkWrite: 7, pids: 3 });
  });

  it('computes rates and ignores counter resets', () => {
    expect(rate(1000, 3000, 2000)).toBe(1000);
    expect(rate(3000, 10, 1000)).toBe(0);
  });
});

describe('log parsing', () => {
  it('splits timestamps', () => {
    expect(parseLine('2024-01-01T00:00:00.123456789Z hello world', 'stdout')).toEqual({
      stream: 'stdout',
      ts: '2024-01-01T00:00:00.123456789Z',
      text: 'hello world',
    });
  });

  it('demuxes multiplexed frames in order', () => {
    const frame = (type: number, s: string) => {
      const body = Buffer.from(s);
      const h = Buffer.alloc(8);
      h[0] = type;
      h.writeUInt32BE(body.length, 4);
      return Buffer.concat([h, body]);
    };
    const lines = demuxBuffer(Buffer.concat([frame(1, 'a\n'), frame(2, 'b\n'), frame(1, 'c\n')]), false);
    expect(lines.map((l) => `${l.stream}:${l.text}`)).toEqual(['stdout:a', 'stderr:b', 'stdout:c']);
  });
});
