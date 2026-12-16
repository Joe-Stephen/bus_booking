# Phase 0 Plan — Project Setup and Tooling

## Goal

Set up a clean, strictly-typed TypeScript monorepo with PostgreSQL, migration tooling, config validation, minimal Fastify API (`GET /health`), minimal React + Vite PWA shell, linting, formatting, unit/integration tests, CI workflow, and local setup documentation.

## Workspace Layout

- `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `eslint.config.mjs`, `.prettierrc`, `.gitignore`, `.env.example`, `docker-compose.yml`, `README.md`
- `/packages/shared`: `@bus-booking/shared` — shared types, Zod helpers/enums, constants (`DEFAULT_HOLD_MINUTES = 5`, `DEFAULT_COMMISSION_BPS = 1000`, `DEFAULT_MIN_FARE_PAISE = 10000`, etc.)
- `/apps/api`: `@bus-booking/api` — Fastify + Zod + Kysely + `pg` API server, env config validation, structured Pino JSON logger with request IDs, `GET /health`
- `/apps/web`: `@bus-booking/web` — React + Vite mobile-first PWA shell (`manifest.webmanifest`, `sw.js` placeholder, basic App shell)
- `/db/migrations`: paired reversible SQL migrations (`0001_init.up.sql`, `0001_init.down.sql`) + migration runner script (`db/migrate.ts`) supporting `db:migrate`, `db:rollback`, `db:reset`
- `/.github/workflows/ci.yml`: CI pipeline running `lint`, `typecheck`, `test`, `test:integration` against a PostgreSQL service

## Key Technical Choices (within CP0 decisions)

- **Package manager:** `pnpm` workspaces (`pnpm-workspace.yaml`).
- **Env loading:** Node 24 built-in `process.loadEnvFile` (if `.env` exists) + Zod schema validation (`apps/api/src/config/env.ts`) failing fast on missing/invalid required variables.
- **Migrations:** Custom lightweight TypeScript runner (`db/migrate.ts`) using `pg` and `schema_migrations` table, executing `*.up.sql` / `*.down.sql` transactionally.
- **Health endpoint:** `GET /health` queries `SELECT 1` via Kysely/pg pool; returns `200 { status: "ok", db: "up" }` when DB is reachable and `503 { status: "error", db: "down" }` when unreachable.
- **Logging:** Fastify's built-in Pino logger configured for structured JSON with `requestId` (`req.id`), `TZ=Asia/Kolkata` support, and redaction hooks for sensitive headers/fields.

## Risks & Mitigations

- **Local environment lacks Docker:** `docker-compose.yml` is provided for standard local/CI Postgres, and integration tests + local verification on this Windows host can use an isolated local PostgreSQL 19 cluster initialized via `initdb`/`pg_ctl` (or `DATABASE_URL` from `.env`). Document both in `README.md`.
- **Strict ESLint/TS rules:** Enable `strict: true`, `noUncheckedIndexedAccess: true`, `@typescript-eslint/no-explicit-any: "error"`, unused vars/imports errors from day one.

## Tests Planned

1. `apps/api`: config validation unit tests (missing required env vars fail fast; valid defaults including `HOLD_MINUTES=5`, `PLATFORM_DEFAULT_COMMISSION_BPS=1000`, `MIN_FARE_PAISE=10000` parse cleanly).
2. `apps/api`: health route unit/integration tests (DB up → 200; DB down/query failure → 503 without leaking raw error stack/details).
3. `apps/api`: integration test against real Postgres running migrations (`up` → `down` → `up`) and `GET /health`.
4. `packages/shared`: smoke unit test verifying exported constants/schemas.
5. `apps/web`: smoke test rendering the root `<App />` shell cleanly.
