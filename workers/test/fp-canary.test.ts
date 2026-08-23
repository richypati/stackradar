import { describe, it, expect } from "vitest";
import { matchSignatures } from "../src/lib/signatures";

/**
 * FP canary spec — the release-gate regression guard.
 *
 * Asserts the *target* resource-context behavior for the highest-FP offenders
 * Dev profiled across the 200-domain sample (mouseflow, newrelic, hugo,
 * logrocket, plus the already-anchored getbootstrap/tailwind).
 *
 * A detection must fire only when the vendor is *loaded as a resource*
 * (script src / link href / iframe src / explicit header), not when its domain
 * merely appears in body text, a footer credit, a blog link, or a cookie banner.
 *
 * These canaries are RED on the current signature catalog (which still fires on
 * bare-domain mentions) — that is the intended, honest red gate. They flip green
 * when Dev's resource-context anchoring lands. Until then the regression-gate CI
 * job stays red, which is the agreed signal that FP blocks shipping.
 *
 * Run by the `regression-gate` CI job (not the default workers suite), so they
 * block FP shipping without breaking unrelated PRs:
 *   npx vitest run test/fp-canary.test.ts
 */

const PROSE_MENTION =
  '<html><body><p>Built on Hugo with LogRocket for sessions and Mouseflow heatmaps.</p>' +
  '<a href="https://newrelic.com">Monitoring</a></body></html>';

describe("FP canary: bare-domain / prose mention must not fire", () => {
  it("Mouseflow does not fire on a bare mouseflow.com prose/link mention", () => {
    const m = matchSignatures({}, '<html><a href="https://mouseflow.com">Mouseflow</a></html>');
    expect(m.some((x) => x.name === "Mouseflow")).toBe(false);
  });

  it("New Relic does not fire on a bare newrelic.com prose/link mention", () => {
    const m = matchSignatures({}, '<html><a href="https://newrelic.com">New Relic</a></html>');
    expect(m.some((x) => x.name === "New Relic")).toBe(false);
  });

  it("LogRocket does not fire on a bare logrocket.com prose/link mention", () => {
    const m = matchSignatures({}, '<html><a href="https://logrocket.com">LogRocket</a></html>');
    expect(m.some((x) => x.name === "LogRocket")).toBe(false);
  });

  it("Hugo does not fire on prose containing the word hugo", () => {
    const m = matchSignatures({}, '<html><p>we built this site with hugo</p></html>');
    expect(m.some((x) => x.name === "Hugo")).toBe(false);
  });

  it("none of the canary offenders fire on a combined prose/mention blob", () => {
    const m = matchSignatures({}, PROSE_MENTION);
    for (const name of ["Mouseflow", "New Relic", "LogRocket", "Hugo"]) {
      expect(m.some((x) => x.name === name)).toBe(false);
    }
  });
});

describe("FP canary: real resource-context load still fires", () => {
  it("Mouseflow fires on an actual script src from cdn.mouseflow.com", () => {
    const m = matchSignatures(
      {},
      '<html><script src="https://cdn.mouseflow.com/projects/abc123.js"></script></html>',
    );
    expect(m.some((x) => x.name === "Mouseflow")).toBe(true);
  });

  it("New Relic fires on the browser agent script src", () => {
    const m = matchSignatures(
      {},
      '<html><script src="https://js-agent.newrelic.com/nr-123.min.js"></script></html>',
    );
    expect(m.some((x) => x.name === "New Relic")).toBe(true);
  });

  it("LogRocket fires on the lr-ingest script src", () => {
    const m = matchSignatures(
      {},
      '<html><script src="https://cdn.lr-ingest.io/LogRocket.min.js"></script></html>',
    );
    expect(m.some((x) => x.name === "LogRocket")).toBe(true);
  });

  it("Hugo fires on the generator meta tag", () => {
    const m = matchSignatures(
      {},
      '<html><meta name="generator" content="Hugo 0.120.0"></html>',
    );
    expect(m.some((x) => x.name === "Hugo")).toBe(true);
  });

  it("getbootstrap / Tailwind still fire on real asset references", () => {
    const bs = matchSignatures(
      {},
      '<html><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.8/dist/css/bootstrap.min.css"></html>',
    );
    expect(bs.some((x) => x.name === "Bootstrap")).toBe(true);
    const tw = matchSignatures({}, '<html><link rel="stylesheet" href="https://cdn.tailwindcss.com/3.4.0"></html>');
    expect(tw.some((x) => x.name === "Tailwind CSS")).toBe(true);
  });
});
