import Docker from 'dockerode';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import type { Db } from '../../db/pool.js';
import type { SecretBox } from '../../lib/crypto.js';
import { badGateway, badRequest, notFound } from '../../lib/errors.js';

export interface TlsMaterial {
  ca: string;
  cert: string;
  key: string;
}

interface CacheEntry {
  version: string;
  docker: Docker;
}

/** Validates PEM inputs and returns the client certificate's expiry. */
export function inspectTls(tls: TlsMaterial): { certExpiresAt: string; caSubject: string } {
  let cert: X509Certificate;
  let ca: X509Certificate;
  try {
    ca = new X509Certificate(tls.ca);
  } catch {
    throw badRequest('tls.ca is not a valid PEM certificate');
  }
  try {
    cert = new X509Certificate(tls.cert);
  } catch {
    throw badRequest('tls.cert is not a valid PEM certificate');
  }
  let key;
  try {
    key = createPrivateKey(tls.key);
  } catch {
    throw badRequest('tls.key is not a valid PEM private key');
  }
  if (!cert.checkPrivateKey(key)) throw badRequest('tls.key does not match tls.cert');
  return { certExpiresAt: new Date(cert.validTo).toISOString(), caSubject: ca.subject };
}

export function buildClient(host: string, port: number, tls: TlsMaterial): Docker {
  return new Docker({ protocol: 'https', host, port, ca: tls.ca, cert: tls.cert, key: tls.key, timeout: 15000 });
}

export function buildLocalClient(socketPath: string): Docker {
  return new Docker({ socketPath, timeout: 15000 });
}

/**
 * Hands out one dockerode client per registered server, rebuilt when the
 * server row changes. TLS material is only decrypted here, in memory.
 */
export class DockerRegistry {
  private cache = new Map<string, CacheEntry>();

  constructor(
    private readonly db: Db,
    private readonly secrets: SecretBox,
    private readonly localSocket?: string,
  ) {}

  async get(serverId: string): Promise<Docker> {
    const { rows } = await this.db.query('SELECT id, kind, host, port, tls_ca, tls_cert, tls_key, updated_at FROM servers WHERE id = $1', [
      serverId,
    ]);
    const s = rows[0];
    if (!s) throw notFound('Server not found');
    const version = new Date(s.updated_at).toISOString();
    const hit = this.cache.get(serverId);
    if (hit && hit.version === version) return hit.docker;
    let docker: Docker;
    if (s.kind === 'local') {
      if (!this.localSocket) throw badGateway('LOCAL_DOCKER_SOCKET is not configured on this instance');
      docker = buildLocalClient(this.localSocket);
    } else {
      docker = buildClient(s.host, s.port, {
        ca: this.secrets.decrypt(s.tls_ca),
        cert: this.secrets.decrypt(s.tls_cert),
        key: this.secrets.decrypt(s.tls_key),
      });
    }
    this.cache.set(serverId, { version, docker });
    return docker;
  }

  forget(serverId: string) {
    this.cache.delete(serverId);
  }
}

/** Wraps a Docker call so engine/network errors surface as clean API errors. */
export async function dockerCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const e = err as { statusCode?: number; json?: { message?: string }; message?: string; reason?: string };
    const msg = e.json?.message ?? e.reason ?? e.message ?? 'Docker engine error';
    if (e.statusCode === 404) throw notFound(msg);
    if (e.statusCode === 409) throw Object.assign(new Error(msg), { statusCode: 409, code: 'conflict' });
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) throw badRequest(msg);
    throw badGateway(msg);
  }
}

export async function probe(docker: Docker): Promise<{ engineVersion: string }> {
  const v = await docker.version();
  return { engineVersion: v.Version };
}
