# 📜 StackRadar Changelog

All notable changes to the StackRadar Autonomous B2B SaaS platform are documented in this file.

---

## [v6.4.3] - 2026-08-13 (Report Page UI/UX)

### Changed
- **Redesigned the SEO report page** (`/report/:domain`): a hero with the domain + grade + SVG-badge link, a 4-stat key-stats band (latency, HTTP status, tech count, est. budget), a transparent "Estimated Monthly Spend" card (confidence pill + disclaimer + method), tech badges with confidence dots and per-tech cost chips, styled pass/warning/fail header-inspection checks, and a one-click **Copy** button on the curl snippet. Fully responsive.

---

## [v6.4.2] - 2026-08-12 (Frontend XSS Sweep)

### Security
- **Escaped all API/attacker-influenced data rendered into the DOM** across the older inline pages — `alerts.html` (tracked-domain rows), `batch.html` (domain/status/spend/grade/server header/tech list), `radar.html` (domain, page path, visitor IP, enrichment company), and `popup.html` (tech names). Every value is HTML-escaped (and report links URL-encoded), closing reflected/stored XSS vectors in the logged-in dashboard pages.

### Fixed
- Radar E2E stage now genuinely reloads the feed (was a no-op selector).

---

## [v6.4.1] - 2026-08-12 (Org UI, Visitor Identify Hardening)

### Added
- **Organizations & Team UI** in the developer dashboard: create org, activate, member invites with roles, and org-scoped key/member views (the v6.4.0 teams API is now usable in the browser).

### Security
- **`/api/v1/visitor/identify` hardened**: rate-limited (30/min), and enrichment only ever runs on a plausible, validated client IP (`CF-Connecting-IP` preferred on the Worker) — no spoofable/poisoned `visitor_logs.company`, no unbounded outbound lookups.
- **Stored-XSS fix**: dashboard toasts render via `textContent`; org/member/domain strings are always escaped.

### Fixed
- Org row event binding de-duplicated (Members/Keys toggle no longer double-fires); org path-id strictness aligned across runtimes; verify/resend copy and rate-limit UX corrected.

---

## [v6.4.0] - 2026-08-12 (Data Quality, Accounts Recovery & Teams)

### Added
- **Catalog precision overhaul**: tightened false-positive signatures (Tailwind/Bootstrap class-regexes, Nginx, ~30 prose-substring patterns) — accuracy-harness precision 21% → 100% (recall 100%); a scheduled `data-quality` CI job gates live precision ≥50% / recall ≥90%.
- **Email verification on signup** (hash-at-rest 24h tokens, login gated `EMAIL_NOT_VERIFIED`, OIDC auto-verify) with a rate-limited resend path.
- **Password reset** (1-hour expiring tokens, session revocation on reset, no-enumeration `forgot`).
- **Pluggable mailer** (console default with token redaction, Resend provider-ready) and `/verify.html` + `/reset.html` landing pages.
- **Teams**: organizations + memberships (owner/admin/member), org API (create/invite/list/activate/keys), and org-scoped API key generation.
- **Visitor company enrichment** (none/rdns/provider), honest no-fabrication PTR heuristic, with a "Company (best-effort)" feed column.
- **Stripe self-check** (`scripts/verify_stripe.js`) + operator activation guide for live billing.

### Security
- API keys already hashed at rest (v6.3.1); new: raw verification/reset tokens are never logged (console mailer redacts by default), and session users must be email-verified to generate API keys or use the free-tier checkout.

### Changed
- Key minting + checkout for session users require a verified email; legacy no-session key generation unchanged.
- `MAILER=console` logs redacted bodies unless `MAILER_SHOW_LINKS=1` (dev only).

---

## [v6.3.1] - 2026-08-12 (Security Hardening — Keys at Rest, Login Throttle)

### Security
- **API keys are now stored as SHA-256 hashes** (raw key returned only once at creation); `/api/v1/keys/verify` and the dashboard expose only a masked prefix. Legacy keys rotated in place.
- **Session cookie now carries the `Secure` flag** over HTTPS.
- **Login is rate-limited** (10 attempts/min per IP) to throttle password guessing.

