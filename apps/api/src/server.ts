import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';
import { checkDbHealth, createDb } from './db/database.js';
import { startTripGenerationJob } from './jobs/generate-trips.js';
import { AuditRepository } from './modules/audit/repository.js';
import { AuditService } from './modules/audit/service.js';
import { OperatorRepository } from './modules/operator/repository.js';
import { OperatorService } from './modules/operator/service.js';

async function start(): Promise<void> {
  const env = loadEnv();
  const { db, pool } = createDb(env.DATABASE_URL);
  const app = buildApp({
    env,
    db,
    checkDb: () => checkDbHealth(pool),
  });

  const operatorService = new OperatorService({
    db,
    repo: new OperatorRepository(db),
    audit: new AuditService(new AuditRepository(db)),
  });
  const tripJob = startTripGenerationJob(operatorService, app.log);

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'Shutting down API server');
    tripJob.stop();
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
