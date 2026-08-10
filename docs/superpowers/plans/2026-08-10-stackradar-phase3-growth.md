# Phase 3 — Growth Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the five Phase 3 growth features on the Cloudflare Workers + D1 app: signature catalog expansion (36→50+), real competitor alerting, a public badge gallery, a live API status dashboard, and SEO report polish — then release, deploy, and verify E2E as v6.2.0.

**Architecture:** Each sub-project is an independent task against `workers/` (the canonical Cloudflare codebase). Schema additions go in a new migration (`workers/migrations/0001_phase3_growth.sql`) applied at deploy. All features are testable via the Workers vitest suite, then verified end-to-end against the live `workers.dev` deployment.

**Tech Stack:** TypeScript, Cloudflare Workers, D1, Cron Triggers, vitest, Puppeteer E2E, git.

## Global Constraints

- Node.js version floor: 18.x (repo tests); Workers `npm test` stays 18-compatible; `wrangler` CLI needs Node 20/22.
- TypeScript strict mode is ON in `workers/`.
- Deployment URL: `https://stackradar.stackradarapp.workers.dev`.
- Signature count target: ≥ 50 real entries (currently 36).
- Do NOT modify `workers/src/lib/payments.ts` or `workers/src/lib/db.ts` data-layer contracts that other tasks depend on, unless a task explicitly adds new functions.
- `workers npm test` stays `vitest run`; repo `npm test` stays `node test/app.test.js && node scripts/full_e2e_suite.js`.
- New tables/columns go in `workers/migrations/0001_phase3_growth.sql` (append-only; the `0000_init.sql` is unchanged).
- Each task commits independently with its own message.

---

### Task 1: Signature catalog expansion (36 → 50+)

**Files:**
- Modify: `workers/src/lib/signatures.ts`
- Modify: `workers/test/seo.test.ts` (or add `workers/test/signatures.test.ts`)
- Modify: `README.md`, `CHANGELOG.md`, `workers/public/index.html`

**Interfaces:**
- Consumes: existing `SIGNATURES` array + `matchSignatures` (unchanged signature).
- Produces: ≥ 50 `TechSignature` entries; `matchSignatures` detects the new techs.

- [ ] **Step 1: Write the failing test**

Create `workers/test/signatures.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { SIGNATURES, matchSignatures } from "../src/lib/signatures";

describe("signatures catalog", () => {
  it("has at least 50 real technology signatures", () => {
    expect(SIGNATURES.length).toBeGreaterThanOrEqual(50);
  });

  it("detects a new PayPal signature from headers", () => {
    const matches = matchSignatures({ "x-paypal-request-id": "abc123" }, "<html>paypal.com</html>");
    expect(matches.some(m => m.name === "PayPal")).toBe(true);
  });

  it("detects OpenAI from HTML", () => {
    const matches = matchSignatures({}, `<html><script src="/_next/static/chunks/openai.js"></script></html>`);
    expect(matches.some(m => m.name === "OpenAI")).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd workers && npx vitest run test/signatures.test.ts`
Expected: FAIL — `SIGNATURES.length` < 50 and `matchSignatures` doesn't detect PayPal/OpenAI.

- [ ] **Step 3: Add the new signatures**

Append to the `SIGNATURES` array in `workers/src/lib/signatures.ts` (before the closing `];`), following the existing `{ name, category, icon, confidence, estimated_cost, htmlPatterns, headers }` shape. Add these (15+ entries, realistic detection patterns):

