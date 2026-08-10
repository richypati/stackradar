# StackRadar Cloudflare Migration — Design

**Date:** 2026-08-10
**Status:** Approved (brainstorming)
**Owner:** richypati/stackradar

## Summary

Migrate StackRadar's backend from the Express + `better-sqlite3` + Vercel serverless stack to **Cloudflare Workers + D1 + Cron Triggers** — a fully free, persistent stack. This delivers the Phase 1 reliability goal (data surviving cold starts) without the ~$14/mo Render cost, by rewriting only the server layer while carrying the frontend, signature catalog, SEO templates, and SQL schema over almost unchanged.

## Why Cloudflare (decision record)

- **All-free stack:** Workers (100k req/day), D1 (5 GB SQLite, 5M rows read/day), Cron Triggers, Static Assets — no card required.
- **Persistent SQLite:** D1 survives cold starts → radar, alerts, API keys, and domain cache finally persist (Phase 1 goal, now free).
- **Scheduling:** Cron Triggers support our exact cadence (`*/30 * * * *`, `0 * * * *`).
- **Trade-off:** the server layer must be rewritten (Express/better-sqlite3/`https.get`/`setInterval` don't run on Workers). Frontend and schema carry over.

Alternatives rejected: Render (paid ~$14/mo for persistent disk), Vercel + Turso (persistence free but maintenance limited to ~daily cron on Hobby), Supabase/Neon (Postgres rewrite).

## Design decisions (approved)

1. **Worker framework:** Hono or raw `fetch` — decided during build (routes port with familiar patterns either way). Flagged open-by-design; does not affect the data contracts or module layout.
2. **Scope:** full parity — all 12 API routes, batch, radar, alerts, webhooks, checkout, badge, SEO report pages, static frontend.
3. **Maintenance:** both daemons port as Cron Triggers (`*/30` cache maintenance, `0 *` prod-cron/batch).
4. **Persistence caveat accepted:** D1 is globally replicated with eventual consistency; fine for this workload.

---

## Section 1 — Architecture

A Workers project (`wrangler.toml`) with three bound resources:

- **Worker** — the API + app, using Workers native `fetch()` for probing.
- **D1 database** — SQLite; the existing schema and queries port with an async driver (same `CREATE TABLE` / SQL).
- **Cron Triggers** — `*/30 * * * *` (cache maintenance) and `0 * * * *` (batch pre-index) hitting a `scheduled()` handler replacing `monitor.js` / `prod_cron.js`.

Static assets (`public/`) serve via Workers Static Assets — frontend unchanged. Data model keeps the exact 5 tables (api_keys, domain_cache, request_logs, visitor_logs, tracked_domains). `resolveDbPath()` and Render-specific DB-path code are removed — D1 is bound via `env.DB`, not a path.

## Section 2 — Modules & file layout

```
workers/                        (new Cloudflare project)
  src/
    index.ts                    Worker entry (fetch + scheduled handlers)
    routes.ts                   API route wiring (Hono or raw fetch)
    lib/
      db.ts                     D1 data layer (ports lib/db.js, async)
      prober.ts                 ports lib/prober.js → Workers fetch()
      seo.ts                    ports lib/seo.js (badge, report HTML, sitemap/robots/feed)
      signatures.ts             ports lib/signatures.js unchanged
      payments.ts               ports lib/payments.js → fetch() to Stripe
      maintenance.ts            ports monitor + prod-cron logic for scheduled()
  schema.sql                    D1 schema (5 tables, from lib/db.js)
  wrangler.toml                 Worker + D1 binding + cron triggers + static assets
  public/                       copied from repo public/ (static assets)
  package.json
  test/                         unit tests ported + new D1 tests
```

**Porting rules:**
- `lib/db.js`, `lib/prober.js`, `lib/seo.js`, `lib/signatures.js`, `lib/payments.js` port **file-for-file** with functions/contracts intact — only runtime calls change (sync better-sqlite3 → async D1; `https.get` → `fetch`; `setInterval` → `scheduled()`).
- `lib/monitor.js`, `scripts/prod_cron.js`, `scripts/maintenance_worker.js`, `render.yaml`, `Dockerfile`, `vercel.json` are **retired** (superseded by cron triggers).
- `public/` + `lib/signatures.js` move **unchanged**.

## Section 3 — API parity & data layer

All 12 existing routes port with identical contracts (same paths, JSON shapes — the frontend `app.js` and E2E suite keep working):

| Route | Port |
|---|---|
| `POST /api/v1/analyze` | Worker handler → D1 cache check → prober `fetch()` |
| `POST /api/v1/batch/analyze` | same, loop up to 50 |
| `POST /api/v1/keys/generate`, `GET /api/v1/keys/verify` | D1 api_keys |
| `GET /api/v1/badge/:domain.svg` | seo badge (unchanged) |
| `POST /api/v1/visitor/identify`, `GET /api/v1/visitor/feed` | D1 visitor_logs |
| `POST /api/v1/alerts/track`, `GET /api/v1/alerts/list` | D1 tracked_domains |
| `POST /api/v1/webhooks/trigger` | `fetch()` dispatch |
| `POST /api/v1/checkout/session`, `POST /api/webhooks/checkout` | `fetch()` to Stripe |
| `GET /api/v1/system/stats` | D1 aggregates |
| `GET /report/:domain`, `/sitemap.xml`, `/robots.txt`, `/feed.xml` | seo generators |
| `GET /favicon.ico` → `/favicon.svg` | static redirect |

**D1 specifics:**
- All `db.ts` functions become `async`, returning D1 result objects (`results`, `meta`) — SQL stays identical.
- Quota/rate-limit logic (`authenticateApiKey`, X-RateLimit headers) ports as-is; Workers rate limiting can supplement.
- D1 bound via `env.DB` (no file path, no `resolveDbPath`).
- **Persistence caveat:** D1 is global/edge-replicated with eventual consistency — fine for this workload; cache and radar/alerts/keys finally survive cold starts.

## Section 4 — Cron triggers & maintenance

- Worker gets a `scheduled(controller, env, ctx)` handler (replaces `setInterval`), wired in `wrangler.toml`:
  ```toml
  [triggers]
  crons = ["*/30 * * * *", "0 * * * *"]
  ```
- `*/30 * * * *` → cache maintenance: purge expired `domain_cache`, warm top 5 popular domains (ports `lib/monitor.js` logic).
- `0 * * * *` → prod cron: full maintenance + batch pre-index of the 65 seed domains (ports `scripts/prod_cron.js` + `batch_scan_top1000.js`).
- Each run is an async job against D1 + `fetch()` — no long-lived process needed; Cloudflare schedules globally and free.
- **Trade-off:** each cron run is stateless and time-boxed (Workers CPU limits); a full 65-domain batch may need chunking across runs — capped/queued in `maintenance.ts`.

## Section 5 — Deployment, secrets & verification

**Tooling & account:**
- `wrangler` CLI (`npx`) for local dev (`wrangler dev`), D1 migrations (`wrangler d1 migrations apply`), deploy (`wrangler deploy`).
- Cloudflare account created at deploy time (Workers Free plan, no card). Plan includes account-setup steps.
- `wrangler.toml` `[vars]` for non-secret config; secrets (Stripe keys) via `wrangler secret put` — never committed.

**Stripe:** `STRIPE_SECRET_KEY`, webhook secret, payment links as Worker secrets; `lib/payments.ts` calls Stripe via `fetch()`. Paid checkout works once keys set.

**Custom domain (optional):** Workers supports custom domains / `workers.dev` subdomain; docs/embed URLs (currently hardcoded to the old Vercel URL) update to the new `*.workers.dev` URL.

**Verification & release:**
- Port unit tests + the 10-stage Puppeteer E2E suite to target the deployed Worker URL (suite already supports `E2E_BASE_URL`).
- Release flow stays tag-first: `npm test` → tag (`v6.0.0`) → GitHub release → `wrangler deploy` from the tag → E2E smoke against production.
- CI (`ci.yml`): test on Node 18/20 + a smoke job running the E2E suite against the `workers.dev` URL.

---

## Non-goals

- No Postgres rewrite (D1 is SQLite — the schema carries over).
- No UI changes — the frontend moves unchanged.
- No change to the data contracts consumed by `app.js` and the E2E suite.

## Testing strategy

- Unit tests ported (`signatures`, `seo` escaping, domain safety/normalization) + new D1 integration tests for `db.ts`.
- Local: `wrangler dev` with a local D1; `wrangler d1 migrations apply` for schema.
- E2E: the existing 10-stage Puppeteer suite run against the deployed Worker via `E2E_BASE_URL`.
- Post-deploy: run `production-smoke` workflow against the `workers.dev` URL.

## Release plan

- v6.0.0: Cloudflare migration (full parity).
- Process per release: `npm test` → commit → tag → GitHub release → `wrangler deploy` from tag → E2E against live deployment.
