# StackRadar Data Quality, Accounts Recovery & Teams Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Address the second customer-review round: (A) make the intelligence actually precise, (B) add account recovery + email verification, (C) add teams/seats, (D) honest visitor enrichment with a provider interface, (E) production-ready billing verification.

**Architecture:** Five independent streams, each shippable and testable alone. Stream A is the product moat (data precision) and should be done first. Streams B–D are feature streams on the existing Worker-canonical + Express-mirror architecture. Stream E is verification + docs (needs the operator's real Stripe credentials to activate live billing).

**Tech Stack:** TypeScript/ESM on Cloudflare Workers (D1, KV), Express 4 + better-sqlite3 mirror, vitest + miniflare, Node test scripts. No new runtime dependencies.

## Global Constraints

- **Two runtimes must not drift** (Worker canonical, Express mirrors every contract change; contract suite in `npm test` stays green).
- **Backward compatibility on the JSON API** — new fields additive; existing endpoints keep their shapes.
- **No fabricated data.** Enrichment must not invent companies; the budget model stays labeled as an estimate; catalog `source`/`evidence` must be real.
- **Never log or return raw keys, passwords, or tokens** (this includes reset/verification tokens).
- **TDD per task** (failing test → implement → green → commit); `npm test` + `workers/ npm test` green before commit.
- Frontend is duplicated (`public/` + `workers/public`, canonical = `workers/public`); UI tasks edit both via the sync gate.
- Migrations: next numbers are `0007` onward (0006 exists).
- Release after all streams: **v6.4.0**.

---

## Stream A — Catalog Precision (the moat)

Goal: raise the accuracy-harness precision from ~23% to **≥ 50%** without dropping recall below ~90% on the known-site fixtures.

### Task A1: Measure and baseline the false-positive sources

**Files:**
- Modify: `workers/test/accuracy.test.ts` (print per-pattern FP counts)
- Modify: `workers/test/fixtures/known-sites.json` (add ~10 more high-confidence fixtures: marketing sites, docs sites, e-commerce, SaaS)
- Test: `workers/test/accuracy.test.ts`

**Interfaces:**
- Produces: a `--report` mode in the accuracy test that aggregates **which signature names caused false positives** across fixtures and prints them sorted by FP count. This targets the work for A2.

- [ ] **Step 1: Write the failing test** — extend the accuracy test to fail when precision < 50% OR recall < 90% (only when running live, i.e., `CI_SKIP_NETWORK` unset):

```ts
// in workers/test/accuracy.test.ts (live-only gate)
test("catalog precision meets the bar", async () => {
  const summary = await runFixtures(); // existing harness, returns {precision, recall}
  expect(summary.precision).toBeGreaterThanOrEqual(0.5);
  expect(summary.recall).toBeGreaterThanOrEqual(0.9);
});
```

- [ ] **Step 2: Run to verify it fails** (RED — current precision ~23%)
- [ ] **Step 3: Implement** — add the FP-aggregation report to the harness; add the 10 fixtures.
- [ ] **Step 4: Run** — record the FP leaderboard in the report (expected top: Tailwind CSS, Bootstrap, Nginx, Astro, OneTrust, Matomo, jQuery, Preact, Anthropic).
- [ ] **Step 5: Commit** — `feat(intel): precision baseline harness with FP leaderboard`

### Task A2: Tighten the false-positive signatures

**Files:**
- Modify: `workers/src/lib/signatures.ts`, `lib/signatures.js`
- Test: `workers/test/signatures.test.ts`, `test/lib.test.js`, `workers/test/accuracy.test.ts`

**Interfaces:**
- Produces: tightened signatures with the same `name`s but precise patterns. Example required changes:
  - **Tailwind CSS**: drop the class-attribute mega-regex; keep only `/tailwindcss/i` on `href`/`src` (e.g. `href=".../tailwindcss@3...`), plus `htmlPatterns: [/tailwindcss\.com\/docs/]`; set `confidence: "high"` so it stops matching every site.
  - **Bootstrap**: drop the class-regex; require a real asset reference: `/bootstrap(?:\.min)?\.(css|js)/` or `cdn.jsdelivr.net/npm/bootstrap`.
  - **Nginx**: keep `server: /nginx/i` but require it NOT combined with generic `via:`; add a header-only marker (`server` header containing `nginx/`) and move to `confidence: "medium"`.
  - **Bare-substring entries flagged in the v6.3.0 review** (SWR, Redux, Axios, Lodash, dayjs, jQuery, Preact, Matomo, Anthropic, OneTrust, Astro, Varnish, Keycloak): change any `/^.../ `un-anchored substring pattern` to an anchored asset marker (e.g. jQuery → `/jquery(?:\.min)?\.js/`), or delete the entry if no real marker exists.
- Verify by rerunning the live harness: precision ≥ 50%, recall ≥ 90%.

- [ ] **Step 1: Write the failing test** — the A1 precision test is the failing bar.
- [ ] **Step 2: Run to verify it fails** (RED)
- [ ] **Step 3: Implement** — tighten per the Interfaces list, both runtimes, keeping names stable. Never weaken an honest `source`/`evidence`.
- [ ] **Step 4: Run** — live harness shows precision ≥ 50% / recall ≥ 90%; full suites green.
- [ ] **Step 5: Commit** — `fix(intel): tighten false-positive signatures; precision to ≥50%`

### Task A3: Precision gate in CI

**Files:**
- Modify: `.github/workflows/ci.yml`
- Test: `.github/workflows/ci.yml` (manual validation)

**Interfaces:**
- Produces: a `data-quality` CI job (manual `workflow_dispatch` + `schedule: cron`) that runs the live accuracy harness and fails on precision < 50% / recall < 90%. The regular `workers-test` job keeps `CI_SKIP_NETWORK=1`.

- [ ] **Step 1: Write the failing test** — n/a (CI job; validate by running the harness locally with the gate).
- [ ] **Step 2: Run** — `npx vitest run test/accuracy.test.ts` locally with the precision gate on.
- [ ] **Step 3: Implement** — add the `data-quality` job (runs `CI_SKIP_NETWORK=` unset, so the live harness runs; fails on the precision gate).
- [ ] **Step 4: Run** — job passes against current precision.
- [ ] **Step 5: Commit** — `ci(intel): scheduled data-quality precision gate`

---

## Stream B — Account Recovery & Email Verification

Goal: email verification on signup + password reset with expiring tokens, behind a pluggable mailer.

### Task B1: Pluggable mailer (console default, provider-ready)

**Files:**
- Create: `workers/src/lib/mailer.ts`, `lib/mailer.js`
- Modify: `workers/wrangler.toml` (`[vars] MAILER = "console"`, `MAILER_FROM`)
- Test: `workers/test/db.test.ts` (unit), `test/lib.test.js`

**Interfaces:**
- Produces: `sendMail(env, { to, subject, text, html? }): Promise<{ sent: boolean; provider: string }>`. `MAILER=console` (default) logs the message and returns `{sent:true, provider:"console"}`. Interface is ready for `MAILER=resend`/`smtp` (provider adapter stubs return `{sent:false, provider:"unconfigured"}` when a key is absent — never throw, never log the body secrets).

- [ ] **Step 1: Write the failing test** — `sendMail` with `MAILER=console` returns `{sent:true, provider:"console"}` and logs; `MAILER=resend` without key returns `{sent:false, provider:"unconfigured"}` without throwing.
- [ ] **Step 2: Run to verify it fails** (RED — module missing)
- [ ] **Step 3: Implement** — both runtimes.
- [ ] **Step 4: Run to verify it passes** — focused tests + full suites.
- [ ] **Step 5: Commit** — `feat(auth): pluggable mailer (console default, provider-ready)`

### Task B2: Email verification on signup

**Files:**
- Create: `workers/migrations/0007_verification.sql` (`email_verifications` table + `users.email_verified` column), Express guarded bootstrap
- Modify: `workers/src/lib/db.ts`, `lib/db.js`; `workers/src/lib/auth.ts`, `lib/auth.js`; `workers/src/routes.ts`, `server.js`
- Test: `workers/test/db.test.ts`, `test/api.test.js`

**Interfaces:**
- Table: `email_verifications(id, user_id, token_hash UNIQUE, expires_at, created_at)`; `users.email_verified INTEGER DEFAULT 0`.
- Endpoints: `POST /api/v1/auth/signup` → 201 + sends a verification email (token 32-byte hex, hashed at rest, 24h expiry) + `GET /api/v1/auth/verify?token=...` → marks verified (200) / 400 invalid-or-expired.
- **Login policy decision:** accounts without `email_verified` may NOT log in (login returns 401 `EMAIL_NOT_VERIFIED`). The sandbox and legacy demo accounts are seeded `email_verified=1`.
- Helper: `createVerificationToken(userId)`, `verifyEmailToken(token)`.

- [ ] **Step 1: Write the failing test** — signup sends a verification token; unverified login → 401 with the specific error; `verify?token=` marks verified; second verify → 400; expired token → 400.
- [ ] **Step 2: Run to verify it fails** (RED)
- [ ] **Step 3: Implement** — migration + helpers + routes, both runtimes. Verification email goes through `sendMail` (console log in tests).
- [ ] **Step 4: Run to verify it passes** — full suites (existing auth tests must be updated to verify their accounts first — add a test helper `verifyAccount(email)`).
- [ ] **Step 5: Commit** — `feat(auth): email verification on signup`

### Task B3: Password reset

**Files:**
- Create: `workers/migrations/0008_password_resets.sql` (`password_resets` table), Express guarded bootstrap
- Modify: `workers/src/routes.ts`, `server.js`; `workers/src/lib/auth.ts`, `lib/auth.js`
- Test: `test/api.test.js`, `workers/test/db.test.ts`

**Interfaces:**
- Table: `password_resets(id, user_id, token_hash UNIQUE, expires_at, created_at)`.
- Endpoints: `POST /api/v1/auth/forgot` `{email}` → always 200 (even if unknown — no account enumeration); sends a reset email with a 1-hour token. `POST /api/v1/auth/reset` `{token, password}` → resets the password + revokes all sessions + deletes the reset token; 400 invalid/expired.
- `resetPassword(token, newPassword)` helper: validates, hashes, updates, deletes user's sessions + the token.

- [ ] **Step 1: Write the failing test** — forgot → 200 always; reset with valid token changes the password (old fails, new works) and revokes sessions; invalid/expired token → 400; unknown email → 200 (no enumeration).
- [ ] **Step 2: Run to verify it fails** (RED)
- [ ] **Step 3: Implement** — both runtimes.
- [ ] **Step 4: Run to verify it passes** — full suites.
- [ ] **Step 5: Commit** — `feat(auth): password reset with expiring tokens`

---

## Stream C — Teams / Seats

Goal: organizations + memberships + org-scoped API keys, so a team can share keys and usage.

### Task C1: Organizations & memberships data model

**Files:**
- Create: `workers/migrations/0009_orgs.sql` (`organizations`, `memberships`), Express guarded bootstrap
- Modify: `workers/src/lib/db.ts`, `lib/db.js`
- Test: `workers/test/db.test.ts`, `test/lib.test.js`

**Interfaces:**
- Tables: `organizations(id, name, owner_user_id, created_at)`; `memberships(user_id, org_id, role TEXT CHECK(role IN ('owner','admin','member')), created_at, PRIMARY KEY(user_id, org_id))`.
- Helpers: `createOrg(ownerUserId, name)`, `addMember(orgId, userId, role)`, `getOrgMembers(orgId)`, `getUserOrgs(userId)`, `getOrgRole(orgId, userId)`.
- `api_keys` gains `org_id INTEGER` (nullable) — migration adds the column; keys created while an org is active on the session belong to that org.

- [ ] **Step 1: Write the failing test** — createOrg sets owner as `owner` member; addMember/getOrgMembers round-trip; getUserOrgs lists orgs; getOrgRole returns the role; api_keys.org_id column exists.
- [ ] **Step 2: Run to verify it fails** (RED)
- [ ] **Step 3: Implement** — migration + helpers, both runtimes.
- [ ] **Step 4: Run to verify it passes**
- [ ] **Step 5: Commit** — `feat(teams): organizations & memberships model`

### Task C2: Org API surface (create, invite member, list, org-scoped keys)

**Files:**
- Modify: `workers/src/routes.ts`, `server.js`; `workers/src/lib/auth.ts`, `lib/auth.js` (session gains `orgId`)
- Test: `test/api.test.js`, `workers/test/db.test.ts`

**Interfaces:**
- Endpoints (all session-gated; owner/admin can add members):
  - `POST /api/v1/orgs` `{name}` → 201 `{id, name, role:'owner'}`
  - `GET /api/v1/orgs` → the user's orgs with their role
  - `POST /api/v1/orgs/:id/members` `{email, role}` → adds a user by email (404 if no such user; only owner/admin)
  - `GET /api/v1/orgs/:id/members` → member list (owner/admin/member)
  - `GET /api/v1/orgs/:id/keys` → the org's API keys (masked)
- Session selects the active org: `POST /api/v1/orgs/:id/activate` sets `activeOrgId` on the session row; keys generated while active get `org_id`.
- Authz: non-member → 403; member (non-admin) cannot add/remove members.

- [ ] **Step 1: Write the failing test** — create org; invite a second user; second user activates org + lists members; non-member → 403; member without role cannot invite → 403; a key generated with the org active carries org_id.
- [ ] **Step 2: Run to verify it fails** (RED)
- [ ] **Step 3: Implement** — both runtimes (sessions table gains `org_id` via migration 0009).
- [ ] **Step 4: Run to verify it passes**
- [ ] **Step 5: Commit** — `feat(teams): org API with member invites and org-scoped keys`

---

## Stream D — Honest Visitor Enrichment

Goal: replace the "IP + path log" with a real company-enrichment provider interface, honest labels, and graceful degradation.

### Task D1: Enrichment provider interface + reverse-DNS best-effort

**Files:**
- Create: `workers/src/lib/enrichment.ts`, `lib/enrichment.js`
- Modify: `workers/src/routes.ts` (`/api/v1/visitor/identify`), `server.js`
- Modify: `workers/wrangler.toml` (`ENRICHMENT_MODE = "none"` var)
- Test: `workers/test/db.test.ts`, `test/api.test.js`

**Interfaces:**
- Produces: `enrichCompany(ip): Promise<{ company?: string; domain?: string; source: "rdns" | "provider" | "none" }>`.
  - `ENRICHMENT_MODE=rdns` (default): best-effort reverse DNS of the IP via `fetch("https://dns.google/resolve?name="+ip+"&type=PTR")`; extract a corporate-looking hostname as `company`; never fabricate. On failure → `{source:"none"}`.
  - `ENRICHMENT_MODE=provider` + `ENRICHMENT_PROVIDER_URL`/`ENRICHMENT_PROVIDER_TOKEN`: POST the IP to the provider URL, read `company`/`domain` from a documented JSON shape; on failure → `{source:"none"}`, never throw.
  - `ENRICHMENT_MODE=none`: returns `{source:"none"}` immediately.
- `/api/v1/visitor/identify` stores the enrichment result on the visitor row (`visitor_logs.company`, `visitor_logs.company_source`) and includes it in the response; the feed includes it. UI copy stays honest: "company (best-effort)".
- Migration `0010_visitor_enrichment.sql` adds the two columns.

- [ ] **Step 1: Write the failing test** — `ENRICHMENT_MODE=none` → source "none" + no company; `rdns` with a stubbed PTR fetch returns a company; provider mode without URL → "none" (no throw); identify response + feed include company fields.
- [ ] **Step 2: Run to verify it fails** (RED)
- [ ] **Step 3: Implement** — both runtimes.
- [ ] **Step 4: Run to verify it passes**
- [ ] **Step 5: Commit** — `feat(visitor): pluggable company enrichment (rdns/provider/none)`

---

## Stream E — Production Billing Verification

Goal: make live Stripe billing verifiable and documented; activating it requires the operator's real credentials.

### Task E1: Stripe self-check + operator guide

**Files:**
- Create: `scripts/verify_stripe.js`
- Modify: `docs/ARCHITECTURE.md`, `README.md`, `.env.example`
- Test: `scripts/verify_stripe.js` (run with no key → clear failure message, exit 1)

**Interfaces:**
- Produces: `node scripts/verify_stripe.js` — checks `STRIPE_SECRET_KEY` is set and reachable (`GET /v1/balance`), reports the account/billing mode (test vs live), and prints the exact `wrangler secret put STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` commands for the Worker plus the Render secret names. With no key → prints instructions and exits 1.
- Docs: an "Activating live billing" section in README/ARCHITECTURE.

- [ ] **Step 1: Write the failing test** — run without a key → exit 1 + instructive output.
- [ ] **Step 2: Run to verify it fails** (RED)
- [ ] **Step 3: Implement** — script + docs. (Live activation needs the operator's real keys — flagged as a manual step, not automatable here.)
- [ ] **Step 4: Run to verify it passes**
- [ ] **Step 5: Commit** — `docs(billing): Stripe self-check + operator activation guide`

---

## Self-Review Summary

**Spec coverage:**
- Precision ≥ 50% / recall ≥ 90% → A1, A2, A3
- Account recovery + email verification → B1, B2, B3
- Teams/seats → C1, C2
- Honest enrichment → D1
- Production billing → E1 (live activation requires operator credentials)

**Sequencing:** A → B → C → D → E. A is independent and highest value; B/C/D are feature streams; E is docs/verification.

**Migrations (deploy order):** 0007 (verification) → 0008 (password resets) → 0009 (orgs + api_keys.org_id + sessions.org_id) → 0010 (visitor enrichment).

**Deferred from previous round (not in this plan):** explicit CSRF tokens (SameSite=Lax mitigates); SAML SSO (OIDC exists); dropping the visitor feature entirely (enrichment interface chosen instead).

**Versioning:** release **v6.4.0** after all streams (tag + changelog + deploy, following the established flow).
