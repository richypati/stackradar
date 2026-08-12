# StackRadar Runtime Strategy

**Decision (Phase 5):** the **Cloudflare Worker is the single production runtime**. The Express build is retained as the **dev/test harness**. New features land in `workers/` first; the cross-runtime **contract suite** (`test/contract.test.js`) is the gate that keeps the two runtimes behaviorally equal.

## Recommendation

| Runtime | Role |
|---|---|
| **Cloudflare Worker** (`workers/`, TypeScript) | **Production** — `wrangler deploy` → `*.workers.dev` + D1 + static assets. Canonical for features. |
| **Express / Node** (repo root, CommonJS) | **Dev/test harness** — what `npm test` runs against locally; optional self-hosting on Render/Docker. |

## Why

- **Production runs on the Worker.** It is deployed, has the cron triggers, the D1 database, static assets, and OIDC/accounts/export features. Production behavior must therefore be defined by the Worker code.
- **Tests historically ran against Express.** The full `npm test` suite (unit + API integration + E2E) boots the Express server, so the *tested* runtime was Express while the *deployed* runtime was the Worker — a gap.
- **The contract suite closes the gap.** `test/contract.test.js` (Task 5.2) boots **both** runtimes and asserts they agree on route behavior, error shapes, and the exact `AnalysisResult` field set (`ANALYSIS_FIELDS` is exported by both probers and asserted equal). Any feature added to one runtime without the other now fails the gate.
- **One codebase beats two ports.** Every day the Express suite is the primary test harness is a day tests exercise a port instead of the real product. The end state is: **tests run against the Worker**, so tests and production share one codebase by construction.

## Migration timeline: Express test suite → Worker (miniflare)

The goal is for the Express test suite to run against the Worker inside miniflare, so production and tests share one codebase.

1. **Now (Phase 5).** The contract suite boots both runtimes on every `npm test`; `workers/ npm test` (vitest + `@cloudflare/vitest-pool-workers`, i.e. miniflare) already covers 13 files / 103 tests against the Worker's real modules. New features must land in `workers/` and pass the contract suite.
2. **Short term (next milestone).** Port the Express **API integration coverage** (`test/api.test.js`, 97 tests — every route, auth, quota, rate-limit, export, webhook) onto the Worker via miniflare. Reuse the same route matrix, asserting responses directly against the Worker's `handleApi`. Express retains only its unit suites (signatures, probers, payments).
3. **Medium term.** Make the Worker the primary CI gate: `npm test` (root) runs the Worker-based integration suite plus the contract suite; the Express-only suites become optional (`npm run test:express`) until the port is complete.
4. **End state.** The Express build exists only for local interactive development and optional self-hosting. Every automated test — unit, integration, E2E, contract — exercises the Worker. Express `npm test` is retired or reduced to a smoke check.

**Exit criteria:** no test in the root `npm test` pipeline boots the Express server (except the E2E harness if kept), and the contract suite runs green in CI with `npm ci` inside `workers/` first.

## Known remaining drift

The authoritative list lives in [`docs/ARCHITECTURE.md` §13 Known Drift](./ARCHITECTURE.md#13-known-drift-between-implementations). In short, as of Phase 5:

- **Rate limiting**: Express uses in-memory `express-rate-limit` (per-IP); the Worker uses per-key quotas plus a sliding-window `rate_limits` table (D1) for key generation and payment webhooks.
- **`/api/v1/alerts/changes`**: Worker-only (full stack-change history); Express still returns 404 (track/list only).
- **Admin dashboards** `/api/v1/system/{usage,requests,latency,webhooks}`: Worker only.
- **`DELETE /api/v1/keys/verify`**: Express's loose `/keys/:id` route returns 401 vs the Worker's `^\d+$` regex 404 (tracked validation nit).
- **`.html` explicit paths** (e.g. `/index.html`): Cloudflare assets 307→clean URL vs Express 200 (platform default, intentionally not changed).

These are tracked by the contract suite as allowed drift (commented in `test/contract.test.js`) and are candidates for a future parity-fix task.

## What was already reconciled

- **Signature catalog**: now **311 = 311** across both runtimes (was 56 vs 36) — exact parity, asserted by the contract suite.
- **Schema**: Express now has 10 of the Worker's 11 tables; the only gap is `rate_limits`.
- **`contact_emails`**: removed from the Express prober (Task 5.2); `ANALYSIS_FIELDS` in both probers is the field contract.
- **Port normalization & cache-expiry comparison**: both runtimes strip ports and use ISO comparisons.

---

*Last updated: Phase 5 (runtime consolidation).*
