import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, login, setup, type TestCtx } from './helpers.js';

let ctx: TestCtx;
let admin: string;
let adminId: string;
beforeAll(async () => {
  ctx = await setup();
  adminId = await createUser(ctx.db, 'admin@example.com', 'admin');
  await createUser(ctx.db, 'op@example.com', 'operator');
  admin = await login(ctx.app, 'admin@example.com');
});
afterAll(() => ctx?.close());

describe('user management', () => {
  it('is admin only', async () => {
    const op = await login(ctx.app, 'op@example.com');
    const res = await ctx.app.inject({ method: 'GET', url: '/api/users', headers: { cookie: op } });
    expect(res.statusCode).toBe(403);
  });

  it('creates, updates and deletes users', async () => {
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { cookie: admin },
      payload: { email: 'new@example.com', name: 'New', password: 'a-very-long-password', role: 'viewer' },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().user.id;
    expect(created.json().user).not.toHaveProperty('password_hash');

    const dup = await ctx.app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { cookie: admin },
      payload: { email: 'NEW@example.com', name: 'Dup', password: 'a-very-long-password', role: 'viewer' },
    });
    expect(dup.statusCode).toBe(409);

    const userCookie = await login(ctx.app, 'new@example.com', 'a-very-long-password');
    const upd = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/users/${id}`,
      headers: { cookie: admin },
      payload: { role: 'operator' },
    });
    expect(upd.json().user.role).toBe('operator');
    // Role change revoked the user's session.
    expect((await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: userCookie } })).statusCode).toBe(401);

    const del = await ctx.app.inject({ method: 'DELETE', url: `/api/users/${id}`, headers: { cookie: admin } });
    expect(del.statusCode).toBe(204);
  });

  it('rejects weak passwords', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { cookie: admin },
      payload: { email: 'weak@example.com', name: 'W', password: 'short', role: 'viewer' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('never removes the last active admin', async () => {
    const demote = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/users/${adminId}`,
      headers: { cookie: admin },
      payload: { role: 'viewer' },
    });
    expect(demote.statusCode).toBe(400);
    const self = await ctx.app.inject({ method: 'DELETE', url: `/api/users/${adminId}`, headers: { cookie: admin } });
    expect(self.statusCode).toBe(400);
  });
});
