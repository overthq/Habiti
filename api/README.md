# Habiti API

This package contains the code for the API that powers Habiti. It consists of all API routes, database and cache bindings, as well storage and file upload functions.

## Installation and Setup

From the root directory, run the following commands:

```sh
bun i --cwd api
bun start-redis # Only necessary if Redis isn't running in the background.
bun dev:api
```

## Scheduled jobs

`src/scripts/jobs.ts` runs each job, and `render.yaml` at the repository root runs it on Render on the schedule it lists. Sentry Crons alerts when a run is missed or fails. Run one by hand from `api/` with `bun run job <name>`.

- `replay-webhooks`, every minute: retries Paystack deliveries that were stored but never finished, from 2 minutes after they arrive, backing off up to an hour, for 6 attempts. A delivery that fails its last attempt is reported to Sentry. It also asks Paystack again for refunds it did not accept. `--force` retries every unfinished delivery, including exhausted ones.
- `expire-pending-payments`, every 5 minutes: cancels orders still unpaid after 35 minutes, restores their stock and tells the shopper.
- `reconcile-payouts`, every 10 minutes: asks Paystack about payouts still `Processing` after 10 minutes and settles or fails them to match. One still unresolved after 24 hours is reported to Sentry; check it on the Paystack dashboard, then resolve it from the admin panel.
- `complete-stale-pickups`, hourly: completes orders left ready for pickup for 5 days, which makes the store's money available.
- `prune`, daily at 01:00 UTC: deletes expired and long-revoked sessions and refresh tokens, and guests idle for 60 days who never ordered or held credit.

`bun run repair-store-balances [--write-off]` is run by hand: it reports negative store balances and, with the flag, writes them off.

## Tracing

`src/config/telemetry.ts` registers an OpenTelemetry tracer provider at startup. Each request gets a server span (continuing an inbound W3C `traceparent`), and `tracer.startSpan` and `instrument` add child spans. The request's `traceId` on log lines and the response `traceparent` come from that span.

Spans export over OTLP/HTTP to `OTEL_EXPORTER_OTLP_ENDPOINT` when it is set, otherwise to Sentry when `SENTRY_DSN` is set. With neither, they are dropped. Sampling is 10% in production and 100% elsewhere. Sentry handles error reporting and attaches errors to the active span; it does not run its own tracing.

When `SENTRY_DSN` is set, Pino lines at `info` and above (after `LOG_LEVEL` filtering) are also sent to Sentry Logs, with their structured fields as attributes and the active span's trace id. Stdout logging is unchanged.
