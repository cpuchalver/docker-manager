import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cookieOf, setup, type TestCtx } from './helpers.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(() => ctx?.close());

describe('first-run setup', () => {
  const body = { email: 'first@example.com', name: 'First', password: 'first-admin-password' };

  it('reports that setup is needed on an empty database', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/setup/status' });
    expect(res.json()).toEqual({ needsSetup: true });
  });

  it('creates the first admin and signs them in, exactly once even under concurrency', async () => {
    const [a, b] = await Promise.all([
      ctx.app.inject({ method: 'POST', url: '/api/setup', payload: body }),
      ctx.app.inject({ method: 'POST', url: '/api/setup', payload: { ...body, email: 'second@example.com' } }),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
    const winner = a.statusCode === 201 ? a : b;
    const me = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: cookieOf(winner) } });
    expect(me.json().user.role).toBe('admin');
    const { rows } = await ctx.db.query('SELECT count(*)::int AS n FROM users');
    expect(rows[0].n).toBe(1);
  });

  it('is closed once an account exists', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: '/api/setup/status' })).json()).toEqual({ needsSetup: false });
    const res = await ctx.app.inject({ method: 'POST', url: '/api/setup', payload: { ...body, email: 'late@example.com' } });
    expect(res.statusCode).toBe(409);
  });
});
