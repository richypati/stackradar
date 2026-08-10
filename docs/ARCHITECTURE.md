# StackRadar Architecture

StackRadar is a serverless domain-technology intelligence API and web app running on Cloudflare Workers with a D1 SQLite database. It fingerprints the technology stack, security posture, and estimated monthly spend of any public website, and exposes the results via a REST API, an HTML report generator, and a live dashboard.

- **Runtime**: Cloudflare Workers (ES module worker), compatibility date `2026-08-01`
- **Data**: Cloudflare D1 (SQLite), binding `DB`, database `stackradar-db`
- **Static assets**: Workers Static Assets (binding `ASSETS`, `./public` directory)
- **Cron triggers**: `*/30 * * * *` (cache maintenance) and `0 * * * *` (production cron)
- **Payments**: Stripe Checkout (subscription mode) + LemonSqueezy webhooks
- **Live URL**: `https://stackradar.stackradarapp.workers.dev`

## System Overview

The Worker entry point (`workers/src/index.ts`) routes either to the API/SSR handler (`handleApi` in `workers/src/routes.ts`) or to the static assets fetcher. The API handler coordinates the lib modules, which read/write D1, probe target sites, and call external services (Stripe, user webhooks). Scheduled jobs reuse the same modules.

```mermaid
graph TD
    Client[Client: browser / curl / app] -->|HTTPS| Edge[Cloudflare Edge]

    subgraph Worker[Cloudflare Worker: stackradar]
        Idx[index.ts fetch handler]
        Rt[routes.ts handleApi]
        Lib[lib modules: db / prober / seo / signatures / payments / alerts]
        Idx -->|/api, /report, SEO routes| Rt
        Idx -->|everything else| Assets[Static Assets ./public]
        Rt --> Lib
    end

    Edge --> Idx
    Idx --> D1[(D1: stackradar-db<br/>7 tables)]
    Rt --> D1
    Lib --> D1
    Lib -->|fetch https://domain| Target[Target sites]
    Rt -->|Stripe Checkout API| Stripe[Stripe]
    Rt -->|webhook POST| UserWebhooks[User webhooks]
    Assets --> Client

    subgraph Cron[Cron Triggers]
        C30[*/30 * * * * cache maintenance]
        C0[0 * * * * prod cron]
    end
    Cron --> Lib
```

## Request Flow

A browser or API client hits the Worker. Non-API paths are served from static assets. API paths flow through `handleApi`, which performs route dispatch, and for `analyze`/`batch` runs API-key auth middleware (with sandbox fallback) before delegating to the prober. Responses are JSON for the API, HTML for reports, and XML/SVG for SEO artifacts.

```mermaid
sequenceDiagram
    participant C as Client (browser / app)
    participant W as Worker fetch (index.ts)
    participant R as routes.ts handleApi
    participant A as Auth middleware (authenticateApiKey)
    participant P as prober / seo / payments libs
    participant D as D1 database
    participant T as Target site (HTTPS)

    C->>W: GET/POST request
    alt static asset path
        W->>W: env.ASSETS.fetch(request)
        W-->>C: static asset
    else /api/v1/analyze or /api/v1/batch/analyze
        W->>R: handleApi(request)
        R->>A: authenticateApiKey(request)
        A->>D: getApiKey / getOrCreateSandboxKey
        D-->>A: key record (tier, quota)
        alt invalid key
            A-->>R: 401 Unauthorized
            R-->>C: 401 JSON
        else quota exceeded
            A-->>R: 429 Quota Exceeded
            R-->>C: 429 JSON
        else valid key
            A-->>R: ok + rate-limit headers
            R->>P: analyzeDomain(env, domain)
            P->>D: getCachedDomain(domain)
            alt cache hit
                D-->>P: cached analysis
            else cache miss
                P->>T: fetch https://domain (4.5s timeout)
                T-->>P: headers + HTML
                P->>P: matchSignatures / evaluateSecurity
                P->>D: cacheDomain(domain, result, 86400)
            end
            P-->>R: analysis result
            R->>D: incrementKeyUsage + logRequest
            R-->>C: 200 JSON (X-RateLimit-* headers)
        end
    else /api/v1/checkout/session
        R->>P: createStripeCheckoutSession(env, email, tier)
        P->>P: POST api.stripe.com/v1/checkout/sessions
        P-->>R: session.url
        R-->>C: 200 JSON { stripe_url }
    else /report/:domain
        R->>P: analyzeDomain + generateReportHTML
        R-->>C: text/html report
    else other API route
        R->>D: db read/write
        R-->>C: 200/404 JSON
    end
```

