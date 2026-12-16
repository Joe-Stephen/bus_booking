import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { buildApp } from './app.js';
import { loadDotEnvIfPresent, parseEnv } from './config/env.js';
import { checkDbHealth, createDb } from './db/database.js';
import { listMigrations, migrateUp, resetDatabase, rollbackLast } from '@bus-booking/db';

loadDotEnvIfPresent();

describe('PostgreSQL health & migrations integration', () => {
  let pool: Pool;

  beforeAll(() => {
    const env = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
    });
    pool = createDb(env.DATABASE_URL).pool;
  });

  afterAll(async () => {
    await pool.end();
  });

  it('applies, rolls back, and resets migrations cleanly against real Postgres', async () => {
    const migrations = await listMigrations();
    const expectedVersions = migrations.map((m) => m.version);
    const latestVersion = expectedVersions[expectedVersions.length - 1];

    const resetResult = await resetDatabase(pool);
    expect(resetResult.applied).toEqual(expectedVersions);

    const rolledBack = await rollbackLast(pool);
    expect(rolledBack).toBe(latestVersion);

    const reApplied = await migrateUp(pool);
    expect(reApplied).toEqual([latestVersion]);
  });

  it('GET /health returns 200 when Postgres is reachable and 503 when closed', async () => {
    const env = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
    });
    const app = buildApp({ env, checkDb: () => checkDbHealth(pool) });

    const okRes = await app.inject({ method: 'GET', url: '/health' });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json<{ status: string; db: string }>()).toMatchObject({
      status: 'ok',
      db: 'up',
    });

    const unreachablePool = new Pool({
      connectionString: 'postgres://bus_booking:bus_booking@127.0.0.1:1/nonexistent',
      connectionTimeoutMillis: 500,
    });
    const downApp = buildApp({ env, checkDb: () => checkDbHealth(unreachablePool) });
    const downRes = await downApp.inject({ method: 'GET', url: '/health' });
    expect(downRes.statusCode).toBe(503);
    expect(downRes.json<{ status: string; db: string }>()).toMatchObject({
      status: 'error',
      db: 'down',
    });

    await unreachablePool.end();
    await downApp.close();
    await app.close();
  });
});
