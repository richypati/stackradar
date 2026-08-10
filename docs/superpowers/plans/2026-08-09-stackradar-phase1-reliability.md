# Phase 1 — Reliability & Infrastructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move StackRadar to Render with a persistent SQLite disk so radar, alerts, keys, and cache survive restarts, and wire Stripe env + a background maintenance worker + a production E2E smoke test.

**Architecture:** The app is already a self-contained Express + SQLite unit. We (1) make the DB path Render-aware and covered by unit tests, (2) update `render.yaml` to add the persistent disk, `DB_PATH`, Stripe env, health check, and a `type: worker` maintenance service (`scripts/maintenance_worker.js` running the 30-min monitor and 60-min prod-cron loops), (3) add a manually-triggered GitHub Actions job that runs the full E2E suite against the live production URL, and (4) stop tracking `stackradar.db` in git.

**Tech Stack:** Node.js 18/20, Express, better-sqlite3, Puppeteer, Render Blueprint (`render.yaml`), GitHub Actions.

## Global Constraints

- Node.js version floor: 18.x (CI matrix runs 18.x and 20.x — code must run on both).
- DB path resolution order: explicit `DB_PATH` env > Vercel (`/tmp/stackradar.db`) > Render (`/var/data/stackradar.db`) > local default (`../stackradar.db`).
- `render.yaml` uses `env: node` and `npm install` (existing convention — do not switch to runtime spec or `npm ci`).
- Worker intervals: monitor cycle every 30 min, prod-cron cycle every 60 min (both as `setInterval` loops in `scripts/maintenance_worker.js` on a Render `type: worker` service).
- All secrets (Stripe keys) use `sync: false` in `render.yaml` so no real values are committed.
- `npm test` must remain `node test/app.test.js && node scripts/full_e2e_suite.js` — do not change the top-level test command.
- Do not modify `lib/prober.js`, `lib/signatures.js`, `public/*` UI, or `scripts/full_e2e_suite.js` test logic in this phase.

---

### Task 1: Render-aware persistent DB path with unit tests

**Files:**
- Modify: `lib/db.js:1-12`
- Modify: `test/app.test.js:1-40`

**Interfaces:**
- Consumes: nothing.
- Produces: exported `function resolveDbPath(env = process.env): string` — used by the module itself at load time and by tests. Later tasks rely on `DB_PATH=/var/data/stackradar.db` being set in `render.yaml`.

- [ ] **Step 1: Write the failing test**

Append to `test/app.test.js` before the final `console.log('🎉 ALL TESTS PASSED SUCCESSFULLY!');`:

```js
// Test 5: DB Path Resolution (Vercel / Render / local / explicit override)
console.log('Testing DB Path Resolver...');
const path = require('path');
const { resolveDbPath } = require('../lib/db');
assert.strictEqual(resolveDbPath({ DB_PATH: '/custom/db.sqlite' }), '/custom/db.sqlite', 'Explicit DB_PATH should win');
assert.strictEqual(resolveDbPath({ VERCEL: '1' }), '/tmp/stackradar.db', 'Vercel should default to /tmp');
assert.strictEqual(resolveDbPath({ RENDER: '1' }), '/var/data/stackradar.db', 'Render should default to /var/data');
assert.strictEqual(resolveDbPath({}), path.join(__dirname, '..', 'stackradar.db'), 'Local should default to repo stackradar.db');
console.log('✓ DB Path Resolver Tests Passed!\n');
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node test/app.test.js`
Expected: FAIL with `resolveDbPath is not a function` (not yet exported).

- [ ] **Step 3: Implement `resolveDbPath` in `lib/db.js`**

Replace the top of `lib/db.js` (lines 1-7):

```js
const Database = require('better-sqlite3');
const path = require('path');
const crypto = require('crypto');

function resolveDbPath(env = process.env) {
  if (env.DB_PATH) return env.DB_PATH;
  const isVercel = Boolean(env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME);
  const isRender = Boolean(env.RENDER);
  if (isVercel) return '/tmp/stackradar.db';
  if (isRender) return '/var/data/stackradar.db';
  return path.join(__dirname, '..', 'stackradar.db');
}

const isVercel = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const dbPath = resolveDbPath();
const db = new Database(dbPath);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node test/app.test.js`
Expected: all tests PASS (SSRF, normalization, signatures, XSS, and the new DB path tests).

