import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { parse } from '../../lib/validate.js';

const query = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  before: z.coerce.number().int().optional(),
  serverId: z.string().uuid().optional(),
});

const auditRoutes: FastifyPluginAsync = async (app) => {
  app.get('/audit', { preHandler: app.requirePermission('audit:read') }, async (req) => {
    const q = parse(query, req.query);
    const { rows } = await app.db.query(
      `SELECT a.id, a.at, a.user_email AS "userEmail", a.action, a.server_id AS "serverId",
              s.name AS "serverName", a.target, a.details, a.ip
         FROM audit_log a LEFT JOIN servers s ON s.id = a.server_id
        WHERE ($1::bigint IS NULL OR a.id < $1) AND ($2::uuid IS NULL OR a.server_id = $2)
        ORDER BY a.id DESC LIMIT $3`,
      [q.before ?? null, q.serverId ?? null, q.limit],
    );
    return { entries: rows };
  });
};

export default auditRoutes;
