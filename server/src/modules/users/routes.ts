import type { FastifyPluginAsync } from 'fastify';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { parse } from '../../lib/validate.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { ROLES } from '../../lib/rbac.js';
import type { Db } from '../../db/pool.js';
import { writeAudit } from '../audit/audit.js';

const idParam = z.object({ id: z.string().uuid() });
const password = z.string().min(12, 'Password must be at least 12 characters').max(200);
const createBody = z.object({
  email: z.string().email(),
  name: z.string().trim().min(1).max(100),
  password,
  role: z.enum(ROLES),
  serverIds: z.array(z.string().uuid()).default([]),
});
const updateBody = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  role: z.enum(ROLES).optional(),
  isActive: z.boolean().optional(),
  password: password.optional(),
  serverIds: z.array(z.string().uuid()).optional(),
});

const USER_COLUMNS = `u.id, u.email, u.name, u.role, u.is_active AS "isActive",
  u.last_login_at AS "lastLoginAt", u.created_at AS "createdAt",
  COALESCE((SELECT array_agg(us.server_id) FROM user_servers us WHERE us.user_id = u.id), '{}') AS "serverIds"`;

async function getUser(db: Db, id: string) {
  const { rows } = await db.query(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = $1`, [id]);
  if (!rows[0]) throw notFound('User not found');
  return rows[0];
}

async function setServers(db: Db, userId: string, serverIds: string[]) {
  await db.query('DELETE FROM user_servers WHERE user_id = $1', [userId]);
  if (serverIds.length) {
    await db.query(
      `INSERT INTO user_servers (user_id, server_id)
       SELECT $1, s.id FROM servers s WHERE s.id = ANY($2::uuid[])`,
      [userId, serverIds],
    );
  }
}

/** Refuses a change that would leave no active admin. */
async function assertKeepsAnAdmin(db: Db, userId: string) {
  const { rows } = await db.query("SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND is_active AND id <> $1", [userId]);
  if (rows[0].n === 0) throw badRequest('At least one active admin must remain');
}

const userRoutes: FastifyPluginAsync = async (app) => {
  const admin = { preHandler: app.requirePermission('user:manage') };

  app.get('/users', admin, async () => {
    const { rows } = await app.db.query(`SELECT ${USER_COLUMNS} FROM users u ORDER BY lower(u.email)`);
    return { users: rows };
  });

  app.post('/users', admin, async (req, reply) => {
    const body = parse(createBody, req.body);
    const hash = await bcrypt.hash(body.password, 12);
    let id: string;
    try {
      const { rows } = await app.db.query('INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id', [
        body.email,
        body.name,
        hash,
        body.role,
      ]);
      id = rows[0].id;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw conflict('A user with this email already exists');
      throw err;
    }
    await setServers(app.db, id, body.serverIds);
    await writeAudit(app.db, req, { action: 'user.create', target: body.email, details: { role: body.role } });
    reply.code(201);
    return { user: await getUser(app.db, id) };
  });

  app.patch('/users/:id', admin, async (req) => {
    const { id } = parse(idParam, req.params);
    const body = parse(updateBody, req.body);
    const current = await getUser(app.db, id);
    const losesAdmin = current.role === 'admin' && current.isActive && ((body.role && body.role !== 'admin') || body.isActive === false);
    if (losesAdmin) await assertKeepsAnAdmin(app.db, id);

    const sets: string[] = [];
    const values: unknown[] = [];
    const add = (col: string, v: unknown) => {
      values.push(v);
      sets.push(`${col} = $${values.length}`);
    };
    if (body.name !== undefined) add('name', body.name);
    if (body.role !== undefined) add('role', body.role);
    if (body.isActive !== undefined) add('is_active', body.isActive);
    if (body.password !== undefined) add('password_hash', await bcrypt.hash(body.password, 12));
    // Role, status or password changes revoke the user's existing sessions.
    if (body.role !== undefined || body.isActive !== undefined || body.password !== undefined) {
      sets.push('token_version = token_version + 1');
    }
    if (sets.length) {
      values.push(id);
      await app.db.query(`UPDATE users SET ${sets.join(', ')}, updated_at = now() WHERE id = $${values.length}`, values);
    }
    if (body.serverIds) await setServers(app.db, id, body.serverIds);

    const { password: _pw, ...logged } = body;
    await writeAudit(app.db, req, {
      action: 'user.update',
      target: current.email,
      details: { ...logged, passwordReset: body.password !== undefined },
    });
    return { user: await getUser(app.db, id) };
  });

  app.delete('/users/:id', admin, async (req, reply) => {
    const { id } = parse(idParam, req.params);
    if (id === req.currentUser!.id) throw badRequest('You cannot delete your own account');
    const current = await getUser(app.db, id);
    if (current.role === 'admin') await assertKeepsAnAdmin(app.db, id);
    await app.db.query('DELETE FROM users WHERE id = $1', [id]);
    await writeAudit(app.db, req, { action: 'user.delete', target: current.email });
    reply.code(204);
  });
};

export default userRoutes;
