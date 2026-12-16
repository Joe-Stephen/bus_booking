# Deployment Runbook (Dockerized Node + React + Postgres)

Per [decisions.md](../decisions.md) (#10), the production target is Dockerized Node API + React/Nginx PWA + PostgreSQL (VPS / Fly.io / Railway / Lightsail).

## Environment Matrix

| Variable Category      | Development (`.env`)             | Staging (`.env.staging.example`)            | Production (Host `.env` / Secret Manager)   |
| ---------------------- | -------------------------------- | ------------------------------------------- | ------------------------------------------- |
| `NODE_ENV`             | `development`                    | `production`                                | `production`                                |
| `APP_BASE_URL`         | `http://localhost:5173`          | `https://staging.example-bus.in`            | `https://book.example-bus.in`               |
| `DATABASE_POOL_MAX`    | `10`                             | `15`                                        | `20` (sized to Postgres `max_connections`)  |
| `SMS_PROVIDER`         | `console` (logs OTP in dev only) | `twilio` (real DLT templates)               | `twilio`                                    |
| `RAZORPAY_KEY_ID`      | `rzp_test_*`                     | `rzp_test_*`                                | `rzp_live_*` **only after human sign-off**  |
| `COOKIE Secure` flag   | `false` (HTTP localhost)         | `true` (enforced via `NODE_ENV=production`) | `true` (enforced via `NODE_ENV=production`) |
| `Strict-Transport-Sec` | off                              | enabled (`max-age=31536000`)                | enabled (`max-age=31536000`)                |

## Zero-Secrets Image & Migrate-on-Deploy Strategy

1. `.dockerignore` excludes `.env`, `.env.*`, `.git`, `.pgdata*`, `node_modules`, and `dist`. Neither `Dockerfile.api` nor `Dockerfile.web` bakes secrets or `.env` files into image layers.
2. `Dockerfile.api` compiles `@bus-booking/shared`, `@bus-booking/db`, and `@bus-booking/api`, runs under unprivileged user `node`, and starts with:
   ```sh
   node db/dist/migrate.js up && node apps/api/dist/server.js
   ```
   Because SQL migrations are tracked idempotently in `schema_migrations`, migrations apply automatically before Fastify binds `:3000`.
3. `Dockerfile.web` serves the static Vite PWA build via `nginx:1.27-alpine` with [infra/nginx.conf](../../infra/nginx.conf), proxying `/api/*` and `/socket.io/*` (`Upgrade`/`Connection` WebSocket headers) to `api:3000`.
4. **TLS Termination:** Place Caddy, Nginx TLS, or a managed cloud load balancer in front of `web:80` so HTTPS terminates before traffic hits containers (required for Web Push, geolocation PWA WakeLock, and `Secure` cookies).

## Bring-Up Commands

```bash
# 1. Populate secrets from .env.staging.example -> .env
# 2. Build & start Postgres + API (runs migrations) + Web
docker compose -f docker-compose.prod.yml up -d --build
# 3. Verify readiness
curl -fsS http://127.0.0.1:3000/ready
```