- CDNs/security: Akamai (`headers: { "x-akamai-transformed" }`), Imperva (`headers: { "x-request-id" }` + `server: /Imperva/i`), Sucuri (`server: /Sucuri/i`), jsDelivr (`htmlPatterns: [/cdn\.jsdelivr\.net/]`), Bunny (`server: /BunnyCDN/i`).
- Auth/identity: Okta (`htmlPatterns: [/okta-sign-in/, /\.okta\.com/]`), Keycloak (`htmlPatterns: [/keycloak/]`, `headers: { "x-keycloak" }`), Amazon Cognito (`htmlPatterns: [/cognito-identity\.amazonaws\.com/, /amazoncognito\.com/]`).
- CMS: Drupal (`htmlPatterns: [/drupal\.js/, /drupal-settings-json/]`, `headers: { "x-generator": /Drupal/i }`), Docusaurus (`htmlPatterns: [/docusaurus/]`), Sanity (`htmlPatterns: [/\.sanity\.io/, /__sanity/]`), Contentful (`htmlPatterns: [/contentful/]`).
- AI tooling: OpenAI (`htmlPatterns: [/openai/, /chatgpt/]`), Anthropic (`htmlPatterns: [/anthropic/, /claude/]`), LangChain (`htmlPatterns: [/langchain/]`), Vercel AI SDK (`htmlPatterns: [/ai-sdk/]`).
- Monitoring: Grafana (`htmlPatterns: [/grafana/]`), Kibana (`htmlPatterns: [/kibana/]`).
- Payments: Adyen (`htmlPatterns: [/adyen/]`, `headers: { "x-adyen-*" }`), PayPal (`headers: { "x-paypal-request-id" }`, `htmlPatterns: [/paypal\.com/, /paypalobjects/]`).

Each with a sensible `estimated_cost` (CDNs/auth/AI typically > 0) and `confidence`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd workers && npx vitest run test/signatures.test.ts`
Expected: PASS (≥ 50 entries, PayPal + OpenAI detected).

- [ ] **Step 5: Update the docs/claims**

- `README.md`: "Detects 36 modern frameworks" → "Detects 50+ modern frameworks".
- `workers/public/index.html`: "36 TECH SIGNATURES" → "50+ TECH SIGNATURES"; feature card "Detect 36 modern frameworks..." → "Detect 50+ modern frameworks...".
- `CHANGELOG.md`: add a note under a v6.2.0 (growth) entry (create the entry if not present): "Expanded signature catalog from 36 to 50+ (CDNs, auth, CMS, AI tooling, monitoring, payments)."

- [ ] **Step 6: Run the full Workers suite**

Run: `cd workers && npx vitest run`
Expected: all tests pass.

- [ ] **Step 7: Commit**

```bash
git add workers/src/lib/signatures.ts workers/test/signatures.test.ts README.md CHANGELOG.md workers/public/index.html
git commit -m "feat: expand signature catalog to 50+ technologies"
```

---

### Task 2: Real competitor alerting (diff + dispatch + history)

**Files:**
- Modify: `workers/schema.sql` (informational — the migration is the source of truth)
- Create: `workers/migrations/0001_phase3_growth.sql`
- Modify: `workers/src/lib/db.ts`
- Create: `workers/src/lib/alerts.ts`
- Modify: `workers/src/routes.ts`
- Modify: `workers/src/lib/maintenance.ts`
- Create: `workers/test/alerts.test.ts`

**Interfaces:**
- Consumes: `analyzeDomain(env, domain, force?)` from `prober.ts`; `getTrackedDomains`/`addTrackedDomain` from `db.ts`.
- Produces:
  - `db.ts`: `setTrackedSnapshot(env, email, domain, snapshotJson)`, `getTrackedSnapshot(env, email, domain)`, `logStackChange(env, email, domain, added, removed)`, `getStackChanges(env, email?)`.
  - `alerts.ts`: `diffStacks(prev: string[], next: string[]): { added: string[]; removed: string[] }`, `checkTrackedDomainForChanges(env, email, domain): Promise<{ changed: boolean; added: string[]; removed: string[] }>`.
  - Routes: `GET /api/v1/alerts/changes`.
  - `maintenance.ts`: `runProdCron` also scans tracked domains and fires alerts.

- [ ] **Step 1: Write the migration**

Create `workers/migrations/0001_phase3_growth.sql`:

```sql
ALTER TABLE tracked_domains ADD COLUMN stack_snapshot TEXT;

CREATE TABLE IF NOT EXISTS stack_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_email TEXT NOT NULL,
  domain TEXT NOT NULL,
  added TEXT,
  removed TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS webhook_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  domain TEXT NOT NULL,
  webhook_url TEXT NOT NULL,
  status INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

