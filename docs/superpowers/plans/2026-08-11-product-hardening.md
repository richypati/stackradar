# StackRadar Product-Hardening Roadmap (from B2B customer feedback)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn StackRadar from a polished demo into a product a serious B2B customer will pay for — honest data, real security, accounts, deeper intelligence, integrations, and a single canonical runtime.

**Architecture:** Six independent phases, each fully shippable and testable on its own. Phases 0–1 are fast, high-trust wins (repositioning + payment/security hardening). Phase 2 adds the account layer. Phase 3 deepens the intelligence core. Phase 4 adds data export/integrations. Phase 5 consolidates the dual-runtime drift. The Cloudflare Worker is production-canonical; the Express build stays as the fast local test harness, kept in parity via a contract test suite. **Do not skip tests** — every task is TDD (failing test → implementation → green → commit).

**Tech Stack:** TypeScript/ESM on Cloudflare Workers (D1, KV, Workers Assets), Express 4 + better-sqlite3 for the local harness, vitest + miniflare for Worker tests, Node test scripts (assert) for the Express harness, Node ≥ 20.

## Global Constraints

- **Two runtimes must not drift further.** Every data contract change lands on BOTH runtimes in the same task. The Worker is canonical; the Express build mirrors it.
- **Frontend is duplicated in `public/` (Express) and `workers/public` (production assets) — and the two copies have already drifted** (e.g. `workers/public/badges.html` has no twin; every file differs). UI tasks MUST edit BOTH directories to identical content, and the test step of every UI task asserts the two copies match (see Task 5.4 for the permanent de-duplication).
- **Backward compatibility on the JSON API.** `AnalysisResult` keeps `estimated_monthly_spend`, `budget_tier`, `total_cost_usd`, and `security_audit` unchanged; new fields are additive.
- **All outbound probing stays SSRF-safe.** No change may bypass `normalizeDomain` / `isSafeDomain`.
- **Never log or return raw API keys** (v6.1.0 rule). Webhook secrets live in env/secrets only.
- **Test budget:** each task's suite must pass via `npm test` (Express) and `workers/ npm test` (Worker) before the task is committed.
- **Versioning:** feature work ships under v6.3.0; repo already tags `v6.2.1`.
- **No new runtime dependencies for the Worker** (only stdlib + Cloudflare bindings). Express may use existing deps only (`bcryptjs`/`jsonwebtoken` are new — use built-in `crypto.scrypt` + random tokens instead to avoid new deps).

---

## Phase 0 — Honesty & Trust (repositioning + data provenance)

Goal: no claim on the site or API is stronger than the data behind it. Highest trust-recovery value per unit of work.

### Task 0.1: Reposition "security audit" as a header inspection

**Files:**
- Modify: `workers/src/lib/prober.ts` (evaluateSecurity return), `lib/prober.js`
- Modify: `workers/src/lib/seo.ts`, `lib/seo.js` (report copy: `<title>` "SSL Security Audit", `<h2>Security & HTTP Header Audit</h2>` at seo.ts:146, grade-label)
- Modify: `public/app.js` **and** `workers/public/app.js` (grade-box label `Security (${score}/100)` → `Header Check (${score}/100)`, hero badge text)
- Modify: `public/index.html` **and** `workers/public/index.html` (feature-card copy)
- Modify: `scripts/full_e2e_suite.js` (stage-1 assertion — see Step 4)
- Test: `workers/test/prober.test.ts`, `test/lib.test.js`

> Note: there is NO `public/report.html` — the report page is server-rendered from `seo.ts`/`seo.js`. Do not edit a file that does not exist.

**Interfaces:**
- Produces: `SecurityAudit` gains `assessment_type: "header_inspection"` and `label: string`.

- [ ] **Step 1: Write the failing test**

In `workers/test/prober.test.ts` add:

```ts
import { evaluateSecurity } from "../src/lib/prober";

test("security audit is labeled as header inspection", () => {
  const audit = evaluateSecurity({}, null);
  expect(audit.assessment_type).toBe("header_inspection");
  expect(audit.label).toContain("header inspection");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run test/prober.test.ts`
Expected: FAIL (`assessment_type` is `undefined`)

- [ ] **Step 3: Implement**

In `workers/src/lib/prober.ts`, add to the returned object in `evaluateSecurity`:

```ts
assessment_type: "header_inspection",
label: "HTTP header inspection (not a penetration test)",
```

Mirror in `lib/prober.js`. In both `seo.ts`/`seo.js`, change `<title>` from "Tech Stack, SSL Security Audit & API Report" to "Tech Stack, HTTP Header Check & API Report", the `<h2>` from "Security & HTTP Header Audit" to "HTTP Header Inspection", and render `label` under the section heading. In **both** `public/app.js` copies change the grade-box label and any `SECURITY` hero badge copy to `HEADER CHECK`.

- [ ] **Step 4: Update the E2E assertion and run to verify**

`scripts/full_e2e_suite.js` stage-1 asserts scan-result text `includes('SECURITY')` (line 109). Since we removed that string, update it to assert the honest label instead:

```js
await assert(text.toUpperCase().includes('HEADER'), 1, 'Scan results should render a header-check result');
```

Then run: `npx vitest run test/prober.test.ts`, `node test/lib.test.js`, `node scripts/full_e2e_suite.js`
Expected: PASS. (Also run `diff -rq public workers/public` and confirm the two public copies match.)

- [ ] **Step 5: Commit**

```bash
git add workers/src/lib/prober.ts workers/src/lib/seo.ts lib/prober.js lib/seo.js public/ workers/public/ workers/test/prober.test.ts test/lib.test.js scripts/full_e2e_suite.js
git commit -m "fix(report): label security check as header inspection"
```

### Task 0.2: Make the budget estimate transparent

**Files:**
- Modify: `workers/src/lib/prober.ts`, `lib/prober.js`
- Test: `workers/test/prober.test.ts`, `test/lib.test.js`

**Interfaces:**
- Produces: `computeBudgetModel(detectedTech: { name: string; estimated_cost?: number }[]): { estimated_total_usd: number; tier: string; confidence: "low" | "medium" | "high"; method: "catalog_estimate"; disclaimer: string }` — a pure function exported from both probers and called by `analyzeDomain`. Confidence: `"low"` when <3 techs matched, `"medium"` when 3–9, `"high"` when ≥10. `AnalysisResult.budget_model` is its return value; the legacy fields (`estimated_monthly_spend`, `budget_tier`, `total_cost_usd`) are unchanged.

