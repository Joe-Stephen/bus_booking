import { loadDotEnvIfPresent } from './src/config/env.js';

loadDotEnvIfPresent();

if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

const targetUrl = process.env.DATABASE_URL ?? '';
let parsedHost = '';
try {
  parsedHost = new URL(targetUrl).hostname.toLowerCase();
} catch {
  // Let parseEnv handle invalid URL errors cleanly
}

const isLocalHost =
  parsedHost === '' ||
  parsedHost === 'localhost' ||
  parsedHost === '127.0.0.1' ||
  parsedHost === 'postgres';

if (!isLocalHost && process.env.ALLOW_REMOTE_TEST_DB !== 'true') {
  throw new Error(
    `Refusing to run destructive integration tests against remote host "${parsedHost}". Set TEST_DATABASE_URL to a local/test Postgres DB (or ALLOW_REMOTE_TEST_DB=true explicitly).`,
  );
}
