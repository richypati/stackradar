# Phase 2 — Correctness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the fake "Decision-Maker Contact Finder" from the Cloudflare Workers app, fix stale docs/URLs, and clean up leftover artifacts so nothing shipped is broken or misleading.

**Architecture:** The canonical codebase is now `workers/` (post-v6.0.0 migration). Phase 2 removes the fabricated `contact_emails` field from the prober and all UI/rendering that depends on it, updates README/CHANGELOG to reflect reality (38 signatures, no contact finder, Cloudflare deployment), deletes the broken `scripts/e2e_test.js`, and verifies the whole thing against the live `workers.dev` deployment.

**Tech Stack:** TypeScript, Cloudflare Workers, vitest, Puppeteer E2E, git.

## Global Constraints

- API contract change is intentional: `contact_emails` is REMOVED from `analyzeDomain` results. The frontend and E2E suite must be updated in the same release so nothing breaks.
- Node.js version floor: 18.x for repo tests; Workers `npm test` stays 18-compatible; `wrangler` CLI needs Node 20/22.
- Deployment URL: `https://stackradar.stackradarapp.workers.dev`.
- Signature count is **38** (accurate) — do not claim 50+.
- TypeScript strict mode is ON in `workers/`.
- Do NOT modify `workers/src/lib/db.ts`, `maintenance.ts`, or `payments.ts` in this phase.
- `npm test` at repo root stays `node test/app.test.js && node scripts/full_e2e_suite.js`; `workers npm test` stays `vitest run`.

---

### Task 1: Remove contact_emails from the prober

**Files:**
- Modify: `workers/src/lib/prober.ts:30-45,208-230`
- Modify: `workers/test/prober.test.ts`

**Interfaces:**
- Consumes: the `AnalysisResult` interface and `analyzeDomain` in `workers/src/lib/prober.ts`.
- Produces: `AnalysisResult` WITHOUT `contact_emails`; `analyzeDomain` returns results without the field. Later tasks (routes, frontend, tests) rely on this removal.

- [ ] **Step 1: Write the failing test**

Add to `workers/test/prober.test.ts`:

```ts
it("does not fabricate decision-maker contact emails", async () => {
  const result = await analyzeDomain(env, "example.com");
  expect(result).not.toHaveProperty("contact_emails");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd workers && npx vitest run test/prober.test.ts`
Expected: FAIL — `result` still has `contact_emails`.

- [ ] **Step 3: Remove the field**

In `workers/src/lib/prober.ts`:
- Remove `contact_emails: { role: string; email: string }[];` from the `AnalysisResult` interface.
- Remove the `contactEmails` array (lines ~208-214) and the `// Generate Decision-Maker Contact Roles` comment.
- Remove `contact_emails: contactEmails,` from the result object.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd workers && npx vitest run test/prober.test.ts`
Expected: PASS (including the new assertion).

- [ ] **Step 5: Commit**

```bash
git add workers/src/lib/prober.ts workers/test/prober.test.ts
git commit -m "feat: remove fabricated contact_emails from prober results"
```

---

### Task 2: Strip contact finder from the frontend

**Files:**
- Modify: `workers/public/app.js:75-115`
- Modify: `workers/public/index.html:96-99`

**Interfaces:**
- Consumes: the prober result (Task 1) which no longer has `contact_emails`.
- Produces: a frontend that renders tech stack + spend + security grade only — no contact list, no "Decision-Maker Contact Finder" card.

- [ ] **Step 1: Remove the contacts rendering from `app.js`**

In `workers/public/app.js`, delete the `contactsHTML` block (the `const contactsHTML = data.contact_emails ...` block around lines 75-82) and the `\${contactsHTML ? ... : ''}` conditional block (around lines 108-115) from `renderScanResults`. Keep the tech stack, spend, grade, and report-link sections.

- [ ] **Step 2: Remove the feature card from `index.html`**

In `workers/public/index.html`, delete the `🎯 Decision-Maker Contact Finder` card (the `<div class="card">` containing that `<h3>`), leaving the other five feature cards intact.

- [ ] **Step 3: Verify no contact references remain in the frontend**

Run: `grep -rn "contact_emails\|Decision-Maker\|contactsHTML" workers/public/`
Expected: no output.

- [ ] **Step 4: Verify the app still works locally**

Run: `cd workers && npx wrangler dev --port 8787 > /tmp/w2.log 2>&1 & sleep 8 && curl -s -X POST http://127.0.0.1:8787/api/v1/analyze -H "Content-Type: application/json" -d '{"domain":"vercel.com"}' | python3 -c "import json,sys; d=json.load(sys.stdin); print('has contact_emails:', 'contact_emails' in d.get('data',{})); print('domain:', d['data']['domain'])" ; kill %1 2>/dev/null`
Expected: `has contact_emails: False` and the domain echoes back.

