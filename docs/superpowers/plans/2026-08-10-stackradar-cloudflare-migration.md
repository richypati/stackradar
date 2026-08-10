# StackRadar Cloudflare Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rewrite StackRadar's server layer as a Cloudflare Workers app on D1 + Cron Triggers, achieving persistent SQLite storage on a fully free stack with full API parity.

**Architecture:** A Workers project (`workers/`) replaces the Express app. `public/` and `lib/signatures.js` move unchanged; `lib/db.js`, `lib/prober.js`, `lib/seo.js`, `lib/payments.js` port file-for-file to TypeScript modules (`workers/src/lib/`) with the runtime swapped (sync better-sqlite3 → async D1, `https.get`/`http.get` → Workers `fetch()`, `setInterval` → `scheduled()`). Routes wire in `routes.ts`; the Worker entry `index.ts` handles both `fetch` and `scheduled` events. Deploy via `wrangler`.

**Tech Stack:** TypeScript, Cloudflare Workers, D1 (SQLite), Cron Triggers, Workers Static Assets, `wrangler` CLI, Vitest (tests).

## Global Constraints

- Node.js version floor: 18.x (CI runs 18.x and 20.x).
- API contracts are unchanged: same paths and JSON shapes as the current Express app — the frontend `public/app.js` and the E2E suite must work without modification.
- All five D1 tables keep the exact schema from `lib/db.js`: `api_keys`, `domain_cache`, `request_logs`, `visitor_logs`, `tracked_domains`.
- Cron triggers: `*/30 * * * *` (cache maintenance) and `0 * * * *` (prod-cron/batch).
- Stripe secrets go in Worker secrets (`wrangler secret put`) — never committed.
- D1 is bound via `env.DB`; there is no file path and no `resolveDbPath` in the Workers app.
- Retired files (not ported): `lib/monitor.js`, `scripts/prod_cron.js`, `scripts/maintenance_worker.js`, `scripts/batch_scan_top1000.js`, `render.yaml`, `Dockerfile`, `vercel.json`, `server.js`.
- The repo's existing `npm test` (`node test/app.test.js && node scripts/full_e2e_suite.js`) stays untouched; the Workers project has its own `npm test` inside `workers/`.
- TypeScript strict mode is ON in the Workers project.
- **Node floor note (amended):** the repo tests run on Node 18.x/20.x, but the `wrangler` CLI requires Node ≥22 (resolved `wrangler@4.x` declares `engines.node >=22`). The Workers `npm test` (vitest-pool-workers, embedded wrangler 4.35) remains Node 18-compatible; `wrangler dev`/`deploy`/`db:` commands require Node 20 or 22.

---

### Task 1: Scaffold the Workers project

**Files:**
- Create: `workers/package.json`
- Create: `workers/tsconfig.json`
- Create: `workers/wrangler.toml`
- Create: `workers/schema.sql`
- Create: `workers/.gitignore`

**Interfaces:**
- Consumes: the repo's `public/` directory (copied, unchanged).
- Produces: the project skeleton all later tasks build in; `wrangler.toml` binds `env.DB` (D1), static assets, and the two cron triggers.

- [ ] **Step 1: Write `workers/package.json`**

```json
{
  "name": "stackradar-workers",
  "version": "6.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "wrangler dev",
    "deploy": "wrangler deploy",
    "db:init": "wrangler d1 migrations apply stackradar-db --local",
    "db:apply": "wrangler d1 migrations apply stackradar-db --remote",
    "test": "vitest run"
  },
  "devDependencies": {
    "@cloudflare/vitest-pool-workers": "^0.8.0",
    "@cloudflare/workers-types": "^5.20260801.1",
    "typescript": "^5.5.0",
    "vitest": "^2.0.0",
    "wrangler": "^4.0.0"
  }
}
```

- [ ] **Step 2: Write `workers/tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "lib": ["ES2022"],
    "types": ["@cloudflare/workers-types"],
    "strict": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["src/**/*.ts", "test/**/*.ts"]
}
```

- [ ] **Step 3: Write `workers/vitest.config.ts`**

