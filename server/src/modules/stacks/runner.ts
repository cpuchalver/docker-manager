import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Db } from '../../db/pool.js';
import type { SecretBox } from '../../lib/crypto.js';
import { badRequest } from '../../lib/errors.js';

export const STACK_ACTIONS = ['deploy', 'pull', 'start', 'stop', 'restart', 'down'] as const;
export type StackAction = (typeof STACK_ACTIONS)[number];

const ACTION_ARGS: Record<StackAction, string[]> = {
  deploy: ['up', '-d', '--remove-orphans'],
  pull: ['pull'],
  start: ['start'],
  stop: ['stop'],
  restart: ['restart'],
  down: ['down', '--remove-orphans'],
};

const MAX_OUTPUT = 256 * 1024;
const TIMEOUT_MS = 15 * 60_000;

interface Workspace {
  dir: string;
  env: NodeJS.ProcessEnv;
  composeFile: string;
  envFile: string;
}

export interface RunResult {
  exitCode: number;
  output: string;
}

/**
 * Runs the docker compose CLI against a registered engine. Every run gets a
 * private temp directory holding the compose file, the .env and the TLS client
 * material (0600), removed afterwards. The child gets a minimal environment:
 * inheriting ours would let a compose file interpolate the manager's own
 * secrets (${SESSION_SECRET}, ${ENCRYPTION_KEY}…).
 */
export class ComposeRunner {
  /** Live output of running operations, by operation id. */
  readonly live = new Map<string, { emitter: EventEmitter; output: string }>();
  private locks = new Set<string>();

  constructor(
    private readonly db: Db,
    private readonly secrets: SecretBox,
    private readonly dockerBin: string,
    private readonly localSocket?: string,
  ) {}