- [ ] **Step 5: Commit**

```bash
git add workers/public/app.js workers/public/index.html
git commit -m "feat: remove decision-maker contact finder from frontend"
```

---

### Task 3: Update docs, README, CHANGELOG, and delete the broken e2e script

**Files:**
- Modify: `README.md:1-70`
- Modify: `CHANGELOG.md`
- Delete: `scripts/e2e_test.js`

**Interfaces:**
- Consumes: accurate facts from the codebase (38 signatures, no contact finder, Cloudflare deployment URL).
- Produces: docs that match reality and the broken `scripts/e2e_test.js` removed.

- [ ] **Step 1: Fix the README**

Update `README.md`:
- "Detects 50+ modern frameworks..." → "Detects 38 modern frameworks..."
- Remove the "Decision-Maker Contact Finder" bullet from the features matrix.
- Update the version badge to `v6.0.0`.
- Update the architecture diagram to describe the Cloudflare Workers + D1 stack (Worker, D1, Cron Triggers, Static Assets) instead of Express.
- Note the live deployment: `https://stackradar.stackradarapp.workers.dev`.

- [ ] **Step 2: Add a CHANGELOG entry**

Add under `## [v6.1.0] - 2026-08-10 (Correctness Cleanup)`:
- Removed the fake "Decision-Maker Contact Finder" (`contact_emails` no longer generated or rendered).
- Corrected README signature count to 38 and version badge to v6.0.0.
- Deleted the broken `scripts/e2e_test.js`.
- Updated frontend embed/API URLs to the workers.dev deployment.

- [ ] **Step 3: Delete the broken script**

Run: `git rm scripts/e2e_test.js`
Expected: file removed from the repo.

- [ ] **Step 4: Verify**

Run: `grep -rn "contact_emails\|50+ modern\|hopeful-chandrasekhar.vercel.app\|master-2-liard" README.md CHANGELOG.md scripts/ workers/public/ workers/src/ | grep -v node_modules`
Expected: no output (excluding the intentionally-kept historical CHANGELOG references to past releases, if any).

- [ ] **Step 5: Commit**

```bash
git add README.md CHANGELOG.md
git commit -m "docs: correct feature claims and remove broken e2e script"
```

---

### Task 4: Full verification before release

**Files:**
- None (verification only).

**Interfaces:**
- Consumes: Tasks 1-3.
- Produces: a green, releasable state for `v6.1.0`.

- [ ] **Step 1: Run the repo suite**

Run: `npm test` (repo root)
Expected: unit tests PASS; all 10 E2E stages PASS (the E2E suite must not reference `contact_emails` — check `scripts/full_e2e_suite.js` does not assert on it; if it does, update it in this task).

- [ ] **Step 2: Run the Workers suite**

Run: `cd workers && npm test`
Expected: all Workers tests pass.

- [ ] **Step 3: Verify the diff**

Run: `git status && git diff --stat HEAD`
Expected: only `workers/` (prober, app.js, index.html, tests), `README.md`, `CHANGELOG.md`, and the deletion of `scripts/e2e_test.js`; nothing else.

- [ ] **Step 4: Create tag and release**

Run: `git push origin master-2:master && git tag v6.1.0 && git push origin v6.1.0 && gh release create v6.1.0 --title "Release v6.1.0: Correctness Cleanup" --notes "Removed the fake Decision-Maker Contact Finder; corrected docs to match reality (38 signatures, Cloudflare deployment); deleted broken e2e_test.js."`

- [ ] **Step 5: Deploy and smoke-test**

Run: `cd workers && npx wrangler deploy`
Then trigger the `production-smoke` workflow (E2E against `https://stackradar.stackradarapp.workers.dev`).
Expected: deploy succeeds; production E2E smoke passes all 10 stages.

---

## Self-Review

**Spec coverage:**
- Remove contact_emails generation → Task 1. ✔
- Strip from index.html + app.js → Task 2. ✔
- Update dead URLs → already done in the v6.0.0 post-deploy fix; Task 3 verifies zero remain. ✔
- Fix README/CHANGELOG (38 signatures, correct badge, Cloudflare) → Task 3. ✔
- Delete scripts/e2e_test.js → Task 3. ✔
- Update tests referencing removed fields → Task 1 (prober test) + Task 4 (E2E check). ✔
- Exit criteria (no contact_emails/dead URLs; suites green; live radar feed) → Tasks 3-4 + deploy smoke. ✔

**Placeholder scan:** No TBD/TODO. Every step has concrete commands/content.

**Type consistency:** `AnalysisResult` interface and `analyzeDomain` both drop `contact_emails` in Task 1; no later task references the field; `app.js` reads `data.contact_emails` only in the code Task 2 removes. The E2E suite and README claims are reconciled in Tasks 3-4.