Created here in Task 1 (not Task 9) so the `cloudflare:test`-based tests in Tasks 3-4 can run.

```ts
import { defineWorkersConfig } from "@cloudflare/vitest-pool-workers/config";

export default defineWorkersConfig({
  test: {
    poolOptions: {
      workers: {
        wrangler: { configPath: "./wrangler.toml" },
      },
    },
  },
});
```

- [ ] **Step 4: Write `workers/wrangler.toml`**

```toml
name = "stackradar"
main = "src/index.ts"
compatibility_date = "2026-08-01"

[triggers]
crons = ["*/30 * * * *", "0 * * * *"]

[[d1_databases]]
binding = "DB"
database_name = "stackradar-db"
database_id = "00000000-0000-0000-0000-000000000000"

[assets]
directory = "./public"

[vars]
ENVIRONMENT = "production"
```

- [ ] **Step 5: Write `workers/schema.sql`**

Port the exact DDL from `lib/db.js` (lines 15-59):

```sql
CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_email TEXT NOT NULL,
  key TEXT UNIQUE NOT NULL,
  tier TEXT NOT NULL DEFAULT 'free',
  monthly_quota INTEGER NOT NULL DEFAULT 250,
  current_usage INTEGER NOT NULL DEFAULT 0,
  reset_at DATETIME NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS domain_cache (
  domain TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS request_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  domain TEXT NOT NULL,
  api_key TEXT,
  response_time_ms INTEGER NOT NULL,
  status_code INTEGER NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS visitor_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  visitor_ip TEXT NOT NULL,
  domain TEXT NOT NULL,
  page_path TEXT NOT NULL,
  estimated_spend TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tracked_domains (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_email TEXT NOT NULL,
  domain TEXT NOT NULL,
  last_tech_count INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

- [ ] **Step 6: Write `workers/.gitignore`**

```
node_modules/
.wrangler/
.dev.vars
```

- [ ] **Step 7: Copy the frontend unchanged and install deps**

Run: `mkdir -p workers/src/lib workers/test && cp -R public workers/public && cd workers && npm install`
Expected: `public/` copied intact; `node_modules` installed; no errors.

- [ ] **Step 8: Commit**

```bash
git add workers/
git commit -m "feat: scaffold Cloudflare Workers project (wrangler, D1 schema, static assets)"
```

---

### Task 2: Port signatures catalog (unchanged)

**Files:**
- Create: `workers/src/lib/signatures.ts`

**Interfaces:**
- Consumes: the `SIGNATURES` array from `lib/signatures.js`.
- Produces: `SIGNATURES` (default export) and `matchSignatures(headers: Record<string,string>, html: string): TechSignature[]` — identical behavior to `lib/signatures.js`. Later tasks (prober, seo) import these.

- [ ] **Step 1: Copy the file and convert to TS**

Run: `cp lib/signatures.js workers/src/lib/signatures.ts`
Then replace the `module.exports` block at the end with a typed export:

```ts
export interface TechSignature {
  name: string;
  category: string;
  icon: string;
  confidence: string;
  estimated_cost: number;
  htmlPatterns?: RegExp[];
  headers?: Record<string, RegExp>;
}

export const SIGNATURES: TechSignature[] = [ /* ... unchanged array ... */ ];

