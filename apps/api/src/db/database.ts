import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';

export interface Database {
  schema_migrations: {
    version: string;
    applied_at: Date;
  };
}

export interface DbConnection {
  db: Kysely<Database>;
  pool: Pool;
}

export function createDb(databaseUrl: string): DbConnection {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,
  });
  const db = new Kysely<Database>({
    dialect: new PostgresDialect({ pool }),
  });
  return { db, pool };
}

export async function checkDbHealth(pool: Pool): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