## Data Model

Seven D1 tables store API keys, cached analyses, request/visitor logs, tracked competitor domains, detected stack changes, and webhook delivery logs. There are no foreign-key constraints (SQLite/D1); relationships are by logical key (`api_key`, `user_email`, `domain`).

```mermaid
erDiagram
    api_keys {
        INTEGER id PK
        TEXT user_email
        TEXT key UK
        TEXT tier
        INTEGER monthly_quota
        INTEGER current_usage
        DATETIME reset_at
        DATETIME created_at
    }

    domain_cache {
        TEXT domain PK
        TEXT data
        DATETIME updated_at
        DATETIME expires_at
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
        TEXT stack_snapshot
        TEXT webhook_url
        DATETIME created_at
    }

    stack_changes {
        INTEGER id PK
        TEXT user_email
        TEXT domain
        TEXT added
        TEXT removed
        DATETIME created_at
    }

    webhook_logs {
        INTEGER id PK
        TEXT domain
        TEXT webhook_url
        INTEGER status
        DATETIME created_at
    }

    api_keys ||..o{ request_logs : "api_key = key"
    domain_cache ||..o{ request_logs : "domain"
    tracked_domains ||..o{ stack_changes : "user_email + domain"
    tracked_domains ||..o{ webhook_logs : "webhook_url"
```

Table responsibilities:

| Table | Purpose | Key columns |
| --- | --- | --- |
| `api_keys` | API key lifecycle, tier, monthly quota & usage | `key` (unique), `tier`, `monthly_quota`, `current_usage`, `reset_at` |
| `domain_cache` | 24h analysis cache (JSON blob per domain) | `domain` (PK), `data`, `expires_at` |
| `request_logs` | Per-request latency & status audit trail | `domain`, `api_key`, `response_time_ms`, `status_code` |
| `visitor_logs` | Dashboard visitor identification feed | `visitor_ip`, `domain`, `page_path`, `estimated_spend` |
| `tracked_domains` | Competitor alert subscriptions with stack snapshot | `user_email`, `domain`, `stack_snapshot`, `webhook_url` |
| `stack_changes` | Detected tech added/removed events | `user_email`, `domain`, `added`, `removed` |
| `webhook_logs` | Delivery outcome of webhook dispatches | `domain`, `webhook_url`, `status` |

## Cron Schedule

Two cron triggers are registered in `wrangler.toml` and dispatched in the `scheduled` handler of `index.ts`.

```mermaid
graph LR
    C30["*/30 * * * *<br/>every 30 min"] --> M1[runCacheMaintenance]
    M1 -->|cleanExpiredCache| D1[DELETE expired domain_cache rows]
    M1 -->|analyzeDomain x5| W1[Warm top POPULAR_DOMAINS]

    C0["0 * * * *<br/>hourly"] --> M2[runProdCron]
    M2 --> M1
    M2 -->|analyzeDomain x10| W2[Pre-index SEED_DOMAINS]
    M2 -->|for each tracked_domain| CHK[checkTrackedDomainForChanges]
    CHK -->|snapshot diff| SC[logStackChange if added/removed]
    CHK -->|changed + webhook_url| WH[POST stackradar.stack_changed webhook]
    SC --> D1
    WH --> D1
```

| Cron expression | Handler | Work |
| --- | --- | --- |
| `*/30 * * * *` | `runCacheMaintenance` | Purge expired cache rows; warm top 5 `POPULAR_DOMAINS` |
| `0 * * * *` | `runProdCron` | Cache maintenance + pre-index 10 `SEED_DOMAINS` + scan all `tracked_domains` for stack changes; dispatch `stackradar.stack_changed` webhooks |

## Deployment

CI runs unit + Workers tests and (on manual dispatch) a production E2E smoke suite. Deployment applies D1 migrations and publishes the Worker, after which the live `workers.dev` URL serves the new build.