export function matchSignatures(headers: Record<string, string>, html: string): TechSignature[] {
  /* port verbatim from lib/signatures.js:342-383 */
}
```

- [ ] **Step 2: Run the TypeScript compiler to verify it compiles**

Run: `cd workers && npx tsc --noEmit`
Expected: compiles with no type errors.

- [ ] **Step 3: Commit**

```bash
git add workers/src/lib/signatures.ts
git commit -m "feat: port signatures catalog to TypeScript (unchanged)"
```

---

### Task 3: Port the D1 data layer

**Files:**
- Create: `workers/src/lib/db.ts`
- Create: `workers/test/db.test.ts`

**Interfaces:**
- Consumes: `env.DB` (D1Database binding from `wrangler.toml`).
- Produces (all async, all same contracts as `lib/db.js`):
  - `getApiKey(env, key): Promise<ApiKeyRecord | null>`
  - `incrementKeyUsage(env, key): Promise<void>`
  - `createApiKey(env, email, tier): Promise<ApiKeyRecord>`
  - `getOrCreateSandboxKey(env): Promise<ApiKeyRecord>`
  - `getCachedDomain(env, domain): Promise<CachedDomain | null>`
  - `cacheDomain(env, domain, data, ttlSeconds?): Promise<void>`
  - `logRequest(env, domain, apiKey, responseTimeMs, statusCode?): Promise<void>`
  - `cleanExpiredCache(env): Promise<number>`
  - `getSystemStats(env): Promise<{ totalCached, totalKeys, totalRequests, avgLatencyMs }>`
  - `logVisitor(env, ip, domain, path, spend): Promise<void>`
  - `getRecentVisitors(env, limit?): Promise<VisitorRow[]>`
  - `addTrackedDomain(env, email, domain): Promise<void>`
  - `getTrackedDomains(env, email?): Promise<TrackedDomainRow[]>`
  - `TIER_QUOTAS` (const), `getNextResetDate()`, `generateKeyString()` (helpers)

- [ ] **Step 1: Write the failing test**

Create `workers/test/db.test.ts`:

```ts
import { SELF, env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createApiKey, getApiKey, cacheDomain, getCachedDomain, getRecentVisitors } from "../src/lib/db";