### Added
- Login/signup UI (home-page modal + dashboard sign-out) so accounts are usable from the browser, not just the API.

---

## [v6.3.0] - 2026-08-12 (Product Hardening — Accounts, Honesty & Security)

### Added
- **Accounts & access control**: user signup/login/session auth (`/api/v1/auth/*`, HttpOnly cookies, scrypt/PBKDF2 hashing), per-account API key ownership with owner-only revoke, audit log (`GET /api/v1/auth/audit`), auth-gated developer dashboard (with Stripe-return exception), and config-driven OIDC SSO.
- **Per-owner data scoping**: visitor feeds, tracked domains, stack changes, and the admin dashboard endpoints now return only the authenticated key owner's data (sandbox key → demo owner).
- **Webhook signature verification** on `/api/webhooks/checkout` (Stripe + LemonSqueezy HMAC, fail-closed when any secret is configured) — key minting can no longer be spoofed.
- **Rate limiting** on key minting and webhooks (Worker D1 sliding window keyed on `CF-Connecting-IP`, Express `express-rate-limit`).
- **Privacy**: `/privacy.html`, GDPR/CCPA-aligned retention purge endpoint (`DELETE /api/v1/privacy/visitors`, clamped 90-day window), and opt-in consent on the visitor tracker embed.
- **Intelligence depth**: signature catalog expanded 56 → **311** (with `source`/`evidence` per entry, exact Express parity) and a network-gated accuracy harness (25 known-site fixtures, CI-skipped).
- **Integrations & export**: CSV export API (`/api/v1/export/analyses`), HubSpot + Salesforce adapters, and an hourly scheduled JSONL warehouse dump (30s timeout).
- **Cross-runtime contract suite** booting both runtimes; frontend de-duplication with a CI parity gate.
- **Data provenance**: `data_age_ms`, `scanned_at`, `next_refresh_at` on every analysis.

### Changed
- **Honest positioning**: "Security Audit" is now labeled "HTTP Header Inspection" (report body, meta/OG/JSON-LD, badges, dashboard); the budget estimate ships with a transparent model, confidence, and disclaimer.
- Public read endpoints require a valid key (invalid key → 401; no key → sandbox/demo data).
- Fixes brought to both runtimes: cache expiry (ISO timestamp comparison), `normalizeDomain` port stripping, HMAC length guard, Worker CORS for the visitor embed.

### Fixed
- **Live production bug**: Worker domain cache never expired (ISO vs `CURRENT_TIMESTAMP` comparison) — now expires correctly at 24h TTL.
- Anonymous `alerts/track` can no longer write rows into another account's owner bucket.
- Raw API keys are never logged (webhook key activation log redacted).

---

## [v6.2.1] - 2026-08-10 (Test Automation & Reliability)

### Added
- **Full API integration test suite** (`test/api.test.js`): boots the real server and exercises all 17 routes including auth paths (invalid key 401, quota-exhausted 429, rate-limit 429), the 50-domain batch cap, webhook payloads, badge fallback, and SEO endpoints.
- **Library unit test suite** (`test/lib.test.js`): coverage for `db`, `seo`, `payments`, `signatures`, `prober`, and `monitor` modules (32 tests).
- **Mocked Stripe checkout session tests** (`test/stripe.test.js`): verify per-tier pricing, subscription mode, auth, metadata, and error paths without a live key.
- Workers (Cloudflare) vitest suite verified against the ported implementation.

### Fixed
- **Domain cache expiry**: ISO timestamps were compared against SQLite `CURRENT_TIMESTAMP` (whose space sorts before `T`), so cached entries never expired. Cache reads/purges now compare ISO-to-ISO.
- **Webhook signature verification**: `timingSafeEqual` threw on wrong-length signatures; now returns `false`.
- **Domain normalization**: explicit ports (`example.com:8443`) are now stripped instead of being rejected as invalid.

### Changed
- `npm test` now runs unit + lib + Stripe + API + E2E suites (94 tests, exit 0).

---