- [ ] **Step 1: Write the failing test**

```ts
// workers/test/prober.test.ts
import { computeBudgetModel } from "../src/lib/prober";

test("budget estimate carries a transparent model + disclaimer", () => {
  const low = computeBudgetModel([{ name: "Next.js", estimated_cost: 200 }]);
  expect(low.estimated_total_usd).toBe(200);
  expect(low.tier).toBe("Bootstrap (<$800/mo)");
  expect(low.method).toBe("catalog_estimate");
  expect(low.confidence).toBe("low");
  expect(low.disclaimer).toContain("estimate");

  const high = computeBudgetModel(
    Array.from({ length: 10 }, (_, i) => ({ name: `T${i}`, estimated_cost: 1000 })),
  );
  expect(high.confidence).toBe("high");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run test/prober.test.ts`
Expected: FAIL (`computeBudgetModel` is not exported)

- [ ] **Step 3: Implement**

```ts
export function computeBudgetModel(detectedTech: { name: string; estimated_cost?: number }[]) {
  const totalCost = detectedTech.reduce((sum, t) => sum + (t.estimated_cost || 0), 0);
  const tier = totalCost >= 3000 ? "Enterprise ($3,000+/mo)"
    : totalCost >= 800 ? "Growth ($800–$3,000/mo)" : "Bootstrap (<$800/mo)";
  const confidence = detectedTech.length >= 10 ? "high" : detectedTech.length >= 3 ? "medium" : "low";
  return {
    estimated_total_usd: totalCost,
    tier,
    confidence,
    method: "catalog_estimate" as const,
    disclaimer: "Estimated from a public signature catalog; not a verified spend figure.",
  };
}
```

Call `const budget_model = computeBudgetModel(detectedTech)` in `analyzeDomain` (both runtimes) and include `budget_model` in the returned result. Keep the legacy fields.

- [ ] **Step 4: Run to verify it passes** — `npx vitest run test/prober.test.ts`, `node test/lib.test.js`

- [ ] **Step 5: Commit** — `git commit -m "feat(report): transparent budget estimate model with confidence"`

### Task 0.3: Data provenance — expose scan age and next refresh

**Files:**
- Modify: `workers/src/lib/db.ts`, `lib/db.js` — `cacheDomain` stores `updated_at` as an **explicit ISO string** (both currently use `CURRENT_TIMESTAMP`, whose space format is unparseable for age math); Worker `getCachedDomain` (db.ts:142-152) currently returns ONLY the parsed JSON — it must also return `updated_at`
- Modify: `workers/src/lib/prober.ts`, `lib/prober.js` (result timestamps)
- Test: `workers/test/prober.test.ts`, `test/lib.test.js`

**Interfaces:**
- Produces: `AnalysisResult.data_age_ms: number`, `scanned_at: string`, `next_refresh_at: string` (ISO). `data_age_ms === 0` on a fresh scan; `> 0` when served from cache (elapsed since `updated_at`). `getCachedDomain` now returns `{ ...parsed, updated_at }`.

- [ ] **Step 1: Write the failing test**

```ts
// workers/test/prober.test.ts — uses the miniflare env (network falls back gracefully)
import { env } from "cloudflare:test";

test("cached result exposes data age and next refresh time", async () => {
  await analyzeDomain(env, "example.com");                 // fresh scan, cache miss
  const second = await analyzeDomain(env, "example.com");   // cache hit
  expect(second.cached).toBe(true);
  expect(typeof second.data_age_ms).toBe("number");
  expect(new Date(second.next_refresh_at) > new Date(second.scanned_at)).toBe(true);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run test/prober.test.ts`
Expected: FAIL (`data_age_ms` undefined because `getCachedDomain` returns no `updated_at`)

- [ ] **Step 3: Implement**

In `workers/src/lib/db.ts`:

