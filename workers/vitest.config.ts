import { defineWorkersConfig } from "@cloudflare/vitest-pool-workers/config";

export default defineWorkersConfig({
  // process.env is not readable inside the vitest-pool-workers (Workers) sandbox,
  // so the network-gate flag is resolved here in Node and baked in at bundle time.
  //
  // The accuracy harness (test/accuracy.test.ts) live-fetches 25 known sites, so it
  // must NOT run on every CI push. It is gated off when CI_SKIP_NETWORK=1 (set
  // explicitly by the workers-test job) OR when the standard CI=true that GitHub
  // Actions exports automatically is present — belt and braces.
  define: {
    __CI_SKIP_NETWORK__: JSON.stringify(
      process.env.CI_SKIP_NETWORK === "1" || process.env.CI === "true",
    ),
  },
  test: {
    setupFiles: ["./test/apply-schema.ts"],
    poolOptions: {
      workers: {
        wrangler: { configPath: "./wrangler.toml" },
      },
    },
  },
});
