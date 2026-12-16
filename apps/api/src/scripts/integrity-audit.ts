import { loadEnv } from '../config/env.js';
import { createDb } from '../db/database.js';
import { IntegrityService } from '../modules/integrity/service.js';

async function main(): Promise<void> {
  const env = loadEnv();
  const { db, pool } = createDb(env.DATABASE_URL, env.DATABASE_POOL_MAX);
  try {
    const service = new IntegrityService({ db });
    const report = await service.runAudit();
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (!report.clean) {
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

void main();
