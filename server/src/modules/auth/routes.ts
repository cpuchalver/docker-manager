import type { FastifyPluginAsync } from 'fastify';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { parse } from '../../lib/validate.js';
import { badRequest, conflict, unauthorized } from '../../lib/errors.js';
import { permissionsOf } from '../../lib/rbac.js';
import { SESSION_COOKIE } from '../../plugins/auth.js';
import { writeAudit } from '../audit/audit.js';

const loginBody = z.object({ email: z.string().email(), password: z.string().min(1).max(200) });
const passwordBody = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(12, 'Password must be at least 12 characters').max(200),
});

// Constant-time-ish dummy hash so unknown emails cost the same as wrong passwords.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

const setupBody = z.object({
  email: z.string().email(),
  name: z.string().trim().min(1).max(100),
  password: z.string().min(12, 'Password must be at least 12 characters').max(200),
});

const authRoutes: FastifyPluginAsync = async (app) => {
  /** First run: no account exists yet, the UI offers to create the first admin. */
  app.get('/setup/status', async () => {
    const { rows } = await app.db.query('SELECT NOT EXISTS (SELECT 1 FROM users) AS "needsSetup"');
    return { needsSetup: rows[0].needsSetup as boolean };
  });

  app.post('/setup', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = parse(setupBody, req.body);
    const hash = await bcrypt.hash(body.password, 12);
    // Insert only while the table is empty; the advisory lock makes two concurrent setups impossible.
    const client = await app.db.connect();
    let user;
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(727275)');
      const { rows } = await client.query(
        `INSERT INTO users (email, name, password_hash, role, last_login_at)
         SELECT $1, $2, $3, 'admin', now() WHERE NOT EXISTS (SELECT 1 FROM users)
         RETURNING id, email, token_version`,
        [body.email, body.name, hash],
      );
      await client.query('COMMIT');
      user = rows[0];
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    if (!user) throw conflict('Setup is already complete');
    await app.issueSession(reply, user);
    req.currentUser = { id: user.id, email: user.email, name: body.name, role: 'admin' };
    await writeAudit(app.db, req, { action: 'auth.setup' });
    reply.code(201);
    return { ok: true };
  });

  app.post('/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = parse(loginBody, req.body);
    const { rows } = await app.db.query(
      'SELECT id, email, password_hash, is_active, token_version FROM users WHERE lower(email) = lower($1)',
      [body.email],
    );
    const user = rows[0];
    const ok = await bcrypt.compare(body.password, user?.password_hash ?? DUMMY_HASH);
    if (!user || !ok || !user.is_active) {
      await writeAudit(app.db, req, { action: 'auth.login_failed', target: body.email });
      throw unauthorized('Invalid email or password');
    }
    await app.db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
    await app.issueSession(reply, user);
    req.currentUser = { id: user.id, email: user.email, name: '', role: 'viewer' };
    await writeAudit(app.db, req, { action: 'auth.login' });
    return { ok: true };
  });

  app.post('/auth/logout', async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/auth/me', { preHandler: app.authenticate }, async (req) => {
    const u = req.currentUser!;
    return { user: { ...u, permissions: permissionsOf(u.role) } };
  });

  app.post('/auth/password', { preHandler: app.authenticate }, async (req, reply) => {
    const body = parse(passwordBody, req.body);
    const { rows } = await app.db.query('SELECT password_hash FROM users WHERE id = $1', [req.currentUser!.id]);
    if (!(await bcrypt.compare(body.currentPassword, rows[0].password_hash))) {
      throw badRequest('Current password is incorrect');
    }
    const hash = await bcrypt.hash(body.newPassword, 12);
    const { rows: updated } = await app.db.query(
      `UPDATE users SET password_hash = $1, token_version = token_version + 1, updated_at = now()
        WHERE id = $2 RETURNING id, token_version`,
      [hash, req.currentUser!.id],
    );
    await app.issueSession(reply, updated[0]); // other sessions are revoked, this one is renewed
    await writeAudit(app.db, req, { action: 'auth.password_changed' });
    return { ok: true };
  });
};

export default authRoutes;