- [ ] **Step 5: Commit**

```bash
git add lib/db.js test/app.test.js
git commit -m "feat: Render-aware persistent DB path with unit tests"
```

---

### Task 2: Render Blueprint — disk, DB_PATH, Stripe env, health check

**Files:**
- Modify: `render.yaml:1-15`

**Interfaces:**
- Consumes: `resolveDbPath` from Task 1 (sets `DB_PATH`).
- Produces: a `render.yaml` that provisions the persistent disk and Stripe secrets; Task 3 adds the worker service to the same file.

- [ ] **Step 1: Write the updated `render.yaml`**

Replace the entire file:

```yaml
services:
  - type: web
    name: stackradar-api
    env: node
    buildCommand: npm install
    startCommand: npm start
    healthCheckPath: /api/v1/system/stats
    envVars:
      - key: NODE_ENV
        value: production
      - key: PORT
        value: 10000
      - key: DB_PATH
        value: /var/data/stackradar.db
      - key: STRIPE_SECRET_KEY
        sync: false
      - key: STRIPE_WEBHOOK_SECRET
        sync: false
      - key: STRIPE_STARTER_LINK
        sync: false
      - key: STRIPE_PRO_LINK
        sync: false
      - key: STRIPE_SCALE_LINK
        sync: false
    disk:
      name: stackradar-db
      mountPath: /var/data
      sizeGB: 1
```

- [ ] **Step 2: Validate the YAML is well-formed**

Run: `node -e "const yaml = require('fs').readFileSync('render.yaml','utf8'); if(!yaml.includes('mountPath: /var/data') || !yaml.includes('DB_PATH')) throw new Error('render.yaml missing disk/DB_PATH'); console.log('render.yaml OK:', yaml.split('\\n').length, 'lines')"`
Expected: prints `render.yaml OK: <N> lines` with no error.

- [ ] **Step 3: Verify no secrets are committed**

Run: `git diff -- render.yaml | grep -i "sk_\|whsec_" || echo "no secrets in diff"`
Expected: prints `no secrets in diff` (all Stripe keys use `sync: false`).

- [ ] **Step 4: Commit**

```bash
git add render.yaml
git commit -m "feat: Render Blueprint with persistent disk, DB_PATH, and Stripe env"
```

---

### Task 3: Render background maintenance worker service

**Files:**
- Create: `scripts/maintenance_worker.js`
- Modify: `render.yaml:1-15`

**Interfaces:**
- Consumes: `lib/monitor.js` (`runMaintenanceCycle`) and `scripts/prod_cron.js` (`prodCronLoop`).
- Produces: a Render `type: worker` background service named `stackradar-maintenance` that mounts the shared `stackradar-db` disk and runs a long-lived process executing both maintenance loops (30-min monitor cycle + 60-min prod-cron cycle) with the same `DB_PATH` as the web service.

> **Note (design amendment):** Render does not support persistent disks on `type: cron` jobs, and the maintenance scripts run a `setInterval` loop that never exits. A `type: worker` background service is the correct mechanism: it can mount the shared disk and run a long-lived process. This amends the earlier cron-based design per human decision.

- [ ] **Step 1: Create `scripts/maintenance_worker.js`**

```js
/**
 * StackRadar Render Background Maintenance Worker
 * Long-lived process for Render `type: worker` service. Runs the 30-min
 * cache/maintenance cycle and the 60-min prod-cron (maintenance + batch
 * pre-indexing) loops on the same persistent disk as the web service.
 */

const { runMaintenanceCycle } = require('../lib/monitor');
const { prodCronLoop } = require('./prod_cron');

const MONITOR_INTERVAL_MS = 30 * 60 * 1000;
const PROD_CRON_INTERVAL_MS = 60 * 60 * 1000;

console.log('[Maintenance Worker] ⚡ Starting background maintenance loops (30m + 60m).');

runMaintenanceCycle().catch(err => {
  console.error('[Maintenance Worker] ⚠️ Initial maintenance cycle error:', err.message);
});

prodCronLoop().catch(err => {
  console.error('[Maintenance Worker] ⚠️ Initial prod-cron error:', err.message);
});

setInterval(() => {
  runMaintenanceCycle().catch(err => {
    console.error('[Maintenance Worker] ⚠️ Maintenance cycle error:', err.message);
  });
}, MONITOR_INTERVAL_MS);

setInterval(() => {
  prodCronLoop().catch(err => {
    console.error('[Maintenance Worker] ⚠️ Prod-cron loop error:', err.message);
  });
}, PROD_CRON_INTERVAL_MS);
```