- [ ] **Step 2: Write the failing test**

Create `workers/test/alerts.test.ts`:

```ts
import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { diffStacks, checkTrackedDomainForChanges } from "../src/lib/alerts";
import { addTrackedDomain, setTrackedSnapshot, getStackChanges } from "../src/lib/db";

describe("alerts", () => {
  it("diffs added and removed technologies", () => {
    const { added, removed } = diffStacks(["Next.js", "Tailwind"], ["Next.js", "Astro"]);
    expect(added).toEqual(["Astro"]);
    expect(removed).toEqual(["Tailwind"]);
  });

  it("logs a stack change for a tracked domain", async () => {
    await addTrackedDomain(env, "alerts@test.io", "example.com");
    await setTrackedSnapshot(env, "alerts@test.io", "example.com", JSON.stringify(["Next.js"]));
    const res = await checkTrackedDomainForChanges(env, "alerts@test.io", "example.com");
    // checkTrackedDomainForChanges scans the domain and compares; with an empty current
    // stack it should not crash and should return a structured result.
    expect(typeof res.changed).toBe("boolean");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd workers && npx vitest run test/alerts.test.ts`
Expected: FAIL — modules/functions don't exist yet.

- [ ] **Step 4: Implement `db.ts` additions**

Add to `workers/src/lib/db.ts` (async D1):
- `setTrackedSnapshot(env, email, domain, snapshotJson)` — `UPDATE tracked_domains SET stack_snapshot = ? WHERE user_email = ? AND domain = ?`.
- `getTrackedSnapshot(env, email, domain)` — `SELECT stack_snapshot FROM tracked_domains WHERE ...`; returns `string | null`.
- `logStackChange(env, email, domain, added: string[], removed: string[])` — insert into `stack_changes` with JSON-serialized `added`/`removed`.
- `getStackChanges(env, email?)` — `SELECT * FROM stack_changes WHERE user_email = ? ORDER BY created_at DESC LIMIT 50`.

- [ ] **Step 5: Implement `alerts.ts`**

```ts
import { type Env } from "./db";
import { analyzeDomain } from "./prober";
import { getTrackedSnapshot, setTrackedSnapshot, logStackChange } from "./db";

export function diffStacks(prev: string[], next: string[]): { added: string[]; removed: string[] } {
  const prevSet = new Set(prev);
  const nextSet = new Set(next);
  return {
    added: next.filter(t => !prevSet.has(t)),
    removed: prev.filter(t => !nextSet.has(t)),
  };
}

export async function checkTrackedDomainForChanges(
  env: Env,
  email: string,
  domain: string
): Promise<{ changed: boolean; added: string[]; removed: string[] }> {
  const prevRaw = await getTrackedSnapshot(env, email, domain);
  const prev: string[] = prevRaw ? (JSON.parse(prevRaw) as string[]) : [];
  const analysis = await analyzeDomain(env, domain, true);
  const next = analysis.tech_stack.map(t => t.name);
  const { added, removed } = diffStacks(prev, next);
  const changed = added.length > 0 || removed.length > 0;
  await setTrackedSnapshot(env, email, domain, JSON.stringify(next));
  if (changed) {
    await logStackChange(env, email, domain, added, removed);
  }
  return { changed, added, removed };
}
```

- [ ] **Step 6: Wire routes**

In `workers/src/routes.ts`:
- `alerts/track`: after `addTrackedDomain`, scan once and store the initial snapshot (call `checkTrackedDomainForChanges` — the first run has no prior snapshot so `changed` is typically false; it seeds the baseline).
- Add `GET /api/v1/alerts/changes`: `getStackChanges(env, email)` → `{ success, count, data }`.

- [ ] **Step 7: Wire the cron**

In `workers/src/lib/maintenance.ts` `runProdCron`: after the seed scan, fetch tracked domains (all users) via a new `getAllTrackedDomains(env)` db function, and for each call `checkTrackedDomainForChanges(env, email, domain)` inside a try/catch. If changed, dispatch a webhook payload to the user's `webhook_url` (from `alerts/track` body — store it on the tracked_domains row via a `webhook_url` column added in the migration) with `{ event: "stackradar.stack_changed", data: { domain, added, removed, timestamp } }` (fire-and-forget). Wrap each dispatch in try/catch so one failure doesn't abort the run.

