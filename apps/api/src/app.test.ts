import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { parseEnv } from './config/env.js';

const testEnv = parseEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgres://bus_booking:bus_booking@localhost:5432/bus_booking_test',
  JWT_SECRET: '0123456789abcdef0123456789abcdef',
});

describe('API app', () => {
  it('returns 200 on GET /health when DB is up and sets x-request-id', async () => {
    const app = buildApp({ env: testEnv, checkDb: async () => true });
    const res = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'req-test-123' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['x-request-id']).toBe('req-test-123');
    const body = res.json<{ status: string; db: string; timestamp: string }>();
    expect(body.status).toBe('ok');
    expect(body.db).toBe('up');
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
    await app.close();
  });

  it('returns 503 on GET /health when DB is down', async () => {
    const app = buildApp({ env: testEnv, checkDb: async () => false });
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(503);
    const body = res.json<{ status: string; db: string }>();
    expect(body.status).toBe('error');
    expect(body.db).toBe('down');
    await app.close();
  });

  it('sanitizes unhandled errors without leaking internal messages', async () => {
    const app = buildApp({ env: testEnv, checkDb: async () => true });
    app.get('/boom', async () => {
      throw new Error('SELECT password_hash FROM users failed');
    });

    const res = await app.inject({ method: 'GET', url: '/boom' });
    expect(res.statusCode).toBe(500);
    const body = res.json<{ error: { code: string; message: string } }>();
    expect(body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(body.error.message).toBe('An unexpected error occurred');
    expect(res.body).not.toContain('password_hash');
    await app.close();
  });
});