## [v6.2.0] - 2026-08-10 (Growth)

### Added
- **Real competitor stack-change alerting**: snapshot diffing of tracked domains' tech stacks, `stack_changes` history, `GET /api/v1/alerts/changes`, and hourly cron re-scan dispatching `stackradar.stack_changed` webhooks.
- **Public badge gallery (`/badges.html`)**: browse live SVG trust badges and copy ready-to-paste embed snippets, plus a custom-domain embed generator; "Badges" links added across all pages.
- **Live API status & quota dashboard**: new `/api/v1/system/{usage,requests,latency,webhooks}` endpoints; the dev portal now shows live per-key usage, recent requests, latency trend, and webhook delivery status.
- **Webhook delivery tracking**: `webhook_logs` table; `webhooks/trigger` and cron alert dispatches now log success/failure.
- **SEO report polish**: richer JSON-LD (datePublished/dateModified, author, publisher, mainEntityOfPage, about), Open Graph image, and twitter:card on report pages; sitemap/feed use the real deployment origin.
- **Architecture documentation** (`docs/ARCHITECTURE.md`) with system, request-flow, data-model, cron, and deployment diagrams.

### Changed
- **Expanded signature catalog from 36 to 50+** (CDNs, auth, CMS, AI tooling, monitoring, payments).
- **Security**: public system endpoints now mask API keys and exclude raw keys from request logs.

---

## [v6.1.0] - 2026-08-10 (Correctness Cleanup)

### Removed
- **Decision-Maker Contact Finder**: Removed the fabricated role-based corporate contact emails (`cto@`, `engineering@`, `sales@`) — no longer generated or rendered anywhere.

### Changed
- **README accuracy**: Corrected the signature count to 36 (was "50+") and the version badge to v6.0.0.
- **Deployment URLs**: Updated frontend embed/API URLs to the `stackradar.stackradarapp.workers.dev` deployment.

### Retired
- **`scripts/e2e_test.js`**: Deleted the broken Puppeteer v25-incompatible E2E script, superseded by `scripts/full_e2e_suite.js`.

---

## [v6.0.0] - 2026-08-10 (Cloudflare Workers + D1 Migration)

### Added
- **Cloudflare Workers Migration**: Rewrote the server layer as a Workers app (`workers/`) with native `fetch()`, replacing Express + better-sqlite3.
- **Persistent D1 SQLite**: Radar logs, competitor alerts, API keys, and the domain cache now survive cold starts on Cloudflare's free D1 database (5 GB).
- **Cron-Triggered Maintenance**: The 30-minute cache maintenance and hourly prod-cron (batch pre-index) run as Cloudflare Cron Triggers — no paid daemons needed.
- **Workers Static Assets**: The frontend (`public/`) serves via Workers Static Assets, unchanged.
- **CI Workers Test Job**: `.github/workflows/ci.yml` gains a `workers-test` job running the Workers test suite.

### Changed
- **Full API parity**: All 16 route groups ported with identical paths and JSON shapes — the frontend and E2E suite work without modification.
- **Payments**: Stripe checkout via Workers `fetch()`; webhook signature verification ported to WebCrypto HMAC-SHA256.
- **Tech catalog + SEO generators**: `signatures.ts` and `seo.ts` ported unchanged.

### Retired
- `server.js` (Express), `lib/monitor.js`, `scripts/prod_cron.js`, `scripts/maintenance_worker.js`, `scripts/batch_scan_top1000.js`, `render.yaml`, `Dockerfile`, `vercel.json`.

---

## [v5.0.0] - 2026-08-10 (Reliability & Persistent Infrastructure)

### Added
- **Render Deployment with Persistent Disk**: Migrated the API to a Render web service (`render.yaml`) with a persistent SQLite disk mounted at `/var/data`, so visitor radar logs, competitor alerts, API keys, and the domain cache survive restarts.
- **Background Maintenance Worker (`scripts/maintenance_worker.js`)**: Render `type: worker` service running the 30-minute cache/maintenance cycle and 60-minute prod-cron (maintenance + batch pre-indexing) loops on the shared persistent disk.
- **Production E2E Smoke Test**: Added a `workflow_dispatch` GitHub Actions job (`production-smoke`) that runs the full 10-stage Puppeteer suite against the live deployment via the `E2E_BASE_URL` env override.
- **Render-Aware DB Path Resolver**: `resolveDbPath()` in `lib/db.js` resolves `DB_PATH` > Vercel (`/tmp`) > Render (`/var/data`) > local, with unit tests.

