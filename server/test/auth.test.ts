import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, login, cookieOf, setup, PASSWORD, type TestCtx } from './helpers.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setup();
  await createUser(ctx.db, 'admin@example.com', 'admin');
  await createUser(ctx.db, 'viewer@example.com', 'viewer');
});
afterAll(() => ctx?.close());

describe('auth', () => {
  it('rejects bad credentials without revealing which part is wrong', async () => {
    const a = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'admin@example.com', password: 'nope' } });
    const b = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'ghost@example.com', password: 'nope' } });
    expect(a.statusCode).toBe(401);
    expect(b.statusCode).toBe(401);
    expect(a.json().message).toBe(b.json().message);
  });

  it('logs in case-insensitively and returns the user with permissions', async () => {
    const cookie = await login(ctx.app, 'ADMIN@example.com');
    const me = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json().user).toMatchObject({ email: 'admin@example.com', role: 'admin' });
    expect(me.json().user.permissions).toContain('user:manage');
  });

  it('sets an httpOnly, SameSite=Strict cookie', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'viewer@example.com', password: PASSWORD },
    });
    const c = res.cookies.find((c) => c.name === 'dm_session')!;
    expect(c.httpOnly).toBe(true);
    expect(c.sameSite).toBe('Strict');
  });

  it('requires a session', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(res.statusCode).toBe(401);
  });

  it('revokes older sessions on password change', async () => {
    const oldCookie = await login(ctx.app, 'viewer@example.com');
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password',
      headers: { cookie: oldCookie },
      payload: { currentPassword: PASSWORD, newPassword: 'another-long-password' },
    });
    expect(res.statusCode).toBe(200);
    const newCookie = cookieOf(res);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: oldCookie } })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: newCookie } })).statusCode).toBe(200);
  });

  it('records logins in the audit log', async () => {
    const cookie = await login(ctx.app, 'admin@example.com');
    const res = await ctx.app.inject({ method: 'GET', url: '/api/audit', headers: { cookie } });
    const actions = res.json().entries.map((e: { action: string }) => e.action);
    expect(actions).toContain('auth.login');
    expect(actions).toContain('auth.login_failed');
  });
});