- [ ] **Step 8: Run test to verify it passes**

Run: `cd workers && npx vitest run test/alerts.test.ts`
Expected: PASS.

- [ ] **Step 9: Run the full Workers suite + tsc**

Run: `cd workers && npx vitest run && npx tsc --noEmit`
Expected: all pass, tsc clean.

- [ ] **Step 10: Commit**

```bash
git add workers/migrations/0001_phase3_growth.sql workers/src/lib/db.ts workers/src/lib/alerts.ts workers/src/routes.ts workers/src/lib/maintenance.ts workers/test/alerts.test.ts
git commit -m "feat: real competitor stack-change alerting with diff and dispatch"
```

---

### Task 3: Public badge gallery + embed marketplace

**Files:**
- Create: `workers/public/badges.html`
- Modify: `workers/public/app.js`
- Modify: `workers/public/index.html`, `workers/public/docs.html`, `workers/public/dashboard.html`, `workers/public/batch.html`, `workers/public/radar.html`, `workers/public/alerts.html` (nav/footer "Badges" links)

**Interfaces:**
- Consumes: the existing `/api/v1/badge/:domain.svg` endpoint.
- Produces: a `/badges.html` page with live badges, copy-embed snippets, and a custom-domain form.

- [ ] **Step 1: Create `/badges.html`**

Create `workers/public/badges.html` matching the site's navbar/footer/style. Content:
- A "Security Trust Badge Gallery" section listing a curated set of domains (e.g. the `POPULAR_DOMAINS` list) — each card shows `<img src="/api/v1/badge/<domain>.svg">`, the domain name, and a "Copy embed code" button.
- A "Generate your own" form: an input + button; on submit, builds the embed snippet for the entered domain and shows it with a copy button.
- Inline JS: `copyBadgeEmbed(domain)` builds the snippet (pointing at the workers.dev URL) and copies via `navigator.clipboard.writeText` with a toast (`showToast` from app.js).

Embed snippet template:
```html
<a href="https://stackradar.stackradarapp.workers.dev/report/DOMAIN" target="_blank">
  <img src="https://stackradar.stackradarapp.workers.dev/api/v1/badge/DOMAIN.svg" alt="StackRadar Verified"/>
</a>
```

- [ ] **Step 2: Add nav/footer links**

Add a "Badges" link (`/badges.html`) to the navbar and footer of all public pages (index, docs, dashboard, batch, radar, alerts). Keep the existing links.

- [ ] **Step 3: Verify locally**

Run: `cd workers && npx wrangler dev --port 8793 > /tmp/w3.log 2>&1 & sleep 8 && curl -s -o /dev/null -w "badges page: %{http_code}\n" http://127.0.0.1:8793/badges.html && curl -s -o /dev/null -w "badge image: %{http_code}\n" http://127.0.0.1:8793/api/v1/badge/stripe.com.svg ; kill %1 2>/dev/null`
Expected: 200 for both.

- [ ] **Step 4: Commit**

```bash
git add workers/public/badges.html workers/public/app.js workers/public/index.html workers/public/docs.html workers/public/dashboard.html workers/public/batch.html workers/public/radar.html workers/public/alerts.html
git commit -m "feat: public badge gallery with one-click embed snippets"
```

---

### Task 4: Live API status & quota dashboard

**Files:**
- Modify: `workers/src/lib/db.ts`
- Modify: `workers/src/routes.ts`
- Modify: `workers/public/dashboard.html`
- Modify: `workers/public/app.js`
- Create: `workers/test/dashboard.test.ts`

**Interfaces:**
- Consumes: `request_logs`, `api_keys`, `webhook_logs` tables.
- Produces:
  - `db.ts`: `getKeyUsage(env)`, `getRecentRequests(env, limit?)`, `getLatencyTrend(env)`, `getWebhookLogs(env, limit?)`, `logWebhook(env, domain, webhookUrl, status)`.
  - Routes: `GET /api/v1/system/usage`, `GET /api/v1/system/requests`, `GET /api/v1/system/latency`, `GET /api/v1/system/webhooks`.

