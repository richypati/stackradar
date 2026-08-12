import { defineWorkersConfig } from "@cloudflare/vitest-pool-workers/config";

export default defineWorkersConfig({
  // process.env is not readable inside the vitest-pool-workers (Workers) sandbox,
  // so the CI_SKIP_NETWORK flag is resolved here in Node and baked in at bundle time.
  define: {
    __CI_SKIP_NETWORK__: JSON.stringify(process.env.CI_SKIP_NETWORK === "1"),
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
