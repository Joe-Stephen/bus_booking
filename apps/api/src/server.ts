import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';
import { checkDbHealth, createDb } from './db/database.js';

async function start(): Promise<void> {
  const env = loadEnv();
  const { db, pool } = createDb(env.DATABASE_URL);
  const app = buildApp({
    env,
    db,
    checkDb: () => checkDbHealth(pool),
  });

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'Shutting down API server');
    await app.close();
    await db.destroy();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await app.listen({ port: env.PORT, host: '0.0.0.0' });
}

start().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Startup failed';
  console.error(JSON.stringify({ level: 'fatal', msg: message }));
  process.exit(1);
});