### Changed
- **`render.yaml`**: Added `healthCheckPath: /api/v1/system/stats`, `DB_PATH`, and Stripe environment variables (`sync: false`, no secrets committed).
- **`.gitignore`**: `stackradar.db` is no longer tracked in git.
- **`.env.example`**: Documented the `RENDER_PRODUCTION_URL` GitHub Actions variable for the production smoke test.

---

## [v4.1.0] - 2026-08-10 (Pre-Deployment E2E Verification Suite)

### Added
- **10-Stage Puppeteer E2E Test Suite (`scripts/full_e2e_suite.js`)**: Automated headless Chrome suite covering the full user journey — home scanner (`vercel.com`), quick-search pills (`stripe.com`), mass batch CSV exporter, reverse IP visitor radar, competitor alerts, API docs code tabs, developer portal sandbox, checkout modal & Stripe session, dynamic SVG trust badge engine, and pre-rendered SEO report pages.
- **Zero-Error Enforcement**: Suite asserts zero broken links, zero JS runtime errors, and zero console errors across all 10 stages.
- **SVG Favicon**: Added `/favicon.svg` and linked it across all pages plus SEO report templates to eliminate favicon 404 console noise.

### Changed
- **`npm test`**: Now runs both unit tests (`test/app.test.js`) and the full Puppeteer E2E suite sequentially.
- **`server.js`**: Added `/favicon.ico` redirect route to serve the SVG favicon for implicit browser requests.

---

## [v3.0.0] - 2026-08-09 (StackRadar 3.0 Platform Upgrade)

### Added
- **Decision-Maker Contact Finder**: Added `contact_emails` role array generation (`cto@`, `engineering@`, `sales@`, `contact@`) across single scans, report pages, batch exports, and API.
- **Estimated Monthly Tech Budget Calculator ($/mo)**: Mapped 50+ technology signatures to monthly software costs ($/mo) and calculated budget tiers (Enterprise `$3k+/mo`, Growth `$800-$3k/mo`, Bootstrap `<$800/mo`).
- **Reverse IP Anonymous Visitor Identifier (`/radar.html`)**: Added lightweight `radar.js` tracking snippet and `POST /api/v1/visitor/identify` endpoint.
- **Competitor Tech Change Tracker (`/alerts.html`)**: Added competitor monitoring dashboard and `POST /api/v1/alerts/track` endpoint.
- **Zapier & CRM Webhooks**: Added `POST /api/v1/webhooks/trigger` route for automated CRM lead dispatching.
- **Automated Test Suite**: Added `npm test` (`test/app.test.js`) verifying SSRF defense, domain normalization, signature matching, and XSS sanitization.
- **GitHub Actions CI Pipeline**: Added `.github/workflows/ci.yml` for automated testing on push and pull requests.

---

## [v2.0.0] - 2026-08-09 (Micro-SaaS Product & Growth Engine Expansion)

### Added
- **Mass Batch Domain CSV Exporter (`/batch.html`)**: Support for 50-domain bulk enrichment and formatted CSV lead downloads.
- **Dynamic SVG Trust Badges**: Dynamic vector badge generator (`/api/v1/badge/:domain.svg`).
- **Developer API Documentation & SDK Generator (`/docs.html`)**: Interactive cURL, Node.js, Python, Go, PHP code generators.
- **Manifest V3 Chrome Extension Payload**: Added `manifest.json` and `popup.html` extension files.

---

## [v1.0.0] - 2026-08-09 (Initial Release)

### Added
- Initial deployment of StackRadar single-domain tech scanner, SQLite caching, Security Grade Audit, and Stripe Checkout Session integration.
