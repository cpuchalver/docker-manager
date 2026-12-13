import type { Db } from '../../db/pool.js';
import type { DockerRegistry } from './docker.js';
import { probe } from './docker.js';

export interface HealthResult {
  status: 'online' | 'offline';
  engineVersion?: string;
  error?: string;
  latencyMs: number;
}

/** Pings registered engines and records their status. */
export class HealthMonitor {
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly db: Db,
    private readonly dockers: DockerRegistry,
    private readonly log: { warn: (o: object, msg: string) => void },
  ) {}

  async check(serverId: string): Promise<HealthResult> {
    const started = Date.now();
    let result: HealthResult;
    try {
      const docker = await this.dockers.get(serverId);
      const { engineVersion } = await probe(docker);
      result = { status: 'online', engineVersion, latencyMs: Date.now() - started };
      await this.db.query(
        `UPDATE servers SET last_status = 'online', last_error = NULL, last_seen_at = now(), engine_version = $2
          WHERE id = $1`,
        [serverId, engineVersion],
      );
    } catch (err) {
      const error = (err as Error).message;
      result = { status: 'offline', error, latencyMs: Date.now() - started };
      await this.db.query(`UPDATE servers SET last_status = 'offline', last_error = $2 WHERE id = $1`, [serverId, error]);
    }
    return result;
  }

  async checkAll(): Promise<void> {
    const { rows } = await this.db.query<{ id: string }>('SELECT id FROM servers');
    await Promise.all(rows.map((r) => this.check(r.id)));
  }

  start(intervalMs = 30000) {
    const tick = () => this.checkAll().catch((err) => this.log.warn({ err }, 'health check failed'));
    tick();
    this.timer = setInterval(tick, intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }
}
