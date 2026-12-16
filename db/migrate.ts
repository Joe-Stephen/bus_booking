import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbRoot = path.basename(__dirname) === 'dist' ? path.resolve(__dirname, '..') : __dirname;
export const DEFAULT_MIGRATIONS_DIR = path.join(dbRoot, 'migrations');

export interface MigrationPair {
  version: string;
  upPath: string;
  downPath: string;
}

function loadEnvIfPresent(): void {
  const candidates = [path.resolve(process.cwd(), '.env'), path.resolve(dbRoot, '..', '.env')];
  for (const envPath of candidates) {
    try {
      process.loadEnvFile(envPath);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }
}

export async function listMigrations(
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<MigrationPair[]> {
  const entries = await readdir(migrationsDir);
  const upFiles = entries.filter((name) => name.endsWith('.up.sql')).sort();

  return upFiles.map((upFile) => {
    const version = upFile.slice(0, -'.up.sql'.length);
    const downFile = `${version}.down.sql`;
    if (!entries.includes(downFile)) {
      throw new Error(`Missing down migration for version "${version}"`);
    }
    return {
      version,
      upPath: path.join(migrationsDir, upFile),
      downPath: path.join(migrationsDir, downFile),
    };
  });
}

async function ensureMigrationsTable(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
}

export async function migrateUp(
  pool: Pool,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<string[]> {
  await ensureMigrationsTable(pool);
  const migrations = await listMigrations(migrationsDir);
  const { rows } = await pool.query<{ version: string }>(
    'SELECT version FROM schema_migrations ORDER BY version ASC',
  );
  const applied = new Set(rows.map((r) => r.version));
  const newlyApplied: string[] = [];

  for (const migration of migrations) {
    if (applied.has(migration.version)) {
      continue;
    }
    const sql = await readFile(migration.upPath, 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [
        migration.version,
      ]);
      await client.query('COMMIT');
      newlyApplied.push(migration.version);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return newlyApplied;
}

export async function rollbackLast(
  pool: Pool,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<string | null> {
  await ensureMigrationsTable(pool);
  const { rows } = await pool.query<{ version: string }>(
    'SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1',
  );
  const latest = rows[0];
  if (!latest) {
    return null;
  }

  const migrations = await listMigrations(migrationsDir);
  const migration = migrations.find((m) => m.version === latest.version);
  if (!migration) {
    throw new Error(`Cannot rollback "${latest.version}": migration file not found`);
  }

  const sql = await readFile(migration.downPath, 'utf8');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('DELETE FROM schema_migrations WHERE version = $1', [migration.version]);
    await client.query('COMMIT');
    return migration.version;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function resetDatabase(
  pool: Pool,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<{ rolledBack: string[]; applied: string[] }> {
  const rolledBack: string[] = [];
  let version = await rollbackLast(pool, migrationsDir);
  while (version !== null) {
    rolledBack.push(version);
    version = await rollbackLast(pool, migrationsDir);
  }
  const applied = await migrateUp(pool, migrationsDir);
  return { rolledBack, applied };
}

async function main(): Promise<void> {
  loadEnvIfPresent();
  const command = process.argv[2];
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL environment variable is required to run migrations.');
    process.exitCode = 1;
    return;
  }

  const pool = new Pool({ connectionString: databaseUrl });
  try {
    if (command === 'up') {
      const applied = await migrateUp(pool);
      process.stdout.write(
        applied.length > 0
          ? `Applied migrations: ${applied.join(', ')}\n`
          : 'No pending migrations.\n',
      );
    } else if (command === 'down') {
      const rolledBack = await rollbackLast(pool);
      process.stdout.write(
        rolledBack ? `Rolled back migration: ${rolledBack}\n` : 'No migrations to rollback.\n',
      );
    } else if (command === 'reset') {
      const result = await resetDatabase(pool);
      process.stdout.write(
        `Reset complete. Rolled back: [${result.rolledBack.join(', ')}], Applied: [${result.applied.join(', ')}]\n`,
      );
    } else {
      console.error(`Unknown migration command "${command ?? ''}". Use: up | down | reset`);
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

const isEntrypoint =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  await main();
}
