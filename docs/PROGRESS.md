# PROGRESS

## Current

- Phase: 2 - Operator setup (starting next)
- Branch: main (phase-1-foundation merged & tagged phase-1-done)
- Last updated: 2026-12-16
- Next action: Write /docs/plans/phase-2.md on branch phase-2-operator-setup

## Phase status

| Phase | Name                     | Status (TODO / IN_PROGRESS / DONE / BLOCKED) | Tag          | Gate evidence (commands + results)                                                                                                                                                                                                                        |
| ----- | ------------------------ | -------------------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | Setup and tooling        | DONE                                         | phase-0-done | `pnpm lint` PASS; `pnpm typecheck` PASS; `pnpm build` PASS; `pnpm test` PASS (shared 2/2, api 7/7, web 1/1); `pnpm db:migrate`/`rollback`/`reset` PASS; `pnpm test:integration` PASS (api 2/2 on Postgres 19); `curl http://127.0.0.1:3000/health` 200 OK |
| 1     | Foundation               | DONE                                         | phase-1-done | `pnpm lint` PASS; `pnpm typecheck` PASS; `pnpm build` PASS; `pnpm test` PASS (shared 3/3, api 16/16, web 1/1); `pnpm test:integration` PASS (5/5 on Postgres 19); curl walkthrough + DB hash check PASS                                                   |
| 2     | Operator setup           | TODO                                         |              |                                                                                                                                                                                                                                                           |
| 2     | Operator setup           | TODO                                         |              |                                                                                                                                                                                                                                                           |
| 3     | Booking and payment      | TODO                                         |              |                                                                                                                                                                                                                                                           |
| 4     | Cancellation and refunds | TODO                                         |              |                                                                                                                                                                                                                                                           |
| 5     | Appless QR booking       | TODO                                         |              |                                                                                                                                                                                                                                                           |
| 6     | Notifications            | TODO                                         |              |                                                                                                                                                                                                                                                           |
| 7     | Recurring booking        | TODO                                         |              |                                                                                                                                                                                                                                                           |
| 8     | Live tracking            | TODO                                         |              |                                                                                                                                                                                                                                                           |
| 9     | Payouts                  | TODO                                         |              |                                                                                                                                                                                                                                                           |
| 10    | Hardening and release    | TODO                                         |              |                                                                                                                                                                                                                                                           |

## Human checkpoints

| ID  | Status (PENDING / APPROVED) | Notes                                                                  |
| --- | --------------------------- | ---------------------------------------------------------------------- |
| CP0 | APPROVED                    | User approved CP0 decisions on 2026-12-16; logged in docs/decisions.md |

## UNVERIFIED items (need human or environment)

- `docker compose up -d` against port 5432 — run `docker compose up -d` on a clean host where port 5432 is free (on this machine Windows PostgreSQL 19 occupies 5432, so real Postgres verification ran against an isolated local Postgres 19 cluster on port 55432) — blocks gate? N

## TODO(human)

- None yet

## Known issues / tech debt

- None yet

## Session log

- 2026-12-16 — Completed CP0 kickoff with user, created docs/decisions.md and docs/PROGRESS.md, updated docs/architecture.md with CP0 overrides.
- 2026-12-16 — Completed Phase 0 monorepo setup (Fastify API, Vite/React PWA shell, shared package, SQL migration runner, CI workflow, unit & integration tests against Postgres 19), verified `/health`, merged to `main` and tagged `phase-0-done`.
- 2026-12-16 — Completed Phase 1 foundation (`0002_foundation_core`, OTP + staff auth with refresh rotation & reuse detection, RBAC matrix, super-admin operator creation, audit log, PII masking, Twilio + dev console SMS adapters, seed script), verified curl walkthrough & DB hashes, merged to `main` and tagged `phase-1-done`.