  private async workspace(serverId: string, compose: string, envText: string): Promise<Workspace> {
    const { rows } = await this.db.query('SELECT kind, host, port, tls_ca, tls_cert, tls_key FROM servers WHERE id = $1', [serverId]);
    const s = rows[0];
    if (!s) throw badRequest('Server not found');
    const dir = await mkdtemp(join(tmpdir(), 'dm-stack-'));
    const composeFile = join(dir, 'compose.yaml');
    const envFile = join(dir, '.env');
    await writeFile(composeFile, compose, { mode: 0o600 });
    await writeFile(envFile, envText, { mode: 0o600 });
    await mkdir(join(dir, '.docker'), { mode: 0o700 });
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: dir,
      DOCKER_CONFIG: join(dir, '.docker'),
      COMPOSE_STATUS_STDOUT: '1',
      COMPOSE_ANSI: 'never',
      COMPOSE_PROGRESS: 'plain',
    };
    if (s.kind === 'local') {
      if (!this.localSocket) throw badRequest('LOCAL_DOCKER_SOCKET is not configured');
      env.DOCKER_HOST = `unix://${this.localSocket}`;
    } else {
      const certs = join(dir, 'certs');
      await mkdir(certs, { mode: 0o700 });
      await writeFile(join(certs, 'ca.pem'), this.secrets.decrypt(s.tls_ca), { mode: 0o600 });
      await writeFile(join(certs, 'cert.pem'), this.secrets.decrypt(s.tls_cert), { mode: 0o600 });
      await writeFile(join(certs, 'key.pem'), this.secrets.decrypt(s.tls_key), { mode: 0o600 });
      env.DOCKER_HOST = `tcp://${s.host.includes(':') && !s.host.startsWith('[') ? `[${s.host}]` : s.host}:${s.port}`;
      env.DOCKER_TLS_VERIFY = '1';
      env.DOCKER_CERT_PATH = certs;
    }
    return { dir, env, composeFile, envFile };
  }

  private exec(ws: Workspace, project: string, args: string[], onData?: (chunk: string) => void): Promise<RunResult> {
    return new Promise((resolve) => {
      const child = spawn(this.dockerBin, ['compose', '-p', project, '-f', ws.composeFile, '--env-file', ws.envFile, ...args], {
        cwd: ws.dir,
        env: ws.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      const push = (b: Buffer) => {
        const text = b.toString('utf8');
        if (output.length < MAX_OUTPUT) output += text;
        onData?.(text);
      };
      child.stdout.on('data', push);
      child.stderr.on('data', push);
      const timer = setTimeout(() => child.kill('SIGTERM'), TIMEOUT_MS);
      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({ exitCode: -1, output: output + `\n${err.message}\n` });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ exitCode: code ?? -1, output });
      });
    });
  }

  /** `docker compose config`: validates and normalises without touching containers. */
  async validate(serverId: string, project: string, compose: string, envText: string): Promise<{ ok: boolean; output: string }> {
    const ws = await this.workspace(serverId, compose, envText);
    try {
      const r = await this.exec(ws, project, ['config']);
      return { ok: r.exitCode === 0, output: scrubPaths(r.output, ws.dir) };
    } finally {
      await rm(ws.dir, { recursive: true, force: true });
    }
  }

  isBusy(stackId: string) {
    return this.locks.has(stackId);
  }

  /**
   * Starts an operation in the background and returns its id immediately.
   * Output is streamed to `live` listeners and saved to stack_operations.
   */
  async start(opts: {
    stackId: string;
    serverId: string;
    project: string;
    action: StackAction;
    compose: string;
    envText: string;
    userEmail: string | null;
    removeVolumes?: boolean;
    onFinish?: (r: RunResult) => Promise<void> | void;
  }): Promise<string> {
    if (this.locks.has(opts.stackId)) throw Object.assign(new Error('An operation is already running on this stack'), { statusCode: 409 });
    this.locks.add(opts.stackId);
    let opId: string;
    try {
      const { rows } = await this.db.query(
        `INSERT INTO stack_operations (stack_id, action, status, compose_yaml, user_email)
         VALUES ($1, $2, 'running', $3, $4) RETURNING id`,
        [opts.stackId, opts.action, opts.compose, opts.userEmail],
      );
      opId = rows[0].id;
      await this.db.query("UPDATE stacks SET last_status = 'running', last_action = $2 WHERE id = $1", [opts.stackId, opts.action]);
    } catch (err) {
      this.locks.delete(opts.stackId);
      throw err;
    }

    const emitter = new EventEmitter();
    const entry = { emitter, output: '' };
    this.live.set(opId, entry);

    void (async () => {
      let result: RunResult;
      let ws: Workspace | undefined;
      try {
        ws = await this.workspace(opts.serverId, opts.compose, opts.envText);
        const args = [...ACTION_ARGS[opts.action]];
        if (opts.action === 'down' && opts.removeVolumes) args.push('--volumes');
        const header = `$ docker compose -p ${opts.project} ${args.join(' ')}\n`;
        entry.output += header;
        emitter.emit('data', header);
        const dir = ws.dir;
        result = await this.exec(ws, opts.project, args, (chunk) => {
          const clean = scrubPaths(chunk, dir);
          if (entry.output.length < MAX_OUTPUT) entry.output += clean;
          emitter.emit('data', clean);
        });
        result.output = header + scrubPaths(result.output, dir);
      } catch (err) {
        result = { exitCode: -1, output: entry.output + `\n${(err as Error).message}\n` };
      } finally {
        if (ws) await rm(ws.dir, { recursive: true, force: true }).catch(() => {});
      }
      const status = result.exitCode === 0 ? 'success' : 'failed';
      try {
        await this.db.query(`UPDATE stack_operations SET status = $2, output = $3, exit_code = $4, finished_at = now() WHERE id = $1`, [
          opId,
          status,
          result.output.slice(0, MAX_OUTPUT),
          result.exitCode,
        ]);
        await this.db.query('UPDATE stacks SET last_status = $2 WHERE id = $1', [opts.stackId, status]);
        await opts.onFinish?.(result);
      } finally {
        this.locks.delete(opts.stackId);
        emitter.emit('end', { status, exitCode: result.exitCode });
        // Keep the buffer briefly so late subscribers still get the tail.
        setTimeout(() => this.live.delete(opId), 30_000).unref();
      }
    })();

    return opId;
  }

  /** Resolves once the given operation has finished (used by tests and CLI-style callers). */
  waitFor(opId: string): Promise<void> {
    const entry = this.live.get(opId);
    if (!entry) return Promise.resolve();
    return new Promise((resolve) => entry.emitter.once('end', () => resolve()));
  }
}

/** Hides the temp directory path (and with it the certificate location) from user-visible output. */
function scrubPaths(text: string, dir: string): string {
  return text.split(dir).join('.');
}
