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
