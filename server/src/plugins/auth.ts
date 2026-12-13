import fp from 'fastify-plugin';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { can, type Permission, type Role } from '../lib/rbac.js';
import { forbidden, notFound, unauthorized } from '../lib/errors.js';

export const SESSION_COOKIE = 'dm_session';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

interface TokenPayload {
  sub: string;
  ver: number;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: TokenPayload;
    user: TokenPayload;
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    currentUser?: SessionUser;
  }
  interface FastifyInstance {
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requirePermission: (p: Permission) => (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    assertServerAccess: (req: FastifyRequest, serverId: string) => Promise<void>;
    issueSession: (reply: FastifyReply, user: { id: string; token_version: number }) => Promise<void>;
  }
}

export default fp(async (app) => {
  app.decorateRequest('currentUser', undefined);

  app.decorate('authenticate', async (req: FastifyRequest) => {
    let payload: TokenPayload;
    try {
      payload = await req.jwtVerify<TokenPayload>({ onlyCookie: true });
    } catch {
      throw unauthorized();
    }
    const { rows } = await app.db.query('SELECT id, email, name, role, is_active, token_version FROM users WHERE id = $1', [payload.sub]);
    const u = rows[0];
    // token_version lets us revoke every session of a user (password change, deactivation).
    if (!u || !u.is_active || u.token_version !== payload.ver) throw unauthorized('Session expired');
    req.currentUser = { id: u.id, email: u.email, name: u.name, role: u.role };
  });

  app.decorate('requirePermission', (permission: Permission) => async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.currentUser) await app.authenticate(req, reply);
    if (!can(req.currentUser!.role, permission)) throw forbidden(`Missing permission ${permission}`);
  });

  app.decorate('assertServerAccess', async (req: FastifyRequest, serverId: string) => {
    const user = req.currentUser;
    if (!user) throw unauthorized();
    const { rows } = await app.db.query(
      user.role === 'admin' ? 'SELECT 1 FROM servers WHERE id = $1' : 'SELECT 1 FROM user_servers WHERE server_id = $1 AND user_id = $2',
      user.role === 'admin' ? [serverId] : [serverId, user.id],
    );
    // 404 rather than 403 so non-admins cannot probe which servers exist.
    if (rows.length === 0) throw notFound('Server not found');
  });

  app.decorate('issueSession', async (reply: FastifyReply, user: { id: string; token_version: number }) => {
    const ttl = app.config.SESSION_TTL_HOURS * 3600;
    const token = await reply.jwtSign({ sub: user.id, ver: user.token_version }, { expiresIn: ttl });
    reply.setCookie(SESSION_COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure: app.config.COOKIE_SECURE,
      maxAge: ttl,
    });
  });
});