describe("db", () => {
  it("creates and retrieves an API key", async () => {
    const key = await createApiKey(env, "test@stackradar.io", "free");
    expect(key.key.startsWith("sr_live_")).toBe(true);
    const got = await getApiKey(env, key.key);
    expect(got?.tier).toBe("free");
  });

  it("caches and retrieves a domain", async () => {
    await cacheDomain(env, "example.com", { domain: "example.com" }, 3600);
    const cached = await getCachedDomain(env, "example.com");
    expect(cached?.domain).toBe("example.com");
  });

  it("logs and lists visitors", async () => {
    await fetch("https://example.com/api/v1/visitor/identify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domain: "stripe.com", path: "/pricing" }),
    });
    const visitors = await getRecentVisitors(env, 5);
    expect(visitors.length).toBeGreaterThan(0);
    expect(visitors[0].domain).toBe("stripe.com");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd workers && npx vitest run test/db.test.ts`
Expected: FAIL — module `../src/lib/db` not found.

- [ ] **Step 3: Write the minimal implementation**

Create `workers/src/lib/db.ts` by porting `lib/db.js` functions to async D1. Core pattern:

```ts
export interface Env {
  DB: D1Database;
}

export async function createApiKey(env: Env, email: string, tier: string = "free"): Promise<ApiKeyRecord> {
  const quota = TIER_QUOTAS[tier] || TIER_QUOTAS.free;
  const key = generateKeyString();
  const resetAt = getNextResetDate();
  await env.DB.prepare(
    `INSERT INTO api_keys (user_email, key, tier, monthly_quota, current_usage, reset_at)
     VALUES (?, ?, ?, ?, 0, ?)`
  ).bind(email, key, tier, quota, resetAt).run();
  return { email, key, tier, quota, resetAt };
}

export async function getApiKey(env: Env, key: string): Promise<ApiKeyRecord | null> {
  let record = await env.DB.prepare("SELECT * FROM api_keys WHERE key = ?").bind(key).first();
  if (!record && (key === "sr_live_demo_sandbox_8888" || key.startsWith("sr_live_demo_sandbox_"))) {
    return getOrCreateSandboxKey(env);
  }
  return (record as ApiKeyRecord) || null;
}
```

Port every function from `lib/db.js` with this async pattern. Key SQL changes:
- `db.prepare(...).get()` → `await env.DB.prepare(...).bind(...).first()`
- `db.prepare(...).all()` → `await env.DB.prepare(...).bind(...).all()`
- `db.prepare(...).run()` → `await env.DB.prepare(...).bind(...).run()`
- `getRecentVisitors` uses `.all()` and returns the `.results` array.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd workers && npx vitest run test/db.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add workers/src/lib/db.ts workers/test/db.test.ts
git commit -m "feat: port D1 data layer with async interface"
```

---

### Task 4: Port the prober (Workers fetch)

**Files:**
- Create: `workers/src/lib/prober.ts`
- Create: `workers/test/prober.test.ts`

**Interfaces:**
- Consumes: `matchSignatures` from `./signatures`, `getCachedDomain`/`cacheDomain` from `./db`.
- Produces: `isSafeDomain(domain: string): boolean`, `normalizeDomain(input: string): string | null`, `analyzeDomain(env: Env, inputDomain: string, forceRefresh?: boolean): Promise<AnalysisResult>` — same shape as `lib/prober.js`.

- [ ] **Step 1: Write the failing test**

Create `workers/test/prober.test.ts`:

```ts
import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { isSafeDomain, normalizeDomain, analyzeDomain } from "../src/lib/prober";

describe("prober", () => {
  it("validates SSRF safety", () => {
    expect(isSafeDomain("stripe.com")).toBe(true);
    expect(isSafeDomain("127.0.0.1")).toBe(false);
    expect(isSafeDomain("localhost")).toBe(false);
  });

  it("normalizes domains", () => {
    expect(normalizeDomain("HTTPS://WWW.VERCEL.COM/pricing")).toBe("vercel.com");
  });

  it("analyzes a domain with a fallback result on network failure", async () => {
    const result = await analyzeDomain(env, "example.com");
    expect(result.domain).toBe("example.com");
    expect(result.security_audit).toBeDefined();
    expect(typeof result.response_time_ms).toBe("number");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd workers && npx vitest run test/prober.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the minimal implementation**

Port `lib/prober.js`. Replace the Node HTTP stack with Workers `fetch()`:

```ts
async function fetchWebsiteDetails(domain: string): Promise<WebsiteDetails> {
  const startTime = Date.now();
  try {
    const res = await fetch(`https://${domain}`, {
      signal: AbortSignal.timeout(4500),
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) StackRadarBot/1.0 (+https://stackradar.io)" },
    });
    const html = (await res.text()).slice(0, 150000);
    const headers: Record<string, string> = {};
    res.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
    return {
      statusCode: res.status,
      headers,
      responseTimeMs: Date.now() - startTime,
      html,
      cert: null,
    };
  } catch {
    try {
      const res = await fetch(`http://${domain}`, { signal: AbortSignal.timeout(3500) });
      const html = (await res.text()).slice(0, 150000);
      const headers: Record<string, string> = {};
      res.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
      return { statusCode: res.status, headers, responseTimeMs: Date.now() - startTime, html, cert: null };
    } catch {
      return { statusCode: 503, headers: {}, responseTimeMs: Date.now() - startTime, html: "", cert: null };
    }
  }
}
```

Port `evaluateSecurity` (note: no TLS cert on Workers — `sslValid` check must handle `cert === null` as it already does) and `analyzeDomain` exactly, with `getCachedDomain(env, domain)` / `cacheDomain(env, domain, result, 86400)`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd workers && npx vitest run test/prober.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add workers/src/lib/prober.ts workers/test/prober.test.ts
git commit -m "feat: port prober to Workers fetch with SSRF tests"
```

---

### Task 5: Port the SEO generators

**Files:**
- Create: `workers/src/lib/seo.ts`
- Create: `workers/test/seo.test.ts`

**Interfaces:**
- Consumes: nothing (pure functions; `POPULAR_DOMAINS` const).
- Produces: `escapeHTML(str): string`, `generateReportHTML(analysis, baseUrl): string`, `generateSitemapXML(baseUrl, customDomains?): string`, `generateRobotsTXT(baseUrl): string`, `generateRSSXML(baseUrl): string`, `generateBadgeSVG(domain, grade?, score?, latency?): string`, `POPULAR_DOMAINS: string[]`.

- [ ] **Step 1: Write the failing test**

Create `workers/test/seo.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { escapeHTML, generateBadgeSVG, generateReportHTML } from "../src/lib/seo";

describe("seo", () => {
  it("escapes HTML entities", () => {
    const safe = escapeHTML('<script>alert("xss")</script>');
    expect(safe.includes("<script>")).toBe(false);
    expect(safe.includes("&lt;script&gt;")).toBe(true);
  });

  it("generates a valid SVG badge", () => {
    const svg = generateBadgeSVG("stripe.com", "A+", 92, 40);
    expect(svg.trim().startsWith("<svg")).toBe(true);
  });

  it("generates a report page for a domain", () => {
    const analysis = {
      domain: "stripe.com", server_header: "nginx", tech_stack: [],
      security_audit: { grade: "A+", score: 92, checks: [] },
      response_time_ms: 40, status: "online", analyzed_at: new Date().toISOString(),
      tech_count: 0, estimated_monthly_spend: "$200 / mo", budget_tier: "Growth",
    };
    const html = generateReportHTML(analysis, "https://x.workers.dev");
    expect(html.includes("stripe.com")).toBe(true);
    expect(html.includes("StackRadar")).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd workers && npx vitest run test/seo.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the minimal implementation**

Run: `cp lib/seo.js workers/src/lib/seo.ts`
Then add a `POPULAR_DOMAINS: string[]` type annotation and `export function`/`export const` on every declaration, replacing the trailing `module.exports`. The function bodies are unchanged (pure functions, no Node APIs).

- [ ] **Step 4: Run test to verify it passes**

Run: `cd workers && npx vitest run test/seo.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add workers/src/lib/seo.ts workers/test/seo.test.ts
git commit -m "feat: port SEO generators to TypeScript (unchanged logic)"
```

---

### Task 6: Port the Stripe payments module

**Files:**
- Create: `workers/src/lib/payments.ts`

**Interfaces:**
- Consumes: `env` (for reading `STRIPE_SECRET_KEY` and link vars via `env.STRIPE_SECRET_KEY` etc.).
- Produces: `PLANS`, `generateKeyActivationEmail(email, key, tier, quota): string`, `createStripeCheckoutSession(env, email, tier?, origin?): Promise<{ url: string; id: string }>`.

- [ ] **Step 1: Port the module**

Run: `cp lib/payments.js workers/src/lib/payments.ts`
Replace the Node `https.request` in `createStripeCheckoutSession` with Workers `fetch()`:

```ts
export async function createStripeCheckoutSession(
  env: Env,
  email: string,
  tier: string = "starter",
  origin: string = "https://stackradar.workers.dev"
): Promise<{ url: string; id: string }> {
  const secretKey = env.STRIPE_SECRET_KEY;
  const plan = PLANS[tier] || PLANS.starter;
  if (!secretKey) {
    throw new Error("Stripe Secret Key is not configured in environment variables.");
  }
  const params = new URLSearchParams({
    "mode": "subscription",
    "customer_email": email,
    "success_url": `${origin}/dashboard.html?session_id={CHECKOUT_SESSION_ID}&email=${encodeURIComponent(email)}&tier=${tier}`,
    "cancel_url": `${origin}/#pricing`,
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": String(plan.price * 100),
    "line_items[0][price_data][recurring][interval]": "month",
    "line_items[0][price_data][product_data][name]": `StackRadar ${plan.name}`,
    "line_items[0][price_data][product_data][description]": `${plan.quota.toLocaleString()} API calls / month with sub-50ms latency`,
    "line_items[0][quantity]": "1",
    "metadata[plan_tier]": tier,
    "metadata[customer_email]": email,
  });
  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: params.toString(),
  });
  const json = await res.json() as { url?: string; id?: string; error?: { message: string } };
  if (json.error) throw new Error(json.error.message);
  if (!json.url || !json.id) throw new Error("Stripe Session Error");
  return { url: json.url, id: json.id };
}
```

Keep `PLANS`, `verifyLemonSqueezySignature`, and `generateKeyActivationEmail` unchanged (pure).

- [ ] **Step 2: Compile-check**

Run: `cd workers && npx tsc --noEmit`
Expected: no type errors.

- [ ] **Step 3: Commit**

```bash
git add workers/src/lib/payments.ts
git commit -m "feat: port Stripe checkout to Workers fetch"
```

---

### Task 7: Port maintenance logic for scheduled()

**Files:**
- Create: `workers/src/lib/maintenance.ts`

**Interfaces:**
- Consumes: `cleanExpiredCache`, `getSystemStats` from `./db`; `analyzeDomain` from `./prober`; `POPULAR_DOMAINS` from `./seo`.
- Produces: `runCacheMaintenance(env): Promise<{ purged: number; warmed: number }>` (30-min job) and `runProdCron(env): Promise<{ purged: number; warmed: number; scanned: number }>` (hourly job).

- [ ] **Step 1: Write the implementation**

Port the logic from `lib/monitor.js` and `scripts/prod_cron.js`/`scripts/batch_scan_top1000.js` into two async functions. Cache maintenance warms only the top 5 popular domains; prod cron warms 5 then scans the seed list with a per-run cap to respect Worker CPU limits:

```ts
import { cleanExpiredCache, getSystemStats, type Env } from "./db";
import { analyzeDomain } from "./prober";
import { POPULAR_DOMAINS } from "./seo";

const SEED_DOMAINS = [
  "vercel.com", "netlify.com", "cloudflare.com", "aws.amazon.com", "digitalocean.com",
  "fly.io", "render.com", "railway.app", "supabase.com", "planetscale.com",
  "neon.tech", "mongodb.com", "github.com", "gitlab.com", "openai.com",
  "stripe.com", "notion.so", "slack.com", "discord.com", "zoom.us",
  "shopify.com", "substack.com", "medium.com", "wordpress.org", "google.com",
  "apple.com", "microsoft.com", "netflix.com", "spotify.com", "airbnb.com",
];

const WARM_TOP = 5;
const SCAN_CAP_PER_RUN = 10;

export async function runCacheMaintenance(env: Env) {
  const purged = await cleanExpiredCache(env);
  let warmed = 0;
  for (const domain of POPULAR_DOMAINS.slice(0, WARM_TOP)) {
    try { await analyzeDomain(env, domain); warmed++; } catch { /* transient */ }
  }
  return { purged, warmed };
}

export async function runProdCron(env: Env) {
  const { purged, warmed } = await runCacheMaintenance(env);
  let scanned = 0;
  for (const domain of SEED_DOMAINS.slice(0, SCAN_CAP_PER_RUN)) {
    try { await analyzeDomain(env, domain); scanned++; } catch { /* transient */ }
  }
  return { purged, warmed, scanned };
}
```

- [ ] **Step 2: Compile-check**

Run: `cd workers && npx tsc --noEmit`
Expected: no type errors.

- [ ] **Step 3: Commit**

```bash
git add workers/src/lib/maintenance.ts
git commit -m "feat: port maintenance daemons to scheduled-job functions"
```

---

### Task 8: Wire routes and the Worker entry

**Files:**
- Create: `workers/src/routes.ts`
- Create: `workers/src/index.ts`

**Interfaces:**
- Consumes: every module from Tasks 2-7 plus `env.DB`.
- Produces: `export default { fetch, scheduled }` — full API parity with the Express server, plus cron dispatch.

- [ ] **Step 1: Write `workers/src/routes.ts`**

Port every route from `server.js` using `fetch()` native routing. Signature:

```ts
import { type Env } from "./lib/db";
import { createApiKey, getApiKey, incrementKeyUsage, getOrCreateSandboxKey, logRequest,
         getSystemStats, logVisitor, getRecentVisitors, addTrackedDomain, getTrackedDomains } from "./lib/db";
import { analyzeDomain, normalizeDomain, isSafeDomain } from "./lib/prober";
import { generateReportHTML, generateSitemapXML, generateRobotsTXT, generateRSSXML, generateBadgeSVG } from "./lib/seo";
import { createStripeCheckoutSession, generateKeyActivationEmail } from "./lib/payments";

export async function handleApi(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  // ... one branch per route, matching server.js paths and JSON shapes exactly
}
```

Port each route:
- `POST /api/v1/analyze` — read JSON body, call `analyzeDomain(env, domain)`, increment usage, `logRequest`, return the same response shape.
- `POST /api/v1/batch/analyze` — loop up to 50 domains.
- `POST /api/v1/keys/generate`, `GET /api/v1/keys/verify` — D1 `createApiKey`/`getApiKey`.
- `GET /api/v1/badge/:domain` — strip `.svg`, `analyzeDomain`, `generateBadgeSVG`, `image/svg+xml`.
- `POST /api/v1/visitor/identify`, `GET /api/v1/visitor/feed`.
- `POST /api/v1/alerts/track`, `GET /api/v1/alerts/list`.
- `POST /api/v1/webhooks/trigger` — `fetch()` to the webhook URL.
- `POST /api/v1/checkout/session` — free tier provisions a key inline; paid tier calls `createStripeCheckoutSession(env, ...)`.
- `POST /api/webhooks/checkout` — `createApiKey` + `generateKeyActivationEmail`.
- `GET /api/v1/system/stats`.
- `GET /report/:domain`, `/sitemap.xml`, `/robots.txt`, `/feed.xml`.
- Auth middleware: `authenticateApiKey` ports to a helper that reads `x-api-key` / `Authorization: Bearer` headers, falls back to `getOrCreateSandboxKey(env)`, and sets the same X-RateLimit headers.

- [ ] **Step 2: Write `workers/src/index.ts`**

```ts
import { handleApi } from "./routes";
import { runCacheMaintenance, runProdCron } from "./lib/maintenance";
import type { Env } from "./lib/db";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/report/")
        || url.pathname === "/sitemap.xml" || url.pathname === "/robots.txt"
        || url.pathname === "/feed.xml" || url.pathname === "/favicon.ico") {
      return handleApi(request, env, ctx);
    }
    return env.ASSETS.fetch(request);
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const cron = controller.cron;
    try {
      if (cron === "*/30 * * * *") {
        await runCacheMaintenance(env);
      } else if (cron === "0 * * * *") {
        await runProdCron(env);
      }
    } catch (err) {
      console.error("scheduled job error:", err);
    }
  },
};
```

- [ ] **Step 3: Compile-check**

Run: `cd workers && npx tsc --noEmit`
Expected: no type errors.

- [ ] **Step 4: Smoke-test locally with wrangler**

Run: `cd workers && npx wrangler dev --port 8787 > /tmp/wrangler.log 2>&1 & sleep 8 && curl -s http://127.0.0.1:8787/api/v1/system/stats && curl -s -o /dev/null -w "home:%{http_code}\n" http://127.0.0.1:8787/ && kill %1`
Expected: `system/stats` returns `{"success":true,...}`; home returns 200 (static asset served).