```mermaid
flowchart TD
    Tag[git tag / push to master|main] --> CI[GitHub Actions CI]

    subgraph CI[CI jobs]
        T1[test-and-validate: npm test (Node 18/20)]
        T2[workers-test: workers npm test (vitest + miniflare)]
        T3[production-smoke: E2E vs live URL<br/>workflow_dispatch only]
    end
    T1 & T2 & T3 --> Migrate[wrangler d1 migrations apply<br/>DB=stackradar-db]
    Migrate --> Deploy[wrangler deploy]
    Deploy --> Live[https://stackradar.stackradarapp.workers.dev]
    Live --> Smoke[Manual E2E smoke suite]
```

## Module Map

| Module | Responsibility |
| --- | --- |
| `workers/src/index.ts` | Worker entry: `fetch` dispatch (API/SEO paths → `handleApi`, else static assets) and `scheduled` cron dispatch |
| `workers/src/routes.ts` | Route table: all API, report, and SEO endpoints; API-key auth middleware (`authenticateApiKey`), quota/rate-limit enforcement, JSON/HTML/XML/SVG responses |
| `workers/src/lib/db.ts` | All D1 access: keys, cache, request/visitor/webhook logging, tracked domains, stack changes, stats & admin queries |
| `workers/src/lib/prober.ts` | Domain analysis: normalize/safety-check domain, fetch target site (HTTPS→HTTP fallback, 4.5s timeout), security audit scoring, estimated spend + budget tier, cache read/write |
| `workers/src/lib/signatures.ts` | Tech fingerprint catalog: 585 lines of regex/header pattern matchers with category, confidence, and estimated monthly cost |
| `workers/src/lib/seo.ts` | SEO/SSR rendering: report HTML, sitemap.xml, robots.txt, feed.xml, badge SVG, `POPULAR_DOMAINS` seed list |
| `workers/src/lib/payments.ts` | Stripe Checkout session creation, LemonSqueezy HMAC signature verification, plan/tier config, key-activation email |
| `workers/src/lib/alerts.ts` | Competitor change detection: stack snapshot diffing, `logStackChange` on added/removed tech |
| `workers/src/lib/maintenance.ts` | Cron jobs: `runCacheMaintenance` and `runProdCron` (cache warm + pre-index + alert scan + webhook dispatch) |

## Endpoints

Main HTTP routes handled by `handleApi`:

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/sitemap.xml`, `/robots.txt`, `/feed.xml`, `/favicon.ico` | none | SEO/static SSR artifacts |
| GET | `/report/:domain` | none | Public HTML tech-stack report page |
| POST | `/api/v1/analyze` | API key | Analyze a single domain |
| POST | `/api/v1/batch/analyze` | API key | Analyze up to 50 domains (sequential, per-domain error isolation) |
| POST | `/api/v1/keys/generate` | none | Provision a new API key (email + tier) |
| GET | `/api/v1/keys/verify` | key param | Verify a key and return its record |
| GET | `/api/v1/badge/:domain.svg` | none | Shield-style tech grade badge SVG (cached 1h) |
| POST | `/api/v1/visitor/identify` | none | Identify a visitor's domain + estimated spend |
| GET | `/api/v1/visitor/feed` | none | Recent visitor identifications (max 30) |
| POST | `/api/v1/alerts/track` | none | Track a competitor domain (email, optional webhook) |
| GET | `/api/v1/alerts/changes` | email param | Stack change history for a user |
| GET | `/api/v1/alerts/list` | email param | Tracked domains for a user |
| POST | `/api/v1/webhooks/trigger` | none | Fire-and-forget `stackradar.domain_analyzed` webhook |
| POST | `/api/v1/checkout/session` | none | Stripe checkout (free tier short-circuits key creation) |
| POST | `/api/webhooks/checkout` | none | Payment webhook → provision API key + activation notice |
| GET | `/api/v1/system/stats` | none | Cache/key/request/latency stats |
| GET | `/api/v1/system/usage`, `/requests`, `/latency`, `/webhooks` | none | Admin dashboards data |

Auth is enforced via `authenticateApiKey`: `x-api-key` header, `key` query param, or `Authorization: Bearer`; missing keys fall back to a demo sandbox key.