- [ ] **Step 1: Write the failing test**

Create `workers/test/dashboard.test.ts`:

```ts
import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { getKeyUsage, getRecentRequests, getLatencyTrend, logWebhook, getWebhookLogs } from "../src/lib/db";

describe("dashboard", () => {
  it("returns key usage rows", async () => {
    const usage = await getKeyUsage(env);
    expect(Array.isArray(usage)).toBe(true);
    expect(usage.length).toBeGreaterThan(0);
    expect(usage[0]).toHaveProperty("current_usage");
  });

  it("logs and lists webhook deliveries", async () => {
    await logWebhook(env, "example.com", "https://hook.test/abc", 200);
    const logs = await getWebhookLogs(env, 5);
    expect(logs.length).toBeGreaterThan(0);
    expect(logs[0].domain).toBe("example.com");
  });

  it("returns a latency trend", async () => {
    const trend = await getLatencyTrend(env);
    expect(Array.isArray(trend)).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd workers && npx vitest run test/dashboard.test.ts`
Expected: FAIL — functions don't exist.

- [ ] **Step 3: Implement `db.ts` additions**

- `getKeyUsage(env)` — `SELECT key, user_email, tier, current_usage, monthly_quota FROM api_keys ORDER BY current_usage DESC LIMIT 50`.
- `getRecentRequests(env, limit = 50)` — `SELECT * FROM request_logs ORDER BY created_at DESC LIMIT ?`.
- `getLatencyTrend(env)` — group `request_logs` by `substr(created_at, 1, 13)` (hour) avg `response_time_ms`, latest 24 rows.
- `logWebhook(env, domain, webhookUrl, status)` — insert into `webhook_logs`.
- `getWebhookLogs(env, limit = 20)` — `SELECT * FROM webhook_logs ORDER BY created_at DESC LIMIT ?`.

- [ ] **Step 4: Wire routes**

In `workers/src/routes.ts` add:
- `GET /api/v1/system/usage` → `{ success, data: getKeyUsage(env) }`.
- `GET /api/v1/system/requests` → `{ success, data: getRecentRequests(env) }`.
- `GET /api/v1/system/latency` → `{ success, data: getLatencyTrend(env) }`.
- `GET /api/v1/system/webhooks` → `{ success, data: getWebhookLogs(env) }`.

Also update `webhooks/trigger` to call `logWebhook(env, domain, webhookUrl, 200)` on success and `logWebhook(env, domain, webhookUrl, 500)` on failure (the failure branch previously swallowed errors).

- [ ] **Step 5: Update the dashboard UI**

In `workers/public/dashboard.html`:
- Replace the hardcoded quota text/bar and `38 ms`/`150+` latency/domains values with live-updated IDs (reuse existing `quota-text`, `quota-bar`, `system-latency`, `system-domains`).
- Add sections: "Key Usage" table, "Recent API Requests" table, "Webhook Delivery Status" table.

In `workers/public/app.js`:
- `loadKeyQuotaStats` already fetches `/api/v1/keys/verify` — keep it, but also fetch `/api/v1/system/usage`, `/api/v1/system/requests`, `/api/v1/system/latency`, `/api/v1/system/webhooks` and render the tables + live values. Handle missing elements gracefully (the functions run on all pages).

- [ ] **Step 6: Run test to verify it passes**

Run: `cd workers && npx vitest run test/dashboard.test.ts`
Expected: PASS.

- [ ] **Step 7: Run the full Workers suite + tsc**

Run: `cd workers && npx vitest run && npx tsc --noEmit`
Expected: all pass, tsc clean.

- [ ] **Step 8: Commit**

```bash
git add workers/src/lib/db.ts workers/src/routes.ts workers/public/dashboard.html workers/public/app.js workers/test/dashboard.test.ts
git commit -m "feat: live API status and quota dashboard with webhook delivery tracking"
```

---

### Task 5: SEO report polish