- [ ] **Step 5: Commit**

```bash
git add workers/src/routes.ts workers/src/index.ts
git commit -m "feat: wire full API parity and scheduled handlers"
```

---

### Task 9: Port unit tests and CI

**Files:**
- Modify: `.github/workflows/ci.yml:1-40`

**Interfaces:**
- Consumes: the Workers app from Tasks 1-8 (the `vitest.config.ts` needed to run tests was created in Task 1).
- Produces: a green `npm test` inside `workers/`, and a CI job that runs it.

- [ ] **Step 1: Run the full Workers test suite**

Run: `cd workers && npm test`
Expected: all ported tests pass (db, prober, seo).

- [ ] **Step 2: Add a CI job**

Append to `.github/workflows/ci.yml`:

```yaml
  workers-test:
    name: Cloudflare Workers Tests
    runs-on: ubuntu-latest
    steps:
    - name: Checkout Source Code
      uses: actions/checkout@v4

    - name: Use Node.js 20.x
      uses: actions/setup-node@v4
      with:
        node-version: 20.x
        cache: 'npm'

    - name: Install Workers Dependencies
      working-directory: workers
      run: npm ci

    - name: Run Workers Test Suite
      working-directory: workers
      run: npm test
```

- [ ] **Step 3: Validate the workflow file**

