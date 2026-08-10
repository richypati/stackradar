# StackRadar Phase 3 — Growth Design

**Date:** 2026-08-10
**Status:** Approved (brainstorming)
**Owner:** richypati/stackradar

## Summary

Phase 3 (Growth) builds five independent features on the reliable Cloudflare Workers + D1 foundation: signature catalog expansion, real competitor alerting, a public badge gallery, a live API status dashboard, and SEO report polish. Each is independently shippable and tested, deployed on the free Cloudflare stack at `https://stackradar.stackradarapp.workers.dev`.

## Design decisions (approved)

1. **Order:** signatures → alerting → badge gallery → dashboard → SEO.
2. **Scope:** all five sub-projects ship in this phase (each its own spec→plan→review cycle), released as v6.2.0.
3. **Stack:** Cloudflare Workers + D1 + Cron Triggers + Static Assets (unchanged from v6.1.0).

---

## Section 1 — Signature catalog expansion (36 → 50+)

Add 15+ new real signature entries to `workers/src/lib/signatures.ts` to grow the catalog from 36 to 50+:

- **CDNs/security:** Akamai, Imperva, Sucuri, jsDelivr, Bunny.
- **Auth/identity:** Okta, Keycloak, Amazon Cognito.
- **CMS:** Drupal, Docusaurus, Sanity, Contentful.
- **AI tooling:** OpenAI, Anthropic, LangChain, Vercel AI SDK.
- **Monitoring:** Grafana, Kibana.
- **Payments:** Adyen, PayPal.

Each entry follows the existing shape `{ name, category, icon, confidence, estimated_cost, htmlPatterns, headers }`.

- Update tests: verify catalog ≥ 50; `matchSignatures` detects a new signature (e.g., a PayPal/OpenAI pattern).
- Update README/CHANGELOG claims from 36 → 50+, and the `workers/public/index.html` "36 TECH SIGNATURES" badge.
- **Exit:** `matchSignatures` detects ≥ 50 distinct technologies; docs/badge say 50+.

## Section 2 — Real competitor alerting

- **Diffing mechanism:** store each tracked domain's detected stack on scan. Add a `stack_snapshot TEXT` column to `tracked_domains` (the JSON array of detected tech names at last scan) and a `stack_changes` table (id, user_email, domain, added TEXT, removed TEXT, created_at) for the alert history.
- **Comparison:** on each scan of a tracked domain, diff current `tech_stack` names against the stored one → **added** (new techs) and **removed** (gone techs). If non-empty, record a `stack_changes` row.
- **Dispatch:** reuse the `webhooks/trigger` delivery path — on change, `fetch()` the configured webhook URL with `{ event: "stackradar.stack_changed", data: { domain, added, removed, timestamp } }` (fire-and-forget via `ctx.waitUntil`).
- **Trigger:** the existing `0 * * * *` cron (`runProdCron`) re-scans tracked domains and fires alerts — no new infra.
- **API additions:** `alerts/track` records the initial stack snapshot; `alerts/list` returns tracked domains; a new `GET /api/v1/alerts/changes` endpoint returns `stack_changes` history; an internal `alerts/diff` helper does the comparison (not exposed).
- **Tests:** unit test the diff logic (added/removed detection) + a D1 test that a tracked domain's change produces a `stack_changes` row.
- **Exit:** a tracked domain that changes stack generates an alert payload via cron re-scan.

## Section 3 — Public badge gallery + embed marketplace

- **New page `/badges.html`** in `workers/public/` — a browsable gallery of popular domains' SVG trust badges.
- **Data:** server-side, fetch live badges from `/api/v1/badge/:domain.svg` (existing endpoint) for a curated set of domains (reuse `POPULAR_DOMAINS` + seed domains).
- **Embed snippets:** each badge card shows the badge image plus a copy-to-clipboard HTML embed snippet pointing at `https://stackradar.stackradarapp.workers.dev/report/<domain>` and `/api/v1/badge/<domain>.svg`, with a "Copy embed code" button (reuse toast/copy patterns from `app.js`).
- **Custom domain input:** a small form where a visitor types any domain and gets their own ready-to-paste badge embed.
- **Nav/footer links:** add "Badges" to the navbar + footer on all pages.
- **Exit:** `/badges.html` is linkable from the nav, renders live badges, and the copy-embed flow works (E2E verifiable).

## Section 4 — Live API status & quota dashboard

- **New backend endpoints** (data already in D1):
  - `GET /api/v1/system/usage` — per-key usage table (`api_keys` + `request_logs`): key, tier, current_usage, quota, % used.
  - `GET /api/v1/system/requests` — recent request log entries (domain, api_key, response_time_ms, status_code, created_at), capped at ~50.
  - `GET /api/v1/system/latency` — latency trend (avg over recent windows, from `request_logs`).
- **Dashboard enhancements** (`workers/public/dashboard.html` + `app.js`):
  - Replace hardcoded `1,420 / 100,000 (Pro)` and `38 ms` placeholders with live values.
  - Add "Recent API Requests" and "Key Usage" tables fed by the new endpoints.
  - Add a "Webhook Delivery Status" card — add a `webhook_logs` table (id, domain, webhook_url, status, created_at) + migration; log success/failure in `webhooks/trigger` (currently fire-and-forgets with `.catch(() => {})`).
- **Schema change:** add `webhook_logs` table + migration.
- **Tests:** endpoint unit tests (usage/requests/latency shapes) + webhook logging test.
- **Exit:** dashboard shows live quota/usage/latency/request data; webhook delivery status tracked.

## Section 5 — SEO report polish

- **Structured data upgrade:** enrich the JSON-LD in `generateReportHTML` (`workers/src/lib/seo.ts`) — add `datePublished`/`dateModified`, `author` (StackRadar), `mainEntityOfPage`, `about` with the detected tech stack, and `publisher` (Organization + logo).
- **Sitemap consistency:** `generateSitemapXML` uses the real deployment origin (`request.url` origin) so URLs are correct post-migration; include popular/report pages.
- **Feed consistency:** `generateRSSXML` — same origin fix; item entries match the report-page set.
- **Report page polish:** add an Open Graph image (the SVG badge) and `twitter:card` meta to the report template.
- **Tests:** verify the generated report HTML includes the new structured-data fields; sitemap/feed use the provided base URL.
- **Exit:** report pages carry rich structured data; sitemap/feed URLs resolve correctly on the workers.dev deployment.

---

## Non-goals (this phase)

- No real email enrichment (contact finder stays removed).
- No multi-tenant/team billing.
- Optional v-next (webhook replay/retry, team/multi-key, Stripe usage metering) is deferred.

## Testing strategy

- Unit tests for: signature count ≥ 50 + new-signature detection; alert diffing (added/removed); new endpoint shapes; webhook logging; structured-data presence; sitemap/feed origin.
- E2E (10-stage `full_e2e_suite.js`) stays green against the live deployment.
- After each sub-project: `workers npm test` green, then commit.

## Schema migrations (this phase)

- Add `stack_snapshot TEXT` column to `tracked_domains`; create `stack_changes` table.
- Create `webhook_logs` table.
- Each is a new migration file under `workers/migrations/` (e.g. `0001_phase3_growth.sql`) applied via `wrangler d1 migrations apply` at deploy.

## Release plan

- All five sub-projects ship as **v6.2.0** (growth): `npm test` → commit → tag → GitHub release → `wrangler deploy` from tag → E2E against the live deployment.
