# Observability & Alerting Runbook

## Health & Readiness Endpoints

- `GET /health` (public): Liveness probe (`200 { status: "ok", db: "up" }`, `503` if Postgres is unreachable).
- `GET /ready` (public): Readiness probe (`200 { status: "ready", db: "up", uptimeSeconds }`, `503` if Postgres is unreachable). Used by container healthchecks & load balancers before routing traffic.
- `GET /admin/metrics` (`super_admin` JWT only): Returns in-process telemetry snapshot:
  - `uptimeSeconds`, `httpRequestsTotal`, `httpErrors5xxTotal`, `rateLimitedTotal`
  - `webhookFailuresTotal`, `refundFailuresTotal`, `jobFailuresTotal`
  - `integrityIssuesLastCount`, `integrityLastCheckedAt`
  - `activeSocketConnections`, `activeTrackingViewers`
- `GET /admin/integrity` (`super_admin` JWT only): Runs on-demand `IntegrityService.runAudit()` across seats inventory, orphan holds, captured payment ledger entries, processed refund ledger entries, and failed webhooks.

## Structured Logging & Redaction

- Pino JSON logs include `reqId` (`x-request-id` echoed on every response).
- `req.headers.authorization`, `req.headers.cookie`, `req.headers["x-razorpay-signature"]`, `req.body.password`, and `req.body.admin.password` are redacted at logger serialization.
- Phone numbers (`maskPhone`) and ticket/QR tokens are masked or hashed before persistence/logging.

## Alert Rules (`ERROR_TRACKING_WEBHOOK_URL`)

When `ERROR_TRACKING_WEBHOOK_URL` is configured, `PlatformMetrics.notifyAlert()` fires a non-blocking POST webhook for every critical/warning condition:

| Alert Event               | Severity | Trigger Condition                                                  | Immediate Operator Action                                                     |
| ------------------------- | -------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `http.5xx`                | critical | Any unhandled server `500` error                                   | Inspect JSON logs by `requestId`; check Postgres health & external providers  |
| `payment.webhook_failure` | critical | `POST /payments/webhook/razorpay` throws (invalid sig or DB error) | Verify `RAZORPAY_WEBHOOK_SECRET`, check `webhook_events`, run reconciliation  |
| `refund.failure`          | warning  | Razorpay refund initiation fails and enters retry queue            | Check Razorpay balance / API status; monitor `retryPendingRefunds` 5m retries |
| `job.failure`             | critical | Background timer (`expire-holds`, `reconcile-and-integrity`, etc.) | Check DB lock/connectivity logs; run `integrity-audit` manually               |
| `integrity.mismatch`      | critical | Hourly/manual `IntegrityService.runAudit()` finds `issueCount > 0` | Inspect `/admin/integrity` breakdown; pause payouts until reconciled          |
