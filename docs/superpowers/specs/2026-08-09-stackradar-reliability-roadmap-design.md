# StackRadar Reliability-First Roadmap — Design

**Date:** 2026-08-09
**Status:** Approved (brainstorming)
**Owner:** richypati/stackradar

## Summary

StackRadar is a working B2B micro-intelligence SaaS (tech-stack fingerprinting, est. monthly spend, security grades, batch CSV export, visitor radar, competitor alerts, SVG trust badges, Stripe checkout, SEO report pages). It ships with CI, unit tests, a 10-stage Puppeteer E2E suite, tags and releases.

The product works, but a review found structural and honesty gaps. This roadmap makes the product **reliable first**, then **correct**, then **growth-ready**, delivered in three staged phases.

## Problems identified (from product review)

1. **Dead production URL** — `public/radar.js`, `docs.html` snippets, embed examples, and README point to `hopeful-chandrasekhar.vercel.app`; the real deployment is elsewhere.
2. **Stripe broken in production** — no `STRIPE_SECRET_KEY` on the live host, so paid checkout returns 500; only free tier works.
3. **SQLite is ephemeral on Vercel serverless** (`/tmp`) — visitor logs, alerts, keys, and cache vanish on cold start. Core features (radar, alerts, caching) cannot persist.
4. **Background daemons never run in production** — `lib/monitor.js` and `scripts/prod_cron.js` (cache warm, DB maintenance) cannot run on Vercel serverless.
5. **Fake "Decision-Maker Contact Finder"** — `contact_emails` are generated guesses (`cto@domain.com`), not real lookups. Misleading value prop.
6. **README/CHANGELOG are inaccurate** — claims "50+ tech signatures" but only 37 exist; stale version badge; references the dead URL.
7. **Broken legacy script** — `scripts/e2e_test.js` uses `require('puppeteer')`, which crashes on Puppeteer v25 (ESM-only); superseded by `scripts/full_e2e_suite.js`.

## Design decisions (approved)

- **Deployment:** Migrate the API to **Render** as a single web service with persistent disk (`render.yaml` already present, disk mount included). Frontend stays served by the same Express static server. Vercel reserved for marketing pages only, if ever needed.

> **⚠️ DECISION (2026-08-10): PHASE 1 BLOCKED ON COST — STAYING ON VERCEL (FREE).**
> Render's persistent disk requires a paid instance (~$7/mo per service; this blueprint needs the web service + maintenance worker ≈ $14/mo). The free Render tier provides no persistent disk and spins down after idle, defeating Phase 1's purpose. The owner decided to **stay on the free Vercel deployment** (master-2-liard.vercel.app) for now. Phase 1 implementation (blueprint, worker, cron) is committed and ready; it can be activated by deploying to Render when paid hosting is acceptable. Vercel remains ephemeral: radar/alerts/keys/cache do NOT persist across cold starts, and no background maintenance daemons run.
- **Contact finder:** **Remove** it from code, UI, batch CSV, report pages, and docs. Replace the value prop with "tech stack + spend + security grade."
- **Sequencing:** Reliability-first, staged. Each phase is independently releasable and versioned.

---

## Phase 1 — Reliability & Infrastructure

**Goal:** The product runs on persistent infrastructure where every existing feature actually works and survives restarts.

- Migrate the Node + SQLite API to Render web service (existing `render.yaml`), disk mounted at `/var/data`.
- `lib/monitor.js` (30 min) and `scripts/prod_cron.js` (60 min) run as Render Cron Jobs, keeping domain cache warm and DB healthy.
- SQLite DB stored on persistent disk → radar, alerts, keys, and cache persist across restarts.
- Set Stripe env vars on Render (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, payment links) → paid checkout works.
- E2E suite targets the real production URL via the existing `E2E_BASE_URL` env override (default remains local); CI adds a smoke job that runs the suite against the live deployment after deploy.
- **Exit criteria:** fresh cold start → all 10 E2E stages pass against production; radar + alerts + cache survive a restart; paid Stripe checkout returns a session URL.