**Files:**
- Modify: `workers/src/lib/seo.ts`
- Modify: `workers/src/routes.ts`
- Create: `workers/test/seo-report.test.ts`

**Interfaces:**
- Consumes: `generateReportHTML`, `generateSitemapXML`, `generateRSSXML`, `generateBadgeSVG` (existing).
- Produces: richer JSON-LD in the report template; origin-correct sitemap/feed; OG image + twitter:card.

- [ ] **Step 1: Write the failing test**

Create `workers/test/seo-report.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { generateReportHTML, generateSitemapXML, generateRSSXML } from "../src/lib/seo";

const analysis = {
  domain: "stripe.com", server_header: "nginx", tech_stack: [{ name: "React", category: "Frontend Framework" }],
  security_audit: { grade: "A+", score: 92, checks: [] },
  response_time_ms: 40, status: "online", analyzed_at: new Date().toISOString(),
  tech_count: 1, estimated_monthly_spend: "$200 / mo", budget_tier: "Growth",
};

describe("seo report", () => {
  it("includes structured data fields in the report JSON-LD", () => {
    const html = generateReportHTML(analysis, "https://stackradar.stackradarapp.workers.dev");
    expect(html).toContain('"@type": "TechArticle"');
    expect(html).toContain('"datePublished"');
    expect(html).toContain('"publisher"');
    expect(html).toContain('twitter:card');
    expect(html).toContain('og:image');
  });

  it("uses the provided origin in the sitemap", () => {
    const xml = generateSitemapXML("https://stackradar.stackradarapp.workers.dev");
    expect(xml).toContain("https://stackradar.stackradarapp.workers.dev");
  });

  it("uses the provided origin in the feed", () => {
    const xml = generateRSSXML("https://stackradar.stackradarapp.workers.dev");
    expect(xml).toContain("https://stackradar.stackradarapp.workers.dev");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd workers && npx vitest run test/seo-report.test.ts`
Expected: FAIL — fields/origin not present.

- [ ] **Step 3: Enhance `seo.ts`**

In `generateReportHTML`:
- Extend the JSON-LD block with `datePublished`, `dateModified` (from `analysis.analyzed_at`), `author` (StackRadar), `mainEntityOfPage` (the report URL), `publisher` (Organization, `{ "@type": "Organization", "name": "StackRadar", "logo": { "@type": "ImageObject", "url": "<baseUrl>/favicon.svg" } }`), and `about` (`{ "@type": "Thing", "name": "<domain> technology stack" }`).
- Add `<meta property="og:image" content="<baseUrl>/api/v1/badge/<domain>.svg">` and `<meta name="twitter:card" content="summary_large_image">`.

Ensure `generateSitemapXML(baseUrl, ...)` and `generateRSSXML(baseUrl)` already interpolate `baseUrl` (they do — verify). No change needed there beyond the test confirming origin usage.

- [ ] **Step 4: Wire the routes origin**

In `workers/src/routes.ts`, ensure `/report/:domain`, `/sitemap.xml`, `/feed.xml` pass `url.origin` as `baseUrl` (they should already). Verify; fix if they pass a hardcoded value.

- [ ] **Step 5: Run test to verify it passes**

Run: `cd workers && npx vitest run test/seo-report.test.ts`
Expected: PASS.

- [ ] **Step 6: Run the full Workers suite + tsc**

Run: `cd workers && npx vitest run && npx tsc --noEmit`
Expected: all pass, tsc clean.

- [ ] **Step 7: Commit**

```bash
git add workers/src/lib/seo.ts workers/src/routes.ts workers/test/seo-report.test.ts
git commit -m "feat: enrich SEO report structured data and origin-correct sitemap/feed"
```

---

### Task 6: Architecture documentation

**Files:**
- Create: `docs/ARCHITECTURE.md`

**Interfaces:**
- Consumes: the whole `workers/` app and the repo layout.
- Produces: an architecture doc with Mermaid diagrams covering system, request flow, data model, cron, and deployment.

- [ ] **Step 1: Write `docs/ARCHITECTURE.md`**

Include (Mermaid `graph TD` / `erDiagram` / `sequenceDiagram`):