```ts
export async function cacheDomain(env: Env, domain: string, data: unknown, ttlSeconds = 86400): Promise<void> {
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  const domainClean = domain.toLowerCase().trim();
  const jsonStr = JSON.stringify(data);
  await env.DB.prepare(
    `INSERT INTO domain_cache (domain, data, updated_at, expires_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(domain) DO UPDATE SET
       data = excluded.data, updated_at = excluded.updated_at, expires_at = excluded.expires_at`
  ).bind(domainClean, jsonStr, now, expiresAt).run();
}
```

And in `getCachedDomain`, return the timestamp alongside the data:

```ts
const row = (await env.DB.prepare(
  "SELECT * FROM domain_cache WHERE domain = ? AND expires_at > ?"
).bind(domain.toLowerCase().trim(), new Date().toISOString()).first()) as { data: string; updated_at: string } | null;
if (!row) return null;
try { return { ...(JSON.parse(row.data) as CachedDomain), updated_at: row.updated_at }; }
catch { return null; }
```

> Note: this also **fixes the live production bug** — Worker `getCachedDomain`/`cleanExpiredCache` still compare ISO `expires_at` against `CURRENT_TIMESTAMP` (db.ts:143, 177). Switch both to the `?` ISO binding, exactly as done here for `getCachedDomain` and in the Express fix already shipped.

Then in `workers/src/lib/prober.ts`:

```ts
if (cached) {
  const scanned = new Date(cached.updated_at as string).getTime();
  const age = Date.now() - scanned;
  return {
    ...cached, cached: true,
    data_age_ms: age,
    scanned_at: new Date(scanned).toISOString(),
    next_refresh_at: new Date(scanned + 86400_000).toISOString(),
  };
}
// fresh-scan branch:
data_age_ms: 0,
scanned_at: new Date().toISOString(),
next_refresh_at: new Date(Date.now() + 86400_000).toISOString(),
```

Mirror in Express (`lib/db.js` `cacheDomain` already stores ISO? — no: it uses `CURRENT_TIMESTAMP` for `updated_at`; change to explicit ISO, and `getCachedDomain` already returns the full row including `updated_at`). Compute the same three fields in `lib/prober.js`.

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run test/prober.test.ts`, `node test/lib.test.js`, `node test/api.test.js`
Expected: PASS

- [ ] **Step 5: Commit** — `git commit -m "feat(api): expose data_age_ms, scanned_at, next_refresh_at; fix worker cache expiry"`

### Task 0.4: Rename "Reverse IP Visitor ID" to an honest "Visitor Activity Feed"

**Files:**
- Modify: `public/radar.html` **and** `workers/public/radar.html` (title, `<h1>`, feature copy; the embed `<pre>` at radar.html:48)
- Modify: `public/radar.js` **and** `workers/public/radar.js` — **stale host bug:** both hardcode `https://hopeful-chandrasekhar.vercel.app/api/v1/visitor/identify`; point them at the production origin (relative `/api/v1/visitor/identify` is simplest, since the script is served from the same host)
- Modify: `public/index.html` **and** `workers/public/index.html`, `README.md`, `docs/ARCHITECTURE.md`
- Test: `test/api.test.js` (assert the API keeps returning `identified_domain`; no behavior change)

- [ ] **Step 1: Write the failing test**

```ts
test("visitor feed endpoint is still compatible", async () => {
  const feed = await fetch(`${BASE_URL}/api/v1/visitor/feed`);
  const json = await feed.json();
  assert.strictEqual(json.success, true);
});
```

(Already covered by the suite; this step is documentation-only — assert it still passes.)

- [ ] **Step 2: Run** `node test/api.test.js` — PASS (regression guard)

- [ ] **Step 3: Implement** — Replace marketing copy "Reverse IP Anonymous Visitor Identifier/Radar" with "Visitor Activity Feed — tracks which domains hit your site (IP + page + estimated spend)". Update both `radar.html` files (title, `<h1>` "Reverse IP Anonymous Website Visitor Radar", description, embed card heading) and the hero copy in both `index.html` files. Fix the stale embed host in both `radar.js` files and both `radar.html` embed snippets to a relative `/radar.js`. Update `README.md` bullet and `docs/ARCHITECTURE.md` §"visitor_logs". Do NOT rename the API route (backward compat).

- [ ] **Step 4: Run** `node test/api.test.js`, then `diff -rq public workers/public` — both PASS (copies identical, endpoint compatible)

- [ ] **Step 5: Commit** — `git commit -m "docs: honest positioning for visitor activity feed; fix stale embed host"`

### Task 0.5: Privacy — policy page, retention, and purge endpoint

**Files:**
- Create: `public/privacy.html` **and** `workers/public/privacy.html`
- Modify: `public/index.html` **and** `workers/public/index.html` (footer link)
- Modify: `workers/src/routes.ts`, `server.js`
- Modify: `workers/src/lib/db.ts`, `lib/db.js` — `logVisitor` must store `created_at` as an **explicit ISO string** (currently relies on `DEFAULT CURRENT_TIMESTAMP`, whose space format breaks ISO comparisons — same bug family as the cache expiry); add `purgeOldVisitors`, `deleteVisitorRows`
- Test: `test/api.test.js`, `workers/test/db.test.ts`

**Interfaces:**
- Produces: `DELETE /api/v1/privacy/visitors` (body `{ ip }` optional; with no body purges older than `PRIVACY_RETENTION_DAYS`); env `PRIVACY_RETENTION_DAYS` (default 90). New db functions `purgeOldVisitors(env, retentionDays)` and `deleteVisitorRows(env, ip?)`.

- [ ] **Step 1: Write the failing test**

```ts
// workers/test/db.test.ts
test("purge removes visitors older than retention window", async () => {
  await logVisitor(env, "203.0.113.9", "a.com", "/", "$0 / mo");
  const purged = await purgeOldVisitors(env, 0); // 0 days -> everything expired
  expect(purged).toBeGreaterThanOrEqual(1);
});
```

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement**

```ts
// db.ts — ISO timestamps end-to-end
export async function logVisitor(env: Env, ip: string, domain: string, path: string, spend?: string): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO visitor_logs (visitor_ip, domain, page_path, estimated_spend, created_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(ip, domain, path, spend ?? null, new Date().toISOString()).run();
}
export async function purgeOldVisitors(env: Env, retentionDays: number) {
  const cutoff = new Date(Date.now() - retentionDays * 86400_000).toISOString();
  const res = await env.DB.prepare("DELETE FROM visitor_logs WHERE created_at < ?").bind(cutoff).run();
  return res.meta.changes;
}
export async function deleteVisitorRows(env: Env, ip?: string) {
  const sql = ip
    ? env.DB.prepare("DELETE FROM visitor_logs WHERE visitor_ip = ?").bind(ip)
    : env.DB.prepare("DELETE FROM visitor_logs");
  const res = await sql.run();
  return res.meta.changes;
}
```

Route: `DELETE /api/v1/privacy/visitors` → `deleteVisitorRows(env, body.ip)` or `purgeOldVisitors(env, PRIVACY_RETENTION_DAYS)`. Mirror in Express (same SQL through `better-sqlite3`; `logVisitor` also gains the explicit ISO `created_at`). Write both `privacy.html` copies (what data is stored, retention 90 days, how to delete) and link them in both footers.

- [ ] **Step 4: Run to verify it passes** — `node test/api.test.js`, `npx vitest run test/db.test.ts`, `diff -rq public workers/public`

- [ ] **Step 5: Commit** — `git commit -m "feat(privacy): retention window + purge endpoint + policy page"`

### Task 0.6: Visitor-feed privacy consent on the embed snippet

**Files:**
- Modify: `public/radar.js` **and** `workers/public/radar.js` (honor a `data-stackradar-consent="true"` attribute on the `<script>` tag before calling `/api/v1/visitor/identify`)
- Modify: `public/radar.html` **and** `workers/public/radar.html` — give the embed `<pre>` (currently a plain `<pre class="code-block">` at radar.html:48) an `id="radar-embed-code"`, and add a consent toggle checkbox (default OFF) that regenerates the snippet with/without the `data-stackradar-consent` attribute
- Test: `scripts/full_e2e_suite.js` stage 4 (add assertion on `#radar-embed-code`)

- [ ] **Step 1: Write the failing test**

In stage 4 of `full_e2e_suite.js`, after the existing feed assertions:

```js
const snippet = await page.$eval('#radar-embed-code', el => el.textContent || '');
assert(snippet.includes('consent'), 4, 'embed snippet should include a consent flag');
assert(!snippet.includes('hopeful-chandrasekhar.vercel.app'), 4, 'embed snippet must use the relative production host');
```

- [ ] **Step 2: Run to verify it fails** (element `#radar-embed-code` does not exist yet)

- [ ] **Step 3: Implement** — in both `radar.html` copies add `id="radar-embed-code"` to the embed `<pre>`, a `<label>` with a consent checkbox defaulting to OFF, and a small inline script that toggles `data-stackradar-consent="true"` on/off in the snippet; in both `radar.js` copies read `document.currentScript?.dataset.stackradarConsent === "true"` before POSTing, and keep the endpoint at the **absolute production URL** `https://stackradar.stackradarapp.workers.dev/api/v1/visitor/identify` (Task 0.4 ruling — do NOT revert to host-relative).

- [ ] **Step 4: Run** `node scripts/full_e2e_suite.js`, `diff -rq public workers/public` — PASS

- [ ] **Step 5: Commit** — `git commit -m "feat(radar): opt-in consent for visitor identification"`

### Task 0.7: Allow cross-origin visitor identification (CORS on the Worker)

> Added during execution: the third-party embed in Tasks 0.4/0.6 POSTs cross-origin to `https://stackradar.stackradarapp.workers.dev/api/v1/visitor/identify`, but the Worker sets no CORS headers and has no OPTIONS/preflight handler — browsers block the request. The Express build already uses `cors()` (open), so this is Worker-only.

**Files:**
- Modify: `workers/src/routes.ts` (handle `OPTIONS` preflight; add `Access-Control-Allow-Origin` + related headers to the visitor identify/feed responses)
- Test: `workers/test/dashboard.test.ts` (or a new `workers/test/cors.test.ts`)

**Interfaces:**
- Produces: `OPTIONS /api/v1/visitor/identify` → 204 with `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: POST, GET, OPTIONS`, `Access-Control-Allow-Headers: Content-Type`; all `/api/v1/visitor/*` responses include `Access-Control-Allow-Origin: *`.

- [ ] **Step 1: Write the failing test**

```ts
// workers/test/cors.test.ts
test("visitor identify allows cross-origin POSTs", async () => {
  const preflight = await SELF.fetch("https://stackradar.stackradarapp.workers.dev/api/v1/visitor/identify", {
    method: "OPTIONS",
    headers: { Origin: "https://customer.example.com", "Access-Control-Request-Method": "POST" },
  });
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
  const post = await SELF.fetch("https://stackradar.stackradarapp.workers.dev/api/v1/visitor/identify", {
    method: "POST",
    headers: { Origin: "https://customer.example.com", "Content-Type": "application/json" },
    body: JSON.stringify({ domain: "customer.example.com" }),
  });
  expect(post.headers.get("access-control-allow-origin")).toBe("*");
});
```

- [ ] **Step 2: Run to verify it fails** — `npx vitest run test/cors.test.ts` (preflight returns 404 today)

- [ ] **Step 3: Implement** — in `workers/src/routes.ts`, before the route table, short-circuit `OPTIONS` for `/api/v1/visitor/identify` and `/api/v1/visitor/feed` with a 204 preflight response; add `Access-Control-Allow-Origin: *` to the identify/feed response headers.

- [ ] **Step 4: Run to verify it passes** — `npx vitest run`, `npm test`

- [ ] **Step 5: Commit** — `git commit -m "fix(worker): CORS for cross-origin visitor identification"`

---

## Phase 1 — Payments & Security Hardening

Goal: no payment/security path is spoofable, and public read endpoints stop leaking data.

### Task 1.1: Verify webhook signatures before minting keys

**Files:**
- Modify: `workers/src/routes.ts` (`/api/webhooks/checkout`)
- Modify: `workers/src/lib/payments.ts` (export `verifyWebhookSignature`)
- Modify: `server.js`, `lib/payments.js` (same)
- Test: `test/stripe.test.js`, `test/api.test.js`, `workers/test/payments.test.ts`

**Interfaces:**
- Produces: `verifyWebhookSignature(rawBody: string, provider: "stripe"|"lemonsqueezy", sigHeader: string | null): boolean` — returns `true` when the secret is unconfigured (test mode) OR the HMAC matches. Stripe: `t=...` `v1=` format; LemonSqueezy: raw hex HMAC-SHA256 of the body.

- [ ] **Step 1: Write the failing test**

```ts
test("webhook with bad signature is rejected", async () => {
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
  const body = JSON.stringify({ customer_email: "x@y.io", plan_tier: "pro" });
  expect(verifyWebhookSignature(body, "stripe", "t=1,v1=deadbeef")).toBe(false);
});
```

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement**

```ts
// payments.ts
export function verifyWebhookSignature(rawBody: string, provider: "stripe" | "lemonsqueezy", sigHeader: string | null): boolean {
  const secret = provider === "stripe" ? process.env.STRIPE_WEBHOOK_SECRET : process.env.LS_WEBHOOK_SECRET;
  if (!secret || !sigHeader) return true; // test mode
  if (provider === "stripe") {
    const match = /t=(\d+),v1=([a-f0-9]+)/.exec(sigHeader);
    if (!match) return false;
    return timingSafeEqual(hmacSha256(secret, `${match[1]}.${rawBody}`), match[2]);
  }
  return verifyLemonSqueezySignature(rawBody, sigHeader, secret);
}
```

In `routes.ts`, read the raw body as text (`await request.text()`), compute `rawBody`, verify against `x-signature` (LemonSqueezy) / `stripe-signature` headers, and return **401** on mismatch. Parse JSON from the same raw text. Mirror in `server.js` (`req.rawBody` pattern). When secrets are unconfigured, behavior is unchanged (test mode).

- [ ] **Step 4: Run to verify it passes** — `node test/stripe.test.js`, `node test/api.test.js`, `npx vitest run test/payments.test.ts`

- [ ] **Step 5: Commit** — `git commit -m "fix(security): verify Stripe/LemonSqueezy webhook signatures"`

### Task 1.2: Rate-limit key minting endpoints

**Files:**
- Modify: `server.js` (add `webhookLimiter`), `workers/src/routes.ts`
- Modify: `workers/src/lib/db.ts` (add `rate_limits` D1 table + helpers) + migration `workers/migrations/0002_rate_limits.sql`
- Test: `test/api.test.js`, `workers/test/db.test.ts`

**Interfaces:**
- Produces: Worker helper `checkRateLimit(env, key: string, max: number, windowMs: number): Promise<boolean>` using table `rate_limits(scope TEXT PRIMARY KEY, count INTEGER, window_start INTEGER)`; applied to `/api/v1/keys/generate` (max 20/hour) and `/api/webhooks/checkout` (max 50/hour) keyed by IP.

- [ ] **Step 1: Write the failing test**

```ts
test("key generation is rate limited", async () => {
  for (let i = 0; i < 20; i++) await fetch("/api/v1/keys/generate", ...);
  const res = await fetch("/api/v1/keys/generate", ...);
  expect(res.status).toBe(429);
});
```

- [ ] **Step 2: Run to verify it fails** (currently always 200 on Worker)

- [ ] **Step 3: Implement** — D1 sliding-window counter (`window_start` in ms; new window resets count; `count >= max` → false). Wrap `/api/v1/keys/generate` in both runtimes (Express: `express-rate-limit` `max: 20, windowMs: 60*60*1000` on that path). On limit → 429 `{ error: "Too Many Requests" }`.

- [ ] **Step 4: Run to verify it passes** — `node test/api.test.js`, `npx vitest run test/db.test.ts`; then apply the new migration: `npx wrangler d1 migrations apply stackradar-db --remote`

- [ ] **Step 5: Commit** — `git commit -m "fix(security): rate-limit key minting and webhooks"`

### Task 1.3: Gate public read endpoints behind a valid key

**Files:**
- Modify: `workers/src/routes.ts`, `server.js`
- Test: `test/api.test.js`, `workers/test/dashboard.test.ts`

**Interfaces:**
- Produces: `authenticateApiKey` reused for `GET /api/v1/visitor/feed`, `GET /api/v1/alerts/list`, `GET /api/v1/alerts/changes`, `GET /api/v1/system/*`. No-key calls fall back to the sandbox key (still gated to sandbox data — i.e., the sandbox email owns the data). Responses 401 when a presented key is invalid.

- [ ] **Step 1: Write the failing test**

```ts
test("system stats require a valid key", async () => {
  const bad = await fetch(`${BASE_URL}/api/v1/system/stats`, { headers: { "x-api-key": "sr_live_bogus_0000" } });
  assert.strictEqual(bad.status, 401);
  const ok = await fetch(`${BASE_URL}/api/v1/system/stats`);
  assert.strictEqual(ok.status, 200); // sandbox fallback
});
```

- [ ] **Step 2: Run to verify it fails** (currently `bad` returns 200)

- [ ] **Step 3: Implement** — in both runtimes, add the auth middleware/await before those handlers; reuse existing sandbox fallback so the public dashboard keeps working.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit** — `git commit -m "fix(security): require valid key for read endpoints"`

### Task 1.4: Scope data ownership to the sandbox/demo user

**Files:**
- Modify: `workers/src/lib/db.ts`, `lib/db.js` (`getRecentVisitors`, `getTrackedDomains`, `getSystemStats` accept an owner filter)
- Modify: `workers/src/routes.ts`, `server.js`
- Test: `test/api.test.js`

**Interfaces:**
- Produces: `getRecentVisitors(env, limit, owner?)`, `getTrackedDomains(env, email, owner?)`; visitor rows gain `owner_email` (default `"demo@stackradar.io"`). Authenticated users only see their own rows.

- [ ] **Step 1: Write the failing test**

```ts
test("visitor rows are scoped to the owning account", async () => {
  await jpost('/api/v1/visitor/identify', { domain: 'stripe.com' }); // demo owner
  const feed = await fetch(`${BASE_URL}/api/v1/visitor/feed`);
  const json = await feed.json();
  assert.ok(json.data.every(v => v.owner_email === 'demo@stackradar.io'));
});
```

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement** — add `owner_email` column (migration `0003_owner.sql` for Worker, `ALTER TABLE` in Express bootstrap with try/catch), default to the authenticated user's email when a key is presented (map `api_keys.user_email`), else `"demo@stackradar.io"`. Filter all list queries by owner.

- [ ] **Step 4: Run to verify it passes** — then `npx wrangler d1 migrations apply stackradar-db --remote`

- [ ] **Step 5: Commit** — `git commit -m "fix(data): scope visitor/alert data to owner account"`

---

## Phase 2 — Accounts & Access Control

Goal: a real account layer so the "developer portal" is actually per-user and auditable.

### Task 2.1: Users, sessions, and auth endpoints

**Files:**
- Create: `workers/migrations/0004_accounts.sql`, Express bootstrap additions in `lib/db.js`
- Modify: `workers/src/lib/db.ts` (users/sessions CRUD), `lib/db.js`
- Create: `workers/src/lib/auth.ts`, `lib/auth.js` (password hash + token)
- Modify: `workers/src/routes.ts`, `server.js`
- Test: `test/api.test.js`, `workers/test/db.test.ts`

**Interfaces:**
- Tables: `users(id, email UNIQUE, password_hash, name, created_at)`; `sessions(token_hash PRIMARY KEY, user_id, expires_at)`.
- Endpoints: `POST /api/v1/auth/signup {email,password,name}` → 201 + session cookie; `POST /api/v1/auth/login` → 200 + cookie; `POST /api/v1/auth/logout`; `GET /api/v1/auth/me` → user object or 401.
- Helpers: `hashPassword(pw)` (Node `crypto.scrypt` / Worker WebCrypto PBKDF2, `salt:hash` format), `newSessionToken()` (32 random bytes hex), `setSessionCookie(response, token)` / `getSessionUser(request)`.

- [ ] **Step 1: Write the failing test**

```ts
test("signup, login, and me round-trip", async () => {
  const signup = await jpost('/api/v1/auth/signup', { email: 'a@b.io', password: 'pw-12345678', name: 'A' });
  assert.strictEqual(signup.status, 201);
  const login = await jpost('/api/v1/auth/login', { email: 'a@b.io', password: 'pw-12345678' });
  assert.strictEqual(login.status, 200);
  const cookie = login.headers.get('set-cookie');
  const me = await fetch(`${BASE_URL}/api/v1/auth/me`, { headers: { cookie } });
  assert.strictEqual(me.status, 200);
});
```

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement** — both runtimes; session cookie `sr_session` HttpOnly, SameSite=Lax, 30-day expiry; `GET /api/v1/auth/me` returns `{ id, email, name }`; reject signup for existing email (409); min password length 8.

- [ ] **Step 4: Run to verify it passes** — apply migration `0004_accounts.sql` to remote

- [ ] **Step 5: Commit** — `git commit -m "feat(accounts): signup/login/session auth endpoints"`

### Task 2.2: Per-account API key ownership

**Files:**
- Modify: `workers/migrations/0004_accounts.sql`, `lib/db.js` bootstrap
- Modify: `workers/src/lib/db.ts`, `lib/db.js` (`createApiKey(env, email, tier, userId?)`)
- Modify: `workers/src/routes.ts`, `server.js` (`/api/v1/keys/generate` links the logged-in user)
- Test: `test/api.test.js`

**Interfaces:**
- Produces: `api_keys.user_id` (nullable FK to users). `GET /api/v1/auth/me` includes `keys: [...]` for the user's own keys. Key listing/revoke: `DELETE /api/v1/keys/:id` (owner-only).

- [ ] **Step 1: Write the failing test**

```ts
test("generated keys are linked to the signed-in user", async () => {
  const login = await loginAs('owner@test.io', 'pw-12345678');
  const res = await jpost('/api/v1/keys/generate', { email: 'owner@test.io' }, { cookie: loginCookie });
  const me = await fetch(`${BASE_URL}/api/v1/auth/me`, { headers: { cookie: loginCookie } });
  const json = await me.json();
  assert.ok(json.keys.length >= 1);
});
```

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement** — `createApiKey` accepts `userId`; when a session cookie is present, link the key and record the email from the session (server-side, not from the body).

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit** — `git commit -m "feat(accounts): link API keys to user accounts + owner-only revoke"`

### Task 2.3: Auth-gated dashboard + audit log

**Files:**
- Create: `public/dashboard-auth.js` (thin: fetch `/auth/me`, redirect to `/?auth=1` when 401)
- Modify: `public/dashboard.html` (include the gate)
- Modify: `workers/src/lib/db.ts`, `lib/db.js` (`appendAuditLog`)
- Modify: `workers/src/routes.ts`, `server.js` (log signup/login/key-revoke to `audit_logs`)
- Test: `workers/test/dashboard.test.ts`, `test/api.test.js`

**Interfaces:**
- Table: `audit_logs(id, user_id, email, action, detail, created_at)`. Helper `appendAuditLog(env, {userId, email, action, detail})`.

- [ ] **Step 1: Write the failing test**

```ts
test("sensitive actions are audited", async () => {
  await jpost('/api/v1/auth/login', { email: 'a@b.io', password: 'pw-12345678' });
  const rows = await getAuditLogs(env, 'a@b.io');
  expect(rows.some(r => r.action === 'auth.login')).toBe(true);
});
```

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement** — audit `auth.signup`, `auth.login`, `keys.revoke`, `keys.generate`. Gate `dashboard.html` client-side via `/auth/me`.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit** — `git commit -m "feat(accounts): audit log + auth-gated dashboard"`

### Task 2.4: SSO (SAML/OIDC) — milestone gate

**Files:**
- Modify: `workers/src/routes.ts`, `server.js`
- Modify: `workers/src/lib/auth.ts`, `lib/auth.js`
- Test: `workers/test/dashboard.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
test("OIDC callback creates a user from claims", async () => {
  const res = await handleOidcCallback({ email: 'sso@corp.io', name: 'SSO User', sub: 'sub_1' });
  expect(res.status).toBe(302);
});
```

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement** — `GET /api/v1/auth/oidc/callback` (configurable issuer via `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` envs); creates/links the user by `email`, then issues a session. Document SAML via a SAML-to-OIDC bridge as the v2 path. **Milestone gate:** ship SSO only after Tasks 2.1–2.3 are in production and stable.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit** — `git commit -m "feat(accounts): OIDC SSO callback (config-driven)"`

---

## Phase 3 — Intelligence Depth

Goal: a catalog and accuracy story a real buyer can believe.

### Task 3.1: Expand the signature catalog (56 → 300+)

**Files:**
- Modify: `workers/src/lib/signatures.ts`
- Modify: `lib/signatures.js` (keep in sync, at least the shared subset)
- Test: `workers/test/signatures.test.ts`, `test/lib.test.js`

**Interfaces:**
- Produces: `SIGNATURES` grows to 300+ entries, each with `name`, `category`, `icon`, `confidence`, `estimated_cost`, plus new `source: string` and `evidence: string[]` (example header/HTML seen in the wild). New categories: data platforms, marketing automation, A/B testing, consent/legal, video/audio, observability, cloud providers, payment providers.

- [ ] **Step 1: Write the failing test**

```ts
test("catalog exceeds 300 matchers with source + evidence", () => {
  expect(SIGNATURES.length).toBeGreaterThan(300);
  for (const s of SIGNATURES) {
    expect(typeof s.source).toBe("string");
    expect(Array.isArray(s.evidence)).toBe(true);
  }
});
```

- [ ] **Step 2: Run to verify it fails** (currently 56)

- [ ] **Step 3: Implement** — add matchers in batches of ~50 per commit, using real-world header/HTML evidence (docs, popular frameworks' headers). No fabricated `estimated_cost` — mark unknown costs `0` and rely on the budget disclaimer.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit** — `git commit -m "feat(intel): expand catalog to 300+ signatures with evidence"` (one commit per batch of 50)

### Task 3.2: Accuracy harness against known sites

**Files:**
- Create: `workers/test/fixtures/known-sites.json` (e.g. `{"vercel.com": ["Vercel", "Next.js"], "wordpress.org": ["WordPress"], ...}`)
- Create: `workers/test/accuracy.test.ts`
- Modify: CI (`workers-test` job already runs vitest; no change needed)

- [ ] **Step 1: Write the failing test**

```ts
test("detects expected tech on known fixtures", async () => {
  const fixtures = JSON.parse(readFileSync("fixtures/known-sites.json"));
  for (const [domain, expected] of Object.entries(fixtures)) {
    const r = await analyzeDomain(env, domain, true);
    const names = r.tech_stack.map(t => t.name);
    for (const tech of expected) expect(names).toContain(tech);
  }
});
```

- [ ] **Step 2: Run to verify it fails** (fixture missing → error)

- [ ] **Step 3: Implement** — add fixtures for 25 well-known domains; the harness is network-gated (skip when `CI_SKIP_NETWORK=1`) but runs nightly; print precision/recall summary.

- [ ] **Step 4: Run to verify it passes** — `npx vitest run test/accuracy.test.ts`

- [ ] **Step 5: Commit** — `git commit -m "test(intel): accuracy harness against known sites"`

---

## Phase 4 — Integrations & Export

Goal: get the data into the buyer's pipeline, not just their browser.

### Task 4.1: CSV/JSON export API

**Files:**
- Modify: `workers/src/routes.ts`, `server.js`
- Modify: `workers/src/lib/seo.ts`, `lib/seo.js` (add `toCsv(results)`)
- Test: `test/api.test.js`

**Interfaces:**
- Produces: `GET /api/v1/export/analyses?key=...&since=<ISO>` → CSV of cached analyses for the authenticated user (headers: `domain,status,http_status,response_time_ms,tech_count,total_cost_usd,security_grade,server_header,scanned_at`). Returns `text/csv` with `Content-Disposition: attachment`.

- [ ] **Step 1: Write the failing test**

```ts
test("export returns CSV of cached analyses", async () => {
  const res = await fetch(`${BASE_URL}/api/v1/export/analyses`);
  assert.strictEqual(res.status, 200);
  const csv = await res.text();
  assert.ok(csv.startsWith('domain,status'));
  assert.ok(csv.includes('vercel.com'));
});
```

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement** — `toCsv` escapes commas/quotes; `since` filters by `scanned_at`; auth via `authenticateApiKey`.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit** — `git commit -m "feat(export): CSV export API for cached analyses"`

### Task 4.2: HubSpot/Salesforce adapters (REST, keyed)

**Files:**
- Create: `workers/src/lib/integrations.ts`, `lib/integrations.js`
- Modify: `workers/src/routes.ts`, `server.js`
- Test: `test/api.test.js`, `workers/test/db.test.ts`

**Interfaces:**
- Produces: `POST /api/v1/integrations/hubspot {objectType, domain}` → upserts a HubSpot contact/company using `HUBSPOT_API_KEY` (via HubSpot private-app API); `POST /api/v1/integrations/salesforce` analogous with `SALESFORCE_TOKEN` + `SALESFORCE_INSTANCE`. Both log to `webhook_logs` and return `{ success, status }`. Errors are non-fatal JSON 502s with the provider message.

- [ ] **Step 1: Write the failing test**

```ts
test("integration adapter rejects missing credentials with 502", async () => {
  const res = await jpost('/api/v1/integrations/hubspot', { objectType: 'company', domain: 'vercel.com' });
  assert.strictEqual(res.status, 502);
});
```

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement** — generic `pushToCrm(provider, payload)` with per-provider URL/header mapping; never log tokens.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit** — `git commit -m "feat(integrations): HubSpot + Salesforce adapters"`

### Task 4.3: Scheduled export (warehouse dump)

**Files:**
- Modify: `workers/src/lib/maintenance.ts` (add `runScheduledExport`), `scripts/prod_cron.js`
- Modify: `workers/wrangler.toml` (env `EXPORT_DEST_URL`)
- Test: `workers/test/db.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
test("scheduled export batches analyses to the destination", async () => {
  const sent = await runScheduledExport(env, "http://127.0.0.1:9/none");
  expect(sent).toBe(0); // unreachable dest -> 0 sent, no crash
});
```

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement** — hourly, `SELECT` all non-expired cached analyses, chunk into JSONL, POST to `EXPORT_DEST_URL` with `Authorization: Bearer EXPORT_TOKEN`; failures logged to `webhook_logs`, never fatal.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit** — `git commit -m "feat(export): scheduled JSONL warehouse dump"`

---

## Phase 5 — Runtime Consolidation

Goal: kill the split-brain so the most-tested code is the deployed code.

### Task 5.1: Port the three Express-only fixes to the Worker

> **Confirmed bug:** the Worker's `getCachedDomain` (db.ts:143) and `cleanExpiredCache` (db.ts:177) still compare ISO `expires_at` against SQLite `CURRENT_TIMESTAMP` — the exact cache-expiry bug already fixed on Express. This is live in production. (It is fixed as part of Task 0.3; this task adds the regression test so it stays fixed.)

**Files:**
- Modify: `workers/src/lib/prober.ts` (port stripping), `workers/src/lib/payments.ts` (timingSafeEqual length guard), `workers/src/lib/db.ts` (ISO comparison — already fixed in 0.3, verify)
- Test: `workers/test/prober.test.ts`, `workers/test/payments.test.ts`, `workers/test/db.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
test("normalizeDomain strips ports", () => {
  expect(normalizeDomain("example.com:8443")).toBe("example.com");
});
test("bad-length webhook signature returns false, not throw", () => {
  expect(verifyLemonSqueezySignature("{}", "deadbeef", "whsec_1")).toBe(false);
});
test("expired cache entries are never returned", async () => {
  await cacheDomain(env, "gone.example.com", { domain: "gone.example.com" }, -60); // negative TTL
  expect(await getCachedDomain(env, "gone.example.com")).toBeNull();
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run`
Expected: FAIL — ports not stripped, `verifyLemonSqueezySignature` throws on length mismatch, expired entry returned (cache bug).

- [ ] **Step 3: Implement** — port stripping in `normalizeDomain` (`domain.replace(/:\d+$/, "")` after the path strip); length guard in `verifyLemonSqueezySignature` (return `false` when `digest.length !== sig.length`); ISO-to-ISO comparisons in `getCachedDomain`/`cleanExpiredCache` (from Task 0.3).

- [ ] **Step 4: Run to verify they pass** — `npx vitest run`

- [ ] **Step 5: Commit** — `git commit -m "fix(worker): parity fixes (ports, HMAC length guard, cache expiry)"`

### Task 5.2: Contract test suite across runtimes

**Files:**
- Create: `test/contract.test.js` (runs against both an Express boot and `wrangler dev`)
- Modify: `package.json` (`test` script runs contract last)
- Test: `test/contract.test.js`

**Interfaces:**
- Produces: shared assertions: same status codes for all 20 routes, same `AnalysisResult` field set, same error shapes (`{error, message}`).

- [ ] **Step 1: Write the failing test**

```ts
test("both runtimes agree on route behavior", async () => {
  const [expr, worker] = await Promise.all([bootExpress(), bootWrangler()]);
  for (const path of SAMPLE_PATHS) {
    const a = await fetch(`${expr}/${path}`);
    const b = await fetch(`${worker}/${path}`);
    assert.strictEqual(a.status, b.status, `status mismatch on ${path}`);
  }
});
```

- [ ] **Step 2: Run to verify it fails** (drift surfaces, e.g. `alerts/changes`)

- [ ] **Step 3: Implement** — boot both runtimes; assert status + field parity; document any allowed drift in a comment.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit** — `git commit -m "test(contract): cross-runtime parity suite"`

### Task 5.3: Deprecate the split (decision + documentation)

**Files:**
- Modify: `README.md`, `docs/ARCHITECTURE.md`
- Create: `docs/runtime-strategy.md`

- [ ] **Step 1: Write the failing test** — no code test; assert the decision doc exists:

```bash
test -f docs/runtime-strategy.md
```

- [ ] **Step 2: Run** — the check FAILS (doc missing)

- [ ] **Step 3: Implement** — write `docs/runtime-strategy.md`: **recommendation = Express remains the dev/test harness, Worker is the single production runtime**, gatekeeping new features behind the contract suite; a timeline for moving the Express test suite to run in miniflare so production and tests share one codebase. Update README + ARCHITECTURE to state this explicitly.

- [ ] **Step 4: Run** — check passes

- [ ] **Step 5: Commit** — `git commit -m "docs(runtime): consolidate on Worker as canonical runtime"`

### Task 5.4: De-duplicate the frontend (two drifted `public/` copies)

> **Confirmed drift:** `public/` (Express, what `npm test` E2E validates) and `workers/public` (production assets) are independent copies that differ in **every file**; `workers/public/badges.html` has no twin. Production UI and tested UI are already different.

**Files:**
- Create: `scripts/sync_public.js` (one-way copy `workers/public → public`, with a `--check` mode that exits non-zero on drift)
- Modify: `package.json` (add `sync:public` and `check:public` scripts)
- Modify: `.github/workflows/ci.yml` (new `frontend-parity` job that runs `npm run check:public`)
- Test: `scripts/sync_public.js` (its own `--check` behavior) + existing suites

**Interfaces:**
- Produces: `node scripts/sync_public.js` (sync) and `node scripts/sync_public.js --check` (exit 1 with a diff summary if `workers/public` and `public` differ). Canonical source = `workers/public`.

- [ ] **Step 1: Write the failing test**

```bash
# manually introduce drift, then verify --check catches it
touch /tmp/parity-drift && printf 'x' >> workers/public/style.css
node scripts/sync_public.js --check
```

Expected: FAIL (exit non-zero, lists `style.css`). Restore with `git checkout -- workers/public/style.css`.

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement**

```js
// scripts/sync_public.js — recursive one-way sync with --check mode
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "workers", "public");
const DST = path.join(ROOT, "public");
const checkOnly = process.argv.includes("--check");

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [path.relative(SRC, p)];
  });
}
function hash(file) {
  return require("crypto").createHash("sha1").update(fs.readFileSync(file)).digest("hex");
}
const diffs = [];
for (const rel of walk(SRC)) {
  const a = path.join(SRC, rel), b = path.join(DST, rel);
  if (!fs.existsSync(b) || hash(a) !== hash(b)) diffs.push(rel);
}
for (const rel of walk(DST)) {
  if (!fs.existsSync(path.join(SRC, rel))) diffs.push(`ONLY-IN-EXPRESS: ${rel}`);
}
if (diffs.length === 0) { console.log("✅ public/ and workers/public are in sync"); process.exit(checkOnly ? 0 : 0); }
if (checkOnly) { console.error("❌ Frontend drift detected:\n" + diffs.join("\n")); process.exit(1); }
// sync mode: copy SRC files over DST, remove DST-only files
for (const rel of walk(SRC)) fs.copyFileSync(path.join(SRC, rel), path.join(DST, rel));
console.log(`✅ Synced ${diffs.length} file(s) to public/`);
```

Add `"sync:public": "node scripts/sync_public.js"` and `"check:public": "node scripts/sync_public.js --check"` to `package.json`. In CI, add a `frontend-parity` job running `npm run check:public` after checkout+install.

- [ ] **Step 4: Run to verify it passes**

Run: `node scripts/sync_public.js` (syncs), `node scripts/sync_public.js --check` (exit 0), `npm test` (E2E still green against the now-identical copy)
Expected: all PASS

- [ ] **Step 5: Commit** — `git commit -m "chore(assets): de-duplicate frontend; workers/public is canonical + CI parity gate"`

---

## Self-Review Summary

**Spec coverage (feedback → task):**
- "Security audit is not a security audit" → Task 0.1
- "Budget estimate is fabricated" → Task 0.2
- "No data freshness/provenance" → Task 0.3 (+ fixes the live Worker cache-expiry bug)
- "Reverse IP overpromises" → Task 0.4 (+ fixes the stale embed host in `radar.js`)
- "Privacy story absent" → Tasks 0.5, 0.6
- "Webhook mints keys unauthenticated" → Task 1.1
- "No rate limiting / key minting abuse" → Task 1.2
- "Public endpoints leak data" → Tasks 1.3, 1.4
- "No accounts / RBAC / audit" → Tasks 2.1, 2.2, 2.3, 2.4
- "Core payload shallow (56 signatures)" → Tasks 3.1, 3.2
- "No export/sync" → Tasks 4.1, 4.2, 4.3
- "Two implementations = split-brain" → Tasks 5.1, 5.2, 5.3 (+ 5.4 for the drifted `public/` copies)

**Plan-review corrections baked in (double-check pass):**
- Worker `getCachedDomain` returns no `updated_at` → Task 0.3 now changes its return shape and `cacheDomain` stores ISO `updated_at` (both runtimes).
- Worker `getCachedDomain`/`cleanExpiredCache` still use `CURRENT_TIMESTAMP` → confirmed live production bug; fixed in Task 0.3 and regression-tested in Task 5.1.
- `logVisitor` `created_at` uses `CURRENT_TIMESTAMP` → Task 0.5 stores explicit ISO so retention purge comparisons work.
- `public/report.html` does not exist (report is server-rendered) → Task 0.1 file list corrected.
- E2E stage 1 asserts `SECURITY` → Task 0.1 updates the assertion to `HEADER` alongside the copy change.
- `public/` and `workers/public` are fully drifted copies (different in every file, `badges.html` missing a twin) → Global Constraints require UI parity in every task; Task 5.4 de-duplicates and adds a CI parity gate.

**Sequencing:** Phase 0 → 1 → 2 → 3 → 4 → 5. Phases 0 and 1 are independent of each other; 2 depends on 1.3/1.4 data ownership; 4 depends on 0.3 provenance; 5 should be last and is largely parallel-safe.

**Migrations to apply on deploy (in order):** `0002_rate_limits` (1.2) → `0003_owner` (1.4) → `0004_accounts` (2.1). Every migration task ends with `wrangler d1 migrations apply --remote`.

**Versioning:** after Phase 2 completes, release **v6.3.0** (tag + changelog + deploy, following the documented release flow).
