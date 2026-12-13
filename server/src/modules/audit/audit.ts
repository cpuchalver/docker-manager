import type { FastifyRequest } from 'fastify';
import type { Db } from '../../db/pool.js';

export interface AuditEntry {
  action: string;
  serverId?: string | null;
  target?: string | null;
  details?: Record<string, unknown>;
}

export async function writeAudit(db: Db, req: FastifyRequest, entry: AuditEntry): Promise<void> {
  await db.query(
    `INSERT INTO audit_log (user_id, user_email, action, server_id, target, details, ip)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      req.currentUser?.id ?? null,
      req.currentUser?.email ?? null,
      entry.action,
      entry.serverId ?? null,
      entry.target ?? null,
      JSON.stringify(entry.details ?? {}),
      req.ip,
    ],
  );
}
