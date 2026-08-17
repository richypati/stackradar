# StackRadar Architecture

> **One product, two runtimes.** StackRadar is an autonomous B2B micro-intelligence SaaS that fingerprints the technology stack, security posture, and estimated monthly software spend of any public website — then exposes it through a REST API, an HTML report generator, a live dashboard, and SVG trust badges.

This document explains **the entire system**: how it's put together, why there are two implementations, how a single domain analysis actually works end to end, how data is stored, how it's secured, monetized, tested, and shipped.

---

## Table of Contents

1. [System Overview](#1-system-overview)
2. [The Two Implementations](#2-the-two-implementations)
3. [Repository Layout](#3-repository-layout)
4. [The Core Analysis Pipeline](#4-the-core-analysis-pipeline)
5. [Production: Cloudflare Worker](#5-production-cloudflare-worker)
6. [The Express Implementation](#6-the-express-implementation)
7. [Data Model](#7-data-model)
8. [API Reference](#8-api-reference)
9. [Security Model](#9-security-model)
10. [Payments & Monetization](#10-payments--monetization)
11. [Testing & CI](#11-testing--ci)
12. [Deployment & Release](#12-deployment--release)
13. [Known Drift Between Implementations](#13-known-drift-between-implementations)
14. [Glossary](#14-glossary)

---

## 1. System Overview

At a glance:

- **Product name:** StackRadar
- **What it does:** given a public domain, it detects 50+ web technologies (frameworks, CDNs, CMS, analytics, payments), computes a **security grade (A+–C)**, and estimates the site's **monthly technology budget** (`$X / mo`).
- **Primary interface:** a JSON REST API (`/api/v1/*`) protected by per-tier API keys with monthly quotas.
- **Secondary interfaces:** SEO/SSR HTML report pages (`/report/:domain`), `sitemap.xml`, `robots.txt`, `feed.xml`, and dynamic SVG badges (`/api/v1/badge/:domain.svg`).
- **Frontend:** vanilla HTML/CSS/JS SPA-style pages served statically (home scanner, batch exporter, visitor feed, alerts dashboard, docs, dev portal).
- **Production host:** Cloudflare Workers + D1 (SQLite) — `https://stackradar.stackradarapp.workers.dev`
- **Dev/test host:** a Node/Express build used as the local development + test harness (can also self-host on Render, Docker, or anywhere Node runs). See [runtime-strategy.md](runtime-strategy.md) for the single-runtime decision.

```
                        ┌──────────────────────────────────────────┐
                        │                INTERNET                 │
                        └───────┬──────────────────────┬──────────┘
                                │                      │
                 browser / curl / app                  │ target sites
                                │                      │ (any public domain)
                                ▼                      ▼
                   ┌───────────────────────┐   ┌───────────────────┐
                   │   PRODUCTION (CF)     │   │                   │
                   │  Cloudflare Worker    │──▶│  https://domain   │
                   │  + D1 SQLite + Assets │   │  (headers + HTML) │
                   └───────────────────────┘   └───────────────────┘
                                ▲
                                │ scheduled crons
                                │ (cache maintenance, alert scans)
                                ▼
                   ┌───────────────────────┐
                   │   ALTERNATE (Node)    │
                   │  Express + better-    │  same business logic,
                   │  sqlite3 (Render)     │  same API surface
                   └───────────────────────┘
```

---

## 2. The Two Implementations

StackRadar is deliberately built **twice**, sharing the same domain concepts, API surface, and database schema. Understanding why is the key to reading this repo.

| | **Cloudflare Worker** (production) | **Express / Node** (parallel build) |
|---|---|---|
| **Location** | `workers/` | repo root |
| **Language** | TypeScript | JavaScript (CommonJS) |
| **Runtime** | Cloudflare Workers (ESM, `compatibility_date 2026-08-01`) | Node.js (Express 4) |
| **Storage** | Cloudflare **D1** (SQLite), binding `DB` | `better-sqlite3` file DB, WAL mode |
| **Static assets** | Workers Static Assets (binding `ASSETS`, `./public`) | `express.static('public')` |
| **Cron** | 2 Cloudflare cron triggers (`*/30`, hourly) | Render background worker + `setInterval` loops |
| **Deploy target** | `wrangler deploy` → `*.workers.dev` | `render.yaml` / Dockerfile |
| **Data model** | **11** tables (incl. `rate_limits`, `users`, `sessions`, `audit_logs`) | **10** tables (all but `rate_limits`) |
| **Signature catalog** | **311** tech matchers | **311** tech matchers (exact parity) |
| **Alerts engine** | ✅ full (snapshot diffing, change history) | partial (track/list only) |
| **Admin dashboards** | ✅ `system/usage|requests|latency|webhooks` | `system/stats` only |
| **Best used for** | zero-ops global edge hosting (production) | local development, tests, self-hosting |

> **Mental model:** the Worker is the **canonical, single production runtime**. The Express app is a **dev/test harness** — it is what `npm test` runs against locally and can be self-hosted on Render/Docker — kept behaviorally equal to the Worker by the **contract suite** (`test/contract.test.js`, Task 5.2), which boots both runtimes and asserts route/error/field parity. Features are gated by the contract suite and land on the Worker first. See [runtime-strategy.md](runtime-strategy.md).

---

## 3. Repository Layout

```
stackradar/
├── server.js                  Express entrypoint (middleware + all routes)
├── package.json               Express build manifest (scripts: dev/test/start/monitor)
├── Dockerfile                 Container spec for the Express build
├── render.yaml                Render blueprint (web service + background worker)
├── CHANGELOG.md               Release history (tags v3.0.0 → v6.2.1)
├── docs/
│   └── ARCHITECTURE.md        ← this document
├── lib/                       Express business logic (CommonJS)
│   ├── db.js                  better-sqlite3 schema + all queries (10 tables)
│   ├── prober.js              domain analysis pipeline
│   ├── signatures.js          tech fingerprint catalog (311 matchers)
│   ├── seo.js                 report HTML, sitemap, robots, RSS, badge SVG
│   ├── payments.js            Stripe checkout + LemonSqueezy HMAC + email
│   └── monitor.js             maintenance cycle (cache purge + warm)
├── public/                    static frontend (vanilla HTML/CSS/JS)
│   ├── index.html             landing page + hero scanner
│   ├── dashboard.html         dev portal + interactive sandbox
│   ├── batch.html             mass CSV exporter
│   ├── radar.html             visitor activity feed (IP + page + estimated spend)
│   ├── alerts.html            competitor tracking
│   ├── docs.html              API docs with SDK code tabs
│   ├── app.js                 shared client logic (~400 lines)
│   ├── radar.js               1-line visitor tracker snippet
│   └── style.css
├── scripts/                   Express operational scripts
│   ├── full_e2e_suite.js      Puppeteer 10-stage E2E (also used in CI)
│   ├── batch_scan_top1000.js  pre-index 50+ seed domains into cache
│   ├── maintenance_worker.js  Render background worker loops (30m + 60m)
│   ├── prod_cron.js           60-min production cron loop
│   └── verify_stripe.js       Stripe key self-check (see §10.1)
├── test/                      Express test suites (see §11)
│   ├── app.test.js            unit tests (SSRF, normalize, signatures, XSS, DB path)
│   ├── lib.test.js            library unit suite
│   ├── stripe.test.js         mocked Stripe checkout suite
│   ├── api.test.js            full API integration suite
│   └── contract.test.js       cross-runtime parity gate (boots Express + Worker)
└── workers/                   ★ PRODUCTION implementation (TypeScript)
    ├── wrangler.toml          Worker config (name, D1 binding, crons, assets)
    ├── schema.sql             D1 schema (11 tables)
    ├── migrations/            0000_init, 0001_phase3_growth, 0002_rate_limits, 0003_owner, 0004_accounts
    ├── src/
    │   ├── index.ts           fetch() + scheduled() entrypoints
    │   ├── routes.ts          handleApi: route table + auth middleware
    │   └── lib/
    │       ├── db.ts          D1 access layer
    │       ├── prober.ts      analysis pipeline
    │       ├── signatures.ts  311 tech matchers
    │       ├── seo.ts         SSR renderers
    │       ├── payments.ts    Stripe + LemonSqueezy
    │       ├── alerts.ts      stack-change detection (diff + log)
    │       └── maintenance.ts cron jobs
    └── test/                  vitest + miniflare tests (13 files / 103 tests)
```

---

## 4. The Core Analysis Pipeline

**This is the heart of the product.** Every feature (single scan, batch, badge, report, alerts, visitor logging) ultimately runs this pipeline for a domain.

```
   input domain (string)
        │
        ▼
┌────────────────────┐   rejects: IPs, localhost, metadata
│ 1. normalizeDomain │   endpoints, private TLDs, ports/paths
└────────┬───────────┘
         │ (null → 500 "Invalid domain input")
         ▼
┌────────────────────┐   SSRF defense: blocks 127.0.0.1,
│ 2. isSafeDomain    │   169.254.169.254, .local, .internal,
└────────┬───────────┘   raw IPs, IPv6, subdomain matches
         ▼
┌────────────────────┐   cache hit → return instantly (24h TTL)
│ 3. cache lookup    │
└────────┬───────────┘
         │ miss
         ▼
┌────────────────────┐   HTTPS first (4.5s timeout) → HTTP fallback (3.5s),
│ 4. fetch target    │   cap body at 150 KB, StackRadarBot UA
└────────┬───────────┘
         │ headers + HTML
         ▼
┌────────────────────┐   311 matchers (both runtimes): headers OR
│ 5. matchSignatures │   HTML regex per tech, each with $/mo estimate
└────────┬───────────┘
         │ detected tech list
         ▼
┌────────────────────┐   50 baseline + HSTS(+15) CSP(+15) XFO(+10)
│ 6. evaluateSecurity│   XCTO(+10), SSL cert check → grade A+/A/B/C
└────────┬───────────┘
         │
         ▼
┌────────────────────┐   Σ estimated_cost →
│ 7. budget tier     │   ≥$3000 Enterprise / ≥$800 Growth / else Bootstrap
└────────┬───────────┘
         │
         ▼
┌────────────────────┐   persist JSON blob (24h TTL), return result
│ 8. cache result    │   (or return the existing cached copy)
└────────────────────┘
```

```mermaid
sequenceDiagram
    participant A as Route handler
    participant P as prober (analyzeDomain)
    participant D as D1 / SQLite
    participant T as Target site

    A->>P: analyzeDomain(env, "vercel.com")
    P->>P: normalizeDomain + isSafeDomain
    P->>D: getCachedDomain("vercel.com")
    alt cache hit (< 24h old)
        D-->>P: cached analysis
    else cache miss
        P->>T: GET https://vercel.com (4.5s timeout)
        T-->>P: headers + HTML (≤150 KB)
        P->>P: matchSignatures(headers, html)
        P->>P: evaluateSecurity(headers, cert)
        P->>P: budget = Σ tech estimated_cost
        P->>D: cacheDomain("vercel.com", result, ttl=86400)
    end
    P-->>A: AnalysisResult
```

**The `AnalysisResult` shape** (identical across both implementations):

```json
{
  "domain": "vercel.com",
  "status": "online",                // online | active | unreachable
  "http_status": 200,
  "response_time_ms": 169,
  "tech_stack": [                    // each: { name, category, icon, confidence, estimated_cost }
    { "name": "Next.js", "category": "Web Framework", "estimated_cost": 200 }
  ],
  "tech_count": 1,
  "estimated_monthly_spend": "$200 / mo",
  "budget_tier": "Bootstrap (<$800/mo)",
  "total_cost_usd": 200,
  "security_audit": {
    "score": 92,
    "grade": "A+",                   // A+ ≥85 · A ≥70 · B ≥55 · else C
    "checks": [ { "name": "HSTS Header", "status": "pass", "detail": "..." } ]
  },
  "server_header": "Vercel",
  "analyzed_at": "2026-08-10T00:00:00.000Z",
  "cached": false
}
```

**Budget tier thresholds:**

| Estimated spend | Tier |
|---|---|
| `≥ $3,000 / mo` | Enterprise |
| `$800 – $3,000 / mo` | Growth |
| `< $800 / mo` | Bootstrap |

---

## 5. Production: Cloudflare Worker

### 5.1 Request routing

The Worker has exactly one entrypoint (`index.ts`). Its `fetch` handler splits the world in two:

```mermaid
graph TD
    REQ[HTTP request] --> FETCH[index.ts fetch handler]
    FETCH --> ROUTE{pathname?}
    ROUTE -->|/api/*, /report/*, sitemap, robots, feed, favicon| API[handleApi in routes.ts]
    ROUTE -->|anything else| ASSETS[env.ASSETS.fetch → ./public static]
    API --> AUTH[authenticateApiKey]
    API --> LIBS[lib: db / prober / seo / payments / alerts]
    LIBS --> D1[(D1 stackradar-db)]
    LIBS -->|fetch domain| TARGET[target site]
```

- **API/SEO paths** → `handleApi(request, env, ctx)` — a single large route table (see [§8](#8-api-reference)).
- **Everything else** → handed to the static-assets fetcher (the frontend).

### 5.2 Authentication & quota middleware

`authenticateApiKey` runs for `/analyze` and `/batch/analyze`. Key lookup order:

1. `x-api-key` header
2. `?key=` query param
3. `Authorization: Bearer <key>`
4. **none of the above → demo sandbox key** (`sr_live_demo_sandbox_*`, tier `pro`)

Outcomes:

| Condition | Result |
|---|---|
| No key provided | sandbox fallback (auto-seeded on first use) |
| Key unknown | **401** `Unauthorized` |
| `current_usage >= monthly_quota` | **429** `Quota Exceeded` (with `usage`, `quota`, `reset_at`) |
| Valid key | OK + `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` headers |

Usage is incremented **after** a successful analysis; monthly quota resets when `reset_at` passes (auto-detected on key read).

### 5.3 Module map

| Module | Responsibility |
|---|---|
| `index.ts` | Entrypoint: `fetch` dispatch (API/SEO → `handleApi`, else static assets) and `scheduled` cron dispatch |
| `routes.ts` | Every API/SEO endpoint + auth middleware + JSON/HTML/XML/SVG responses |
| `lib/db.ts` | All D1 access: keys, cache, request/visitor/webhook logs, tracked domains, stack changes, stats & admin queries |
| `lib/prober.ts` | The analysis pipeline (§4) |
| `lib/signatures.ts` | 311 tech fingerprint matchers with category, confidence, `estimated_cost` |
| `lib/seo.ts` | Report HTML, sitemap.xml, robots.txt, feed.xml, badge SVG, `POPULAR_DOMAINS` |
| `lib/payments.ts` | Stripe Checkout session creation, LemonSqueezy HMAC verify, tier config, activation email |
| `lib/alerts.ts` | Competitor change detection: `diffStacks` + `checkTrackedDomainForChanges` (snapshot → diff → log) |
| `lib/maintenance.ts` | Cron jobs: cache purge, cursor-based cache warming & seed pre-index (rotates through the shared `SEED ∪ POPULAR` pool — `shared/seed-domains.json`), alert scan, webhook dispatch |

### 5.4 Cron schedule

Registered in `wrangler.toml`, dispatched in the `scheduled` handler:

```mermaid
graph LR
    C30["*/30 * * * * every 30 min"] --> M1[runCacheMaintenance]
    M1 --> P1[cleanExpiredCache]
    M1 --> W1[warm 5 domains from SEED ∪ POPULAR rotation]

    C0["0 * * * * hourly"] --> M2[runProdCron]
    M2 --> M1
    M2 --> S1[pre-index 10 domains from SEED ∪ POPULAR rotation]
    M2 --> S2[for each tracked_domain]
    S2 --> CHK[checkTrackedDomainForChanges]
    CHK -->|added/removed detected| LOG[log stack_changes row]
    CHK -->|changed AND has webhook_url| WH[POST stackradar.stack_changed webhook]
    LOG --> D1[(D1)]
    WH --> D1
```

---

## 6. The Express Implementation

The Express build is a faithful port of the same product for Node environments (Render, Docker, local dev).

### 6.1 `server.js` middleware stack

```
helmet (CSP disabled for inline scripts)
   → cors (open)
   → express.json()
   → express.static(public/)
   → express-rate-limit (60 req/min) on /api/v1/analyze + /api/v1/keys/generate
   → routes (same surface as the Worker)
```

Key differences from the Worker:

- **Rate limiting** is enforced with `express-rate-limit` (60 req/min per IP) — the Worker relies on D1 + quotas instead.
- **DB path resolution** via `resolveDbPath`: explicit `DB_PATH` > Vercel `/tmp` > Render `/var/data` > local `./stackradar.db`.
- **WAL journal mode** is enabled for the local file DB (skipped on Vercel's ephemeral FS).

### 6.2 Express lib modules

| Module | Notes |
|---|---|
| `lib/db.js` | `better-sqlite3` schema + queries (**10 tables**) |
| `lib/prober.js` | analysis pipeline (same algorithm, same 17-field `AnalysisResult`; legacy `contact_emails` removed — `ANALYSIS_FIELDS` is the field contract) |
| `lib/signatures.js` | 311 matchers (parity with Worker) |
| `lib/seo.js` | same renderers as Worker |
| `lib/payments.js` | same Stripe/LemonSqueezy logic |
| `lib/monitor.js` | `runMaintenanceCycle`: purge expired cache + warm top-5 `POPULAR_DOMAINS` |

### 6.3 Operational scripts

| Script | Purpose |
|---|---|
| `scripts/batch_scan_top1000.js` | Pre-index 50+ seed domains into the cache (SEO warm-start) |
| `scripts/maintenance_worker.js` | Render background worker: 30-min maintenance + 60-min prod-cron loops on the shared disk |
| `scripts/prod_cron.js` | The 60-min loop (maintenance + seed pre-index) |
| `scripts/full_e2e_suite.js` | Puppeteer 10-stage UI E2E (see §11) |

### 6.4 Render topology (`render.yaml`)

```
render.yaml
├── service: stackradar-api        → npm start → server.js  (web, health /api/v1/system/stats)
│   env: PORT=10000, DB_PATH=/var/data/stackradar.db
│   disk: stackradar-db (1GB) mounted at /var/data
│   secret env: STRIPE_* keys
└── service: stackradar-maintenance → node scripts/maintenance_worker.js (worker)
    disk: stackradar-db (same persistent disk → same SQLite file)
```

---

## 7. Data Model

Both implementations share the same core schema. **The Worker has one extra table** (`rate_limits`, migration `0002`); all other tables exist in both runtimes. SQLite/D1 have no enforced foreign keys — relationships are logical, by `key` / `user_email` / `domain`.

```mermaid
erDiagram
    api_keys ||--o{ request_logs : "api_key = key"
    domain_cache ||--o{ request_logs : "domain"
    tracked_domains ||--o{ stack_changes : "user_email + domain"
    tracked_domains ||--o{ webhook_logs : "webhook_url"

    api_keys {
        INTEGER id PK
        TEXT user_email
        TEXT key UK "sr_live_..."
        TEXT tier "free|starter|pro|scale"
        INTEGER monthly_quota
        INTEGER current_usage
        DATETIME reset_at
        DATETIME created_at
    }
    domain_cache {
        TEXT domain PK
        TEXT data "JSON AnalysisResult"
        DATETIME updated_at
        DATETIME expires_at "24h TTL"
    }
    request_logs {
        INTEGER id PK
        TEXT domain
        TEXT api_key
        INTEGER response_time_ms
        INTEGER status_code
        DATETIME created_at
    }
    visitor_logs {
        INTEGER id PK
        TEXT visitor_ip
        TEXT domain
        TEXT page_path
        TEXT estimated_spend
        DATETIME created_at
    }
    tracked_domains {
        INTEGER id PK
        TEXT user_email
        TEXT domain
        INTEGER last_tech_count
        TEXT stack_snapshot "JSON tech names"
        TEXT webhook_url
        DATETIME created_at
    }
    stack_changes {
        INTEGER id PK
        TEXT user_email
        TEXT domain
        TEXT added "JSON array"
        TEXT removed "JSON array"
        DATETIME created_at
    }
    webhook_logs {
        INTEGER id PK
        TEXT domain
        TEXT webhook_url
        INTEGER status
        DATETIME created_at
    }
    users {
        INTEGER id PK
        TEXT email UK
        TEXT password_hash
        TEXT name
        DATETIME created_at
    }
    sessions {
        TEXT token_hash PK
        INTEGER user_id FK "→ users.id"
        DATETIME expires_at
    }
    audit_logs {
        INTEGER id PK
        INTEGER user_id
        TEXT email
        TEXT action
        TEXT detail
        DATETIME created_at
    }
    rate_limits {
        TEXT scope PK
        INTEGER count
        INTEGER window_start
    }
```

| Table | Purpose | Available in |
|---|---|---|
| `api_keys` | Key lifecycle, tier, monthly quota & usage | both |
| `domain_cache` | 24h analysis cache (JSON per domain) | both |
| `request_logs` | Per-request latency & status audit trail | both |
| `visitor_logs` | Visitor activity feed for `/radar.html` (visitor IP + domain + page path + estimated spend) | both |
| `tracked_domains` | Competitor alert subscriptions (+ `stack_snapshot`, `webhook_url`) | both |
| `stack_changes` | Detected tech added/removed events | both |
| `webhook_logs` | Webhook delivery outcomes | both |
| `users` | OIDC/accounts: email + password hash | both |
| `sessions` | OIDC session tokens (token hash → user) | both |
| `audit_logs` | Account/security audit trail | both |
| `rate_limits` | Sliding-window rate limiting (key generation, payment webhooks) | Worker only |

**Quota map** (`TIER_QUOTAS`):

| Tier | Monthly quota |
|---|---|
| `free` | 250 |
| `starter` | 10,000 |
| `pro` | 100,000 |
| `scale` | 500,000 |

---

## 8. API Reference

`handleApi` (Worker) / `server.js` (Express). Auth column = `authenticateApiKey` enforcement.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/` and `*.html` | none | Static frontend (served via assets) |
| GET | `/report/:domain` | none | Public SEO HTML report page (pre-rendered) |
| GET | `/sitemap.xml` · `/robots.txt` · `/feed.xml` | none | Programmatic SEO artifacts |
| GET | `/favicon.ico` | none | 302 → `/favicon.svg` |
| POST | `/api/v1/analyze` | **yes** | Analyze one domain (payload `{ domain, force? }`) |
| POST | `/api/v1/batch/analyze` | **yes** | Analyze up to 50 domains, per-domain error isolation |
| POST | `/api/v1/keys/generate` | none | Provision a key (`{ email, tier? }`) |
| GET | `/api/v1/keys/verify` | key | Verify a key and return its record |
| GET | `/api/v1/badge/:domain.svg` | none | Shield-style SVG trust badge (1h cache) |
| POST | `/api/v1/visitor/identify` | none | Log a visitor hit (domain + IP + page path + estimated spend) |
| GET | `/api/v1/visitor/feed` | none | Recent visitor activity (max 30) |
| POST | `/api/v1/alerts/track` | none | Track a competitor domain (+ optional `webhook_url`) |
| GET | `/api/v1/alerts/list` | email | Tracked domains for a user |
| GET | `/api/v1/alerts/changes` | email | Stack-change history *(Worker only)* |
| POST | `/api/v1/webhooks/trigger` | none | Fire-and-forget `stackradar.domain_analyzed` webhook |
| POST | `/api/v1/checkout/session` | none | Stripe checkout; `tier: free` short-circuits key creation |
| POST | `/api/webhooks/checkout` | none | Payment webhook (Stripe or LemonSqueezy) → provision key + activation notice |
| GET | `/api/v1/system/stats` | none | Cache/key/request/latency stats |
| GET | `/api/v1/system/usage` · `/requests` · `/latency` · `/webhooks` | none | Admin dashboard data *(Worker only)* |
| GET | `/api/v1/auth/oidc/login` | none | Start OIDC SSO: mints a state, 302 → IdP `/authorize` *(enabled when `OIDC_ISSUER`/`OIDC_CLIENT_ID`/`OIDC_CLIENT_SECRET` are set, else 501)* |
| GET | `/api/v1/auth/oidc/callback` | none | OIDC authorization-code callback: exchange code → userinfo → link-or-create user by email → session → 302 `/dashboard.html` |

### 8.1 Single Sign-On (OIDC)

SSO is config-driven and off by default: setting all of `OIDC_ISSUER`,
`OIDC_CLIENT_ID`, and `OIDC_CLIENT_SECRET` enables
`/api/v1/auth/oidc/login` + `/api/v1/auth/oidc/callback` (otherwise both
return 501). The callback requires a `state` parameter that must match the
single in-flight value minted by the login route (constant-time compare); this
is deliberately single-flight per isolate/process and is **not** multi-region
durable — a deployment with multiple replicas should back the state with KV or
another shared store before relying on it at scale.

SAML support is a **v2** path, planned as a SAML-to-OIDC bridge: an upstream
SAML IdP is fronted by an OIDC adapter (e.g. a broker that terminates SAML and
speaks the same `authorization_code` flow this callback implements), so the
callback logic is reused unchanged.

### 8.2 Email verification

Signup (`POST /api/v1/auth/signup`) creates the account unverified, mints a
verification token (32-byte hex, **SHA-256 hash stored at rest**, 24h expiry),
and emails a `/verify?token=...` link through the pluggable mailer. The account
still receives a session so it can browse; **login for an unverified account
returns `401 EMAIL_NOT_VERIFIED`** (distinct from the wrong-password 401).

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/auth/verify?token=...` | Consume a token → marks `email_verified=1`, deletes the row. `200 {success:true}` on success; `400 {error, message}` for invalid/expired/replayed tokens. |

Legacy and demo accounts predate verification and are backfilled to
`email_verified=1` by the migration / guarded Express bootstrap. OIDC/SSO
logins auto-verify the account because the IdP vouches for the email.

---

## 9. Security Model

| Layer | Mechanism |
|---|---|
| **SSRF defense** | `isSafeDomain` blocks raw IPv4/IPv6, `localhost`, private & link-local ranges, `169.254.169.254` / `metadata.google.internal` / `instance-data`, `.local`/`.internal`/`.test`/`.lan`/`.invalid` TLDs, and any malformed domain. Applied before *any* outbound fetch. |
| **API key auth** | Header / query / Bearer; sandbox fallback; 401 on invalid keys. |
| **Quota enforcement** | `current_usage >= monthly_quota` → 429 with reset metadata. |
| **Rate limiting** | Express: 60 req/min per IP on analyze + key generation. Worker: per-key quotas. |
| **Output escaping** | `escapeHTML` on every user-derived value injected into report HTML (XSS defense). |
| **Header hardening** | `helmet` (Express); CSP disabled to allow inline scripts. |
| **Key masking** | v6.x added masking of raw API keys in public/system responses. |
| **Payments** | `verifyLemonSqueezySignature` (HMAC-SHA256 via `timingSafeEqual`, with length guard). |
| **Bots** | Outbound probes send a clear `StackRadarBot/1.0 (+https://stackradar.io)` UA. |

---

## 10. Payments & Monetization

Two acquisition paths, both landing in the same place: **an API key is created in `api_keys`** and an activation notice is printed/logged.

```mermaid
graph LR
    A[User picks plan] --> B{/api/v1/checkout/session}
    B -->|tier = free| C[createApiKey free quota 250]
    B -->|paid tier| D[Stripe Checkout subscription]
    D --> E[Stripe webhook → /api/webhooks/checkout]
    E --> F[createApiKey starter/pro/scale]
    C --> G[API key returned to user]
    F --> G
```

- **Free tier** (`/checkout/session` with `tier: "free"`): key created instantly, no payment.
- **Paid tiers** (`starter` $29, `pro` $99, `scale` $249 /mo): creates a Stripe Checkout **subscription** session; the redirect goes to `{origin}/dashboard.html?session_id=...`.
- **Webhook ingestion** (`/api/webhooks/checkout`): parses **both** Stripe (`customer_email` + `plan_tier`) and LemonSqueezy (`data.attributes.user_email` + `first_order_item.variant_name`) payloads, then provisions the key at the matching tier.

### 10.1 Activating live billing

Stripe billing is **off until the operator provides a Stripe secret key** — the
checkout session creation and webhook signature verification already exist and
fail closed, but both are gated on `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET`
being configured in the running runtime. This is a **manual, operator step** —
it requires the operator's real Stripe keys, which are never committed.

**Test vs live mode.** Keys from https://dashboard.stripe.com/apikeys come in two
flavors: `sk_test_*` (**test mode** — fake payments, safe for dev) and `sk_live_*`
(**live mode** — real charges). The Stripe API reports the account mode via
`live_mode` on `GET /v1/balance`. Start with `sk_test_*`; switch to `sk_live_*`
only when ready to take real money.

**Self-check.** `scripts/verify_stripe.js` (Node; built-ins plus an optional
`.env` load via the existing `dotenv` dependency) reads
`STRIPE_SECRET_KEY` from the env or `.env`, and:

| Condition | Output | Exit |
|---|---|---|
| Key missing/empty | Prints the exact `wrangler secret put` commands + Render secret names | `1` |
| Key valid | Reports test vs live mode (`live_mode`, plus `livemode`/`type` from `/v1/account`), `PASS` | `0` |
| Key rejected (`401`) | Auth-failure message; never echoes the key (Stripe error bodies can contain it, so they are not printed) | `1` |
| Network error | Failure message | `1` |

**Set the secrets.**

- **Cloudflare Worker** (production runtime, from `workers/`):

  ```bash
  npx wrangler secret put STRIPE_SECRET_KEY        # from https://dashboard.stripe.com/apikeys
  npx wrangler secret put STRIPE_WEBHOOK_SECRET     # from https://dashboard.stripe.com/webhooks
  ```

- **Render / Express self-host** — add these as **secret** env vars (Render
  dashboard, or `render.yaml` entries with `sync: false`): `STRIPE_SECRET_KEY`,
  `STRIPE_WEBHOOK_SECRET`. The webhook endpoint is `POST /api/webhooks/checkout`.

> **Email delivery (Stream B):** account-verification and password-reset emails
> only reach users when `MAILER=resend` **and** `RESEND_API_KEY` are set (Worker:
> `npx wrangler secret put RESEND_API_KEY`; Render: a `RESEND_API_KEY` secret).
> With the default `MAILER=console`, those emails are logged to stdout instead of
> delivered — signup/verification/reset flows still work, but no email is sent.

---

## 11. Testing & CI

### 11.1 Test pyramid

```
             ▲
        /  E2E   \         scripts/full_e2e_suite.js
       /  UI flows \       10 Puppeteer stages (scan, batch, radar, alerts,
      /  in browser \      docs, dashboard, checkout, badge, report)
     ────────────────
     /  contract \         test/contract.test.js   3 tests
    /   cross-runtime \    boots Express + Worker (wrangler dev),
   /   parity gate    \    asserts route/error/field parity
  ──────────────────────────
     / API integration \   test/api.test.js   97 tests
    /  every endpoint,    \  boot real server, isolated temp DB,
   /  401/429/rate-limit   \ auth paths, webhook payloads, export
  ──────────────────────────
 /   Stripe (mocked)   \    test/stripe.test.js   12 tests
/    https.request stub \  per-tier pricing, auth, metadata, errors
───────────────────────────
/     lib units        \    test/lib.test.js   41 tests
/  db, seo, payments,  \  cache TTL, HMAC, generators, SSRF guards
/  signatures, prober,  \
/  scheduled export     \
───────────────────────────
/      core units       \    test/app.test.js   5 tests
/   SSRF, normalize,    \
/   signatures, XSS, DB  \
───────────────────────────
      workers/ vitest + miniflare   (13 files / 103 tests, TS port)
```

**Express suite** (`npm test`, exit 0 = green, **168 tests**):

| Suite | File | Count | What it covers |
|---|---|---|---|
| Core units | `test/app.test.js` | 5 | SSRF safety, domain normalization, signature matching, XSS escaping, DB path resolution |
| Library units | `test/lib.test.js` | 41 | key lifecycle/quota/cache/visitors/alerts, all SEO generators, payments (email/HMAC), full signature matcher, prober guards, scheduled export |
| Stripe | `test/stripe.test.js` | 12 | mocked `createStripeCheckoutSession`: per-tier amounts, subscription mode, auth, metadata, error paths |
| API integration | `test/api.test.js` | 97 | boots the real server: every route, 401/429, rate-limit, batch cap, webhooks, badge fallback, SEO endpoints, export |
| Contract parity | `test/contract.test.js` | 3 | boots Express + Worker (isolated temp DB/D1): route behavior, error shapes, exact `AnalysisResult` field set |
| UI E2E | `scripts/full_e2e_suite.js` | 10 stages | headless-Chrome walkthrough of every primary user flow |

**Workers suite** (`workers/ npm test`): vitest + `@cloudflare/vitest-pool-workers` (miniflare), 13 files / **103 tests** — incl. prober accuracy, accounts/OIDC, rate limiting, and scheduled-export suites.

### 11.2 CI pipeline (`.github/workflows/ci.yml`)

```mermaid
flowchart LR
    PUSH[push / PR to master] --> T1[test-and-validate<br/>npm test · Node 18 & 20]
    PUSH --> T2[workers-test<br/>workers npm test · Node 20]
    PUSH -. manual workflow_dispatch .-> T3[production-smoke<br/>E2E vs live workers.dev URL]
```

The full suite runs on every push/PR to `master` — which is why the `1c1f5b2` test work and the `v6.2.1` release ship together with confidence.

---

## 12. Deployment & Release

The release process (what happened for **v6.2.1**):

```mermaid
flowchart LR
    BRANCH[feature branch richypati/continue-work] -->|fast-forward| MASTER[master]
    MASTER --> CI[GitHub Actions CI passes]
    MASTER --> TAG[annotated tag v6.2.1]
    TAG --> MIGRATE[wrangler d1 migrations apply --remote]
    MIGRATE --> DEPLOY[wrangler deploy]
    DEPLOY --> LIVE[https://stackradar.stackradarapp.workers.dev]
    LIVE --> VERIFY[curl smoke: stats 200 · analyze 200]
```

| Step | Command / action | Notes |
|---|---|---|
| Merge | `git push origin <branch>:master` | fast-forward when the branch is ahead of origin/master |
| Tag | `git tag -a v6.2.1 -m "..."` then `git push origin v6.2.1` | matches CHANGELOG entry + `package.json` version |
| Migrate | `wrangler d1 migrations apply stackradar-db --remote` | idempotent; applies only unapplied migrations |
| Deploy | `wrangler deploy` (from `workers/`) | uploads Worker code + static assets; prints new Version ID |
| Verify | `curl` `/api/v1/system/stats`, `/`, and a live `/analyze` | health + functional smoke |

(Express/Render deploys follow the same tag flow via `render.yaml` auto-deploys on `master`.)

---

## 13. Known Drift Between Implementations

These are intentional or accepted differences today — worth knowing when reading the code. **The contract suite** (`test/contract.test.js`) boots both runtimes on every `npm test` and treats these as allowed drift (commented in the file); anything not listed here must be parity-gated. See [runtime-strategy.md](runtime-strategy.md) for the reconciliation timeline.

1. **Rate limiting**: Express uses in-memory `express-rate-limit` (per-IP: analyze 60/min, key generation 20/hr, webhooks 50/hr); the Worker enforces per-key quotas plus a sliding-window `rate_limits` table (D1) on key generation and payment webhooks.
2. **`/api/v1/alerts/changes`**: Worker-only (full stack-change history); Express returns 404 (track/list only — alerts engine not yet ported in full).
3. **Admin endpoints**: Worker exposes `/api/v1/system/{usage,requests,latency,webhooks}`; Express has `/stats` only.
4. **`DELETE /api/v1/keys/verify`**: Express's loose `/keys/:id` route returns 401; the Worker's `^\d+$` regex returns 404 (tracked validation nit).
5. **`.html` explicit paths** (e.g. `/index.html`, `/dashboard.html`): Cloudflare static assets 307→clean URL vs Express 200. Platform default — changing it would alter production asset behavior, so it is intentionally asymmetric.
6. **Schema**: Express has 10 of the Worker's 11 tables; the only gap is `rate_limits` (migration `0002`).

### Resolved drift (no longer applicable)

- **Signature catalog**: Express was 36 vs Worker 56 → now **311 = 311** (exact parity).
- **Port normalization**: `normalizeDomain` in both runtimes now strips ports (Worker fixed after `1c1f5b2`).
- **Cache expiry**: the ISO-vs-`CURRENT_TIMESTAMP` comparison bug was fixed in the Express `lib/db.js` (`1c1f5b2`); the Worker uses ISO comparisons and was never affected.
- **`contact_emails`**: removed from the product in v6.1.0; the Worker never emitted it and the Express `lib/prober.js` no longer emits it (Task 5.2 review; `ANALYSIS_FIELDS` exported by both probers is the field contract).

---

## 14. Glossary

| Term | Meaning |
|---|---|
| **Prober** | The module that fetches a target site and builds an `AnalysisResult`. |
| **Signature** | A named regex/header pattern for one technology, with a `$`/mo estimate. |
| **AnalysisResult** | The JSON object describing one domain (tech stack, security grade, budget). |
| **Budget tier** | Enterprise / Growth / Bootstrap classification of `total_cost_usd`. |
| **D1** | Cloudflare's serverless SQLite (drop-in SQLite syntax). |
| **Sandbox key** | The auto-seeded demo key (`sr_live_demo_sandbox_*`, pro tier) used when no key is supplied. |
| **SSRF** | Server-Side Request Forgery — prevented by `isSafeDomain` before any outbound probe. |
| **SEED / POPULAR_DOMAINS** | Curated lists used to pre-warm the cache for fast SEO/report responses. |
| **`waitUntil` / `ctx`** | Worker mechanism to finish background work (e.g. webhook dispatch) after the response is sent. |

---

*StackRadar v6.2.1 — one product, one production runtime (Cloudflare Worker), one dev/test harness (Express), one contract suite keeping them equal.*
