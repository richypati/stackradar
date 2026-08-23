import { defineWorkersConfig } from "@cloudflare/vitest-pool-workers/config";

export default defineWorkersConfig({
  // process.env is not readable inside the vitest-pool-workers (Workers) sandbox,
  // so the network-gate flag is resolved here in Node and baked in at bundle time.
  //
  // The accuracy harness (test/accuracy.test.ts) live-fetches known sites, so it
  // must NOT run on every CI push. It is gated off only on explicit opt-out via
  // CI_SKIP_NETWORK=1 (set by the workers-test job). Bare CI=true that GitHub
  // Actions exports automatically must NOT skip: the dedicated data-quality job
  // relies on that to run the live harness on a schedule + manual dispatch.
  define: {
    __CI_SKIP_NETWORK__: JSON.stringify(process.env.CI_SKIP_NETWORK === "1"),
  },
  test: {
    setupFiles: ["./test/apply-schema.ts"],
    // fp-canary.test.ts is the release-gate FP regression guard: it asserts the
    // target resource-context behavior and is intentionally RED until Dev's FP
    // reduction lands. It must NOT break the default suite (which blocks every
    // PR); the dedicated `regression-gate` CI job runs it explicitly.
    exclude: ["**/node_modules/**", "test/fp-canary.test.ts"],
    poolOptions: {
      workers: {
        wrangler: { configPath: "./wrangler.toml", environment: "test" },
      },
    },
  },
});