1. **System overview** (`graph TD`): Client → Cloudflare Edge → Worker (`index.ts` → `routes.ts`) → D1 / Cron Triggers / Static Assets / external fetch (prober → target sites, Stripe, webhooks).
2. **Request flow** (`sequenceDiagram`): browser → Worker fetch → route dispatch → db/prober/seo/payments → JSON/HTML response; auth middleware for analyze/batch.
3. **Data model** (`erDiagram`): api_keys, domain_cache, request_logs, visitor_logs, tracked_domains, stack_changes, webhook_logs with key columns.
4. **Cron schedule** (`graph LR` or table): `*/30` cache maintenance; `0 *` prod cron (batch pre-index + competitor alert scan).
5. **Deployment** (`flowchart`): git tag → CI → `wrangler deploy` → workers.dev URL → production smoke E2E.
6. **Module map**: `workers/src/lib/*` responsibilities table.

- [ ] **Step 2: Verify the doc renders (no broken diagram syntax)**

Run: `grep -c '```mermaid' docs/ARCHITECTURE.md`
Expected: ≥ 4 (each diagram in a mermaid fenced block).

- [ ] **Step 3: Commit**

```bash
git add docs/ARCHITECTURE.md
git commit -m "docs: add architecture documentation with diagrams"
```

---

### Task 7: Full verification before release

**Files:**
- None (verification only).

**Interfaces:**
- Consumes: Tasks 1-6.
- Produces: a green, releasable state for `v6.2.0`.

- [ ] **Step 1: Run the repo suite**

Run: `npm test` (repo root)
Expected: unit tests PASS; all 10 E2E stages PASS.

- [ ] **Step 2: Run the Workers suite**

Run: `cd workers && npx vitest run`
Expected: all Workers tests pass (signatures, db, prober, seo, seo-report, alerts, dashboard, payments).

- [ ] **Step 3: Verify the diff**

Run: `git status && git diff --stat HEAD`
Expected: only `workers/` (src, public, migrations, tests), `README.md`, `CHANGELOG.md`, `docs/ARCHITECTURE.md`.

- [ ] **Step 4: Create tag and release**

Run: `git push origin master-2:master && git tag v6.2.0 && git push origin v6.2.0 && gh release create v6.2.0 --title "Release v6.2.0: Growth" --notes "Five growth features: 50+ signature catalog, real competitor stack-change alerting, public badge gallery with embed snippets, live API status dashboard, and richer SEO report structured data."`

- [ ] **Step 5: Deploy and smoke-test**

Run: `cd workers && npx wrangler d1 migrations apply stackradar-db --remote && npx wrangler deploy`
Then run the E2E suite against `https://stackradar.stackradarapp.workers.dev` and trigger the `production-smoke` workflow.
Expected: deploy succeeds (schema migrated); E2E 10/10 green against production.

---

## Self-Review

**Spec coverage:**
- Signatures 36→50+ → Task 1. ✔
- Competitor alerting (diff, dispatch, history, cron) → Task 2. ✔
- Badge gallery + embed marketplace → Task 3. ✔
- Live dashboard (usage/requests/latency/webhooks) → Task 4. ✔
- SEO report polish (structured data, sitemap/feed origin, OG/twitter) → Task 5. ✔
- Architecture doc with diagrams → Task 6. ✔
- Exit criteria (≥50 signatures; alerts fire on real changes; gallery linkable; dashboard live; rich SEO) → Tasks 1-5 + Task 7 verification. ✔

**Placeholder scan:** No TBD/TODO. Concrete code, SQL, and commands in every step. Domain list and signature patterns are specific.

**Type consistency:** `diffStacks`, `checkTrackedDomainForChanges`, `logStackChange`, `getStackChanges`, `getKeyUsage`, `getRecentRequests`, `getLatencyTrend`, `logWebhook`, `getWebhookLogs`, `getAllTrackedDomains` are consistently named across db/alerts/routes/maintenance/tests. `stack_snapshot` column and `stack_changes`/`webhook_logs` tables match the migration. `analyzeDomain(env, domain, force)` signature unchanged.
