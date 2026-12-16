# Bus Booking Platform

Multi-tenant bus seat booking and live tracking platform for local private bus operators in India.

## Repository Layout

- `apps/api` — Fastify + TypeScript + Kysely backend API
- `apps/web` — React + Vite mobile-first PWA
- `packages/shared` — Shared types, Zod schemas, and platform constants
- `db/migrations` — Versioned, reversible PostgreSQL SQL migrations
- `docs` — Working rules (`rules.md`), system design (`architecture.md`), build playbook (`build-playbook.md`), decisions (`decisions.md`), and progress (`PROGRESS.md`)

## Local Setup (from a clean clone)

### Prerequisites

- Node.js 22+ LTS (tested with Node 24)
- `pnpm` 10+
- Docker (or a local PostgreSQL 16+ instance)

### 1. Install dependencies

```bash
pnpm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env` and fill in values (keep Razorpay in test mode only):

```bash
cp .env.example .env
```

### 3. Start PostgreSQL

Using Docker:

```bash
docker compose up -d
```

Wait until Postgres is healthy (`docker compose ps`).

_(If running PostgreSQL locally without Docker, create a database matching `DATABASE_URL` in `.env`.)_

### 4. Run database migrations

```bash
pnpm db:migrate
```

Useful migration commands:

- `pnpm db:migrate` — apply pending migrations
- `pnpm db:rollback` — roll back the most recent migration
- `pnpm db:reset` — roll back all migrations and re-apply from scratch

### 5. Build shared packages and run dev servers

```bash
pnpm --filter @bus-booking/shared build
pnpm dev
```

- API runs at `http://localhost:3000` (`GET /health` checks database connectivity)
- Web PWA runs at `http://localhost:5173`

### 6. Run verification checks

```bash
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm test:integration
```

### 7. Operations, Hardening & Runbooks

- Production Docker stack: [Dockerfile.api](file:///c:/Users/dell/Desktop/Projects/bus_booking/Dockerfile.api), [Dockerfile.web](file:///c:/Users/dell/Desktop/Projects/bus_booking/Dockerfile.web), [docker-compose.prod.yml](file:///c:/Users/dell/Desktop/Projects/bus_booking/docker-compose.prod.yml)
- Integrity check CLI: `pnpm --filter @bus-booking/api exec tsx src/scripts/integrity-audit.ts`
- Benchmarks: `pnpm --filter @bus-booking/api exec tsx src/scripts/perf-bench.ts` & `tracking-load-bench.ts`
- Driver GPS simulator: `pnpm --filter @bus-booking/api exec tsx src/scripts/simulate-driver.ts`
- Runbooks:
  - [Deployment](file:///c:/Users/dell/Desktop/Projects/bus_booking/docs/runbooks/deployment.md)
  - [Backup & Restore](file:///c:/Users/dell/Desktop/Projects/bus_booking/docs/runbooks/backup-restore.md)
  - [Observability & Alerts](file:///c:/Users/dell/Desktop/Projects/bus_booking/docs/runbooks/observability.md)
  - [First-Operator Pilot Checklist](file:///c:/Users/dell/Desktop/Projects/bus_booking/docs/runbooks/pilot-checklist.md)
  - [Performance Benchmarks](file:///c:/Users/dell/Desktop/Projects/bus_booking/docs/performance.md)