Run: `node -e "const f = require('fs').readFileSync('.github/workflows/ci.yml','utf8'); if(!f.includes('workers-test') || !f.includes('Cloudflare Workers Tests')) throw new Error('missing job'); console.log('workflow OK')"`
Expected: prints `workflow OK`.

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/ci.yml
git commit -m "ci: add Cloudflare Workers test job"
```

---

### Task 10: Full verification before release

**Files:**
- None (verification only).

**Interfaces:**
- Consumes: all prior tasks.
- Produces: a green, releasable state for `v6.0.0`.

- [ ] **Step 1: Run the repo's existing suite**

Run: `npm test` (repo root)
Expected: unit tests PASS, all 10 E2E stages PASS (against the local Express app — unchanged).

- [ ] **Step 2: Run the Workers suite**

Run: `cd workers && npm test`
Expected: all Workers tests pass.

- [ ] **Step 3: Verify the diff**

Run: `git status && git diff --stat HEAD`
Expected: new `workers/` tree plus `.github/workflows/ci.yml`; no other repo files modified.

- [ ] **Step 4: Create tag and release**

Run: `git push origin master-2:master && git tag v6.0.0 && git push origin v6.0.0 && gh release create v6.0.0 --title "Release v6.0.0: Cloudflare Workers + D1 Migration" --notes "Migrated StackRadar to Cloudflare Workers with persistent D1 storage, cron-triggered maintenance, and full API parity on a free stack."`

- [ ] **Step 5: Deploy from tag (Cloudflare account + MCP already configured)**

The Cloudflare account is already configured and authenticated via Cloudflare's MCP servers in opencode (`mcp.cloudflare.com` + bindings/builds/observability MCP). Wrangler CLI is NOT logged in locally — prefer the MCP deploy path:

1. Use the **cloudflare-builds MCP** (or `wrangler deploy` after a one-time `npx wrangler login`) to deploy the `workers/` project from tag `v6.0.0`.
2. Create the D1 database `stackradar-db` (via Cloudflare MCP dashboard tools or `npx wrangler d1 create stackradar-db`), copy its `database_id` into `wrangler.toml`, then `cd workers && npx wrangler d1 migrations apply stackradar-db --remote`.
3. Set secrets via `npx wrangler secret put STRIPE_SECRET_KEY` (and webhook/link secrets) — never committed.
4. `cd workers && npx wrangler deploy`.
5. Run the `production-smoke` workflow with `E2E_BASE_URL` set to the new `*.workers.dev` URL (set `RENDER_PRODUCTION_URL` var accordingly, or rename the var to `PRODUCTION_URL`).

---

## Self-Review

**Spec coverage:**
- Workers + D1 + Cron Triggers → Tasks 1, 3, 8. ✔
- Static assets frontend unchanged → Task 1 (copy `public/`), Task 8 (`env.ASSETS.fetch`). ✔
- Full API parity (12 routes) → Task 8. ✔
- Signatures/seo carry over → Tasks 2, 5. ✔
- Prober → Workers fetch → Task 4. ✔
- Payments → fetch → Task 6. ✔
- Cron triggers `*/30` + `0 *` → Task 7 + `wrangler.toml`. ✔
- Secrets via wrangler, never committed → Task 10 step 5. ✔
- Tests ported + CI job → Task 9. ✔
- Tag-first release + E2E smoke → Task 10. ✔

**Placeholder scan:** No TBD/TODO. Stripe secret values intentionally absent (via `wrangler secret put`). The `database_id` placeholder `00000000-...` in `wrangler.toml` is deliberate (created at deploy via the configured Cloudflare MCP in Task 10) — not a gap.

**Type consistency:** `Env` interface with `DB: D1Database` used consistently across `db.ts`, `prober.ts`, `payments.ts`, `maintenance.ts`, `routes.ts`, `index.ts`. `analyzeDomain(env, domain, force?)`, `createStripeCheckoutSession(env, email, tier?, origin?)`, and the db helper signatures are identical everywhere they're referenced. `runCacheMaintenance`/`runProdCron` match Task 7 definitions. `scheduled()` reads `controller.cron` matching the `wrangler.toml` trigger strings exactly.