## Phase 2 — Correctness

**Goal:** Nothing shipped is broken or misleading.

> **Scope note (2026-08-10):** After the Cloudflare migration (v6.0.0), Phase 2 targets the Workers codebase (`workers/`), not the retired Express files. The Express `lib/prober.js`, `lib/db.js`, `server.js`, and `public/` are superseded; the canonical code lives in `workers/src/lib/` and `workers/public/`. The `workers.dev` deployment URL is `https://stackradar.stackradarapp.workers.dev`.

- Remove the fake `contact_emails` generation from `workers/src/lib/prober.ts` (roles like `cto@domain.com` are guesses); strip the Decision-Maker Contact Finder card from `workers/public/index.html` and the `contactsHTML` rendering from `workers/public/app.js`. Replace the value prop with "tech stack + spend + security grade."
- Remove `contact_emails` references in any tests and the `contact_emails` type field in `prober.ts`.
- Update dead URLs: already done in `workers/public/` (radar.js tracker, docs snippets, popup) to point at the workers.dev URL. Confirm zero remaining `vercel.app`/`master-2-liard` references in `workers/`.
- Fix README/CHANGELOG: accurate signature count (38, or expand — see Phase 3), correct version badge, updated value props (no "contact finder"), reflect Cloudflare deployment.
- Delete `scripts/e2e_test.js` (broken `require('puppeteer')`, superseded by `full_e2e_suite.js`); keep only `full_e2e_suite.js`.
- Confirm the repo-root unit tests (`test/app.test.js`) don't reference removed fields (they don't test prober's contacts).
- **Exit criteria:** no references to `contact_emails` or the dead URLs in code/docs; repo `npm test` + `workers npm test` green; E2E (10/10) green against the live workers.dev deployment; radar feed shows live identified traffic in production.

## Phase 3 — Growth

**Goal:** Build on the reliable foundation to strengthen adoption and retention.

- **Real competitor alerting** — detect tech added/removed between scans and dispatch alerts via email/webhook (reuse `alerts/track` + `webhooks/trigger`; add diffing + dispatch).
- **Public badge gallery + embed marketplace** — browse SVG badges, copy one-click embed snippets (drives organic adoption).
- **Live API status & quota dashboard** — per-key usage, request logs, latency trends, webhook delivery status in the dev portal (data already in SQLite).
- **Signature catalog expansion** — grow 37 → 50+ real signatures (CDNs, auth, CMS, AI tooling) to make the "50+" claim true.
- **SEO report polish** — richer structured data and consistent sitemap/feed after migration.
- **Optional v-next** — webhook replay/retry, team/multi-key management, Stripe usage metering.

**Exit criteria:** competitor alerts fire on real stack changes; badge gallery is linkable/embeddable; dev portal surfaces live usage + latency; signature catalog ≥ 50; docs and marketing copy match reality.

---

## Non-goals

- No full rewrite or stack change (no Postgres migration, no framework rewrite) in this roadmap.
- No real email enrichment service integration (contact finder is removed, not outsourced).
- No multi-tenant/team billing in Phases 1–2.

## Testing strategy

- Unit tests (`test/app.test.js`) cover SSRF, normalization, signatures, XSS.
- E2E (`scripts/full_e2e_suite.js`) covers all 10 stages with zero console/JS errors.
- After each phase: full `npm test`, tag + release, deploy from tag, run E2E against production.
- Manual verification: cold start persistence check, paid checkout smoke test, radar feed live-data check.

## Release plan

Each phase ships as its own versioned release:
- Phase 1 → v5.0.0 (reliability)
- Phase 2 → v5.1.0 (correctness)
- Phase 3 → v5.2.0 (growth)

Process per release: `npm test` → commit → tag → GitHub release → deploy from tag → E2E against live deployment.
