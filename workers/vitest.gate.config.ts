import { defineWorkersConfig } from "@cloudflare/vitest-pool-workers/config";

// Gate-only vitest config: runs the FP canary regression spec that is excluded
// from the default suite (so it can't break unrelated PRs). Consumed by the
// `regression-gate` CI job. The canary is intentionally RED until Dev's
// resource-context FP reduction lands — that is the honest FP gate.
export default defineWorkersConfig({
  define: {
    __CI_SKIP_NETWORK__: "true",
  },
  test: {
    setupFiles: ["./test/apply-schema.ts"],
    include: ["test/fp-canary.test.ts"],
    poolOptions: {
      workers: {
        wrangler: { configPath: "./wrangler.toml", environment: "test" },
      },
    },
  },
});