- [ ] **Step 2: Replace the cron jobs in `render.yaml` with the worker service**

Replace the two `type: cron` blocks with a single worker service appended after the web service:

```yaml
  - type: worker
    name: stackradar-maintenance
    env: node
    buildCommand: npm install
    startCommand: node scripts/maintenance_worker.js
    envVars:
      - key: NODE_ENV
        value: production
      - key: DB_PATH
        value: /var/data/stackradar.db
    disk:
      name: stackradar-db
      mountPath: /var/data
      sizeGB: 1
```

- [ ] **Step 3: Validate the worker service is present and no cron jobs remain**

Run: `node -e "const f = require('fs').readFileSync('render.yaml','utf8'); if (!f.includes('type: worker') || !f.includes('stackradar-maintenance') || !f.includes('node scripts/maintenance_worker.js')) throw new Error('worker service missing'); if (f.includes('type: cron')) throw new Error('cron jobs should be removed'); console.log('worker service OK')"`
Expected: prints `worker service OK`.

- [ ] **Step 4: Verify the worker starts both loops cleanly**

Run: `DB_PATH=/tmp/sr-worker-test.db node scripts/maintenance_worker.js & sleep 3 && kill %1 2>/dev/null; echo "worker boot OK"`
Expected: prints the worker banner plus `[Daemon] ✅ Autonomous cycle finished cleanly` and the batch scanner output (or transient network skips), then `worker boot OK`. The process must not crash on startup.

- [ ] **Step 5: Commit**

```bash
git add scripts/maintenance_worker.js render.yaml
git commit -m "feat: Render background worker for monitor and prod maintenance daemons"
```

---

### Task 4: CI production E2E smoke test job

**Files:**
- Modify: `.github/workflows/ci.yml:1-35`

**Interfaces:**
- Consumes: `scripts/full_e2e_suite.js` which already honors `E2E_BASE_URL` (skips local server boot when set). Verified behavior: when `E2E_BASE_URL` is set, it calls `waitForServerReady(120000)` and runs all 10 stages against that URL.
- Produces: a `workflow_dispatch`-only job `production-smoke` that runs the suite against `${{ vars.RENDER_PRODUCTION_URL }}`.

- [ ] **Step 1: Write the smoke-test job**

Replace the `jobs:` block's end (after the existing `test-and-validate` job closes) by appending this new job:

```yaml
  production-smoke:
    name: Production E2E Smoke Test
    runs-on: ubuntu-latest
    if: github.event_name == 'workflow_dispatch'
    steps:
    - name: Checkout Source Code
      uses: actions/checkout@v4

    - name: Use Node.js 20.x
      uses: actions/setup-node@v4
      with:
        node-version: 20.x
        cache: 'npm'

    - name: Install Dependencies
      run: npm ci

    - name: Run E2E Suite Against Live Production
      run: node scripts/full_e2e_suite.js
      env:
        E2E_BASE_URL: ${{ vars.RENDER_PRODUCTION_URL }}
```

Also update the top trigger to include manual dispatch:

```yaml
on:
  push:
    branches: [ "master", "main" ]
  pull_request:
    branches: [ "master", "main" ]
  workflow_dispatch:
```

- [ ] **Step 2: Validate the workflow file parses**

Run: `node -e "const f = require('fs').readFileSync('.github/workflows/ci.yml','utf8'); if(!f.includes('production-smoke') || !f.includes('E2E_BASE_URL')) throw new Error('workflow missing smoke job'); console.log('workflow OK')"`
Expected: prints `workflow OK`.

- [ ] **Step 3: Add `RENDER_PRODUCTION_URL` as a repo variable (documented, not committed)**

Add a line to `.env.example` (create if missing) so operators know to set it:

```
# GitHub Actions variable for the live-deployment E2E smoke test
# Set at: https://github.com/richypati/stackradar/settings/variables/actions
RENDER_PRODUCTION_URL=https://stackradar-api.onrender.com
```

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/ci.yml .env.example
git commit -m "ci: add workflow_dispatch production E2E smoke test against live deployment"
```

---

### Task 5: Stop tracking the SQLite DB in git

**Files:**
- Modify: `.gitignore:1-8`
- Delete from index: `stackradar.db` (keep working copy)

**Interfaces:**
- Consumes: the persistent disk path from Tasks 1-2.
- Produces: a repo where `stackradar.db` is never committed, so production DB state cannot leak or conflict.

- [ ] **Step 1: Add the DB to `.gitignore`**

Append to `.gitignore`:

```
stackradar.db
```

- [ ] **Step 2: Untrack the DB without deleting the working copy**

Run: `git rm --cached stackradar.db`
Expected: prints `rm 'stackradar.db'`; the local file remains on disk.

- [ ] **Step 3: Verify the DB is no longer tracked**

Run: `git ls-files | grep -c stackradar.db`
Expected: prints `0`.

- [ ] **Step 4: Confirm local server still boots with the default DB**

Run: `DB_PATH=/tmp/sr-git-test.db node server.js & sleep 1 && curl -s http://127.0.0.1:3000/api/v1/system/stats | head -c 80; kill %1 2>/dev/null`
Expected: a JSON response with `"success": true`. (Use any free port if 3000 is busy.)

- [ ] **Step 5: Commit**

```bash
git add .gitignore
git commit -m "chore: stop tracking stackradar.db in git"
```

---

### Task 6: Full verification before release

**Files:**
- None (verification only).

**Interfaces:**
- Consumes: all prior tasks.
- Produces: a green, releasable state for `v5.0.0`.

- [ ] **Step 1: Run the complete local test suite**

Run: `npm test`
Expected: unit tests PASS, then all 10 E2E stages PASSED with zero console/JS errors.

- [ ] **Step 2: Verify the full diff**

Run: `git status && git diff --stat HEAD`
Expected: only `lib/db.js`, `test/app.test.js`, `render.yaml`, `.github/workflows/ci.yml`, `.env.example`, `.gitignore` changed/added; `stackradar.db` untracked.

- [ ] **Step 3: Create tag and release**

Run: `git push origin master-2:master && git tag v5.0.0 && git push origin v5.0.0 && gh release create v5.0.0 --title "Release v5.0.0: Reliability & Persistent Infrastructure" --notes "Phase 1 of reliability-first roadmap — Render deployment with persistent disk, cron daemons, Stripe env, production E2E smoke test, DB no longer tracked in git."`

- [ ] **Step 4: Deploy from tag and smoke-test live**

Deploy on Render from the `v5.0.0` tag, then in GitHub Actions run the `production-smoke` workflow (workflow_dispatch) with `RENDER_PRODUCTION_URL` set.
Expected: production E2E smoke job passes all 10 stages against the live URL.

---

## Self-Review

**Spec coverage:**
- Render web service + persistent disk → Task 2. ✔
- monitor.js (30 min) + prod_cron.js (60 min) loops → Task 3 (worker service). ✔
- SQLite on persistent disk (radar/alerts/keys/cache survive) → Tasks 1-2. ✔
- Stripe env vars on Render → Task 2. ✔
- E2E suite targets real production URL + CI smoke job → Task 4. ✔
- Exit criteria (cold start → 10/10 E2E, radar/alerts/cache survive restart, paid checkout returns session URL) → Task 6 verification. ✔

**Placeholder scan:** No TBD/TODO; every step has concrete commands and code. Stripe secret values intentionally omitted (`sync: false`) — that is the correct design, not a placeholder.

**Type consistency:** `resolveDbPath(env)` signature identical between Task 1 test and implementation; `DB_PATH=/var/data/stackradar.db` value consistent across Tasks 1-3; `E2E_BASE_URL` usage in Task 4 matches the existing suite behavior (verified in the codebase).
