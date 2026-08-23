import { describe, it, expect } from "vitest";
import { SIGNATURES, matchSignatures } from "../src/lib/signatures";

describe("signatures catalog", () => {
  it("has at least 50 real technology signatures", () => {
    expect(SIGNATURES.length).toBeGreaterThanOrEqual(50);
  });

  it("detects a new PayPal signature from headers", () => {
    const matches = matchSignatures({ "x-paypal-request-id": "abc123" }, "<html>paypal.com</html>");
    expect(matches.some(m => m.name === "PayPal")).toBe(true);
  });

  it("detects OpenAI from HTML", () => {
    const matches = matchSignatures({}, `<html><a href="https://openai.com">OpenAI</a><script src="https://platform.openai.com/static/js/app.js"></script></html>`);
    expect(matches.some(m => m.name === "OpenAI")).toBe(true);
  });

  it("grades per-tech confidence by evidence, not the catalog's static label", () => {
    // Next.js fired on a single HTML substring → weak evidence, must not be "high".
    const singleHtml = matchSignatures({}, `<script src="/_next/static/x.js"></script>`);
    expect(singleHtml.find(m => m.name === "Next.js")?.confidence).toBe("low");
    // Same signature with two independent HTML signals → stronger evidence.
    const twoHtml = matchSignatures({}, `<script src="/_next/static/x.js"></script><script>window.__NEXT_DATA__={}</script>`);
    expect(twoHtml.find(m => m.name === "Next.js")?.confidence).toBe("medium");
    // Header + html independent signals → strong evidence, may reach "high".
    const headerPlusHtml = matchSignatures(
      { "x-powered-by": "Next.js" },
      `<script src="/_next/static/x.js"></script><script>window.__NEXT_DATA__={}</script>`,
    );
    expect(headerPlusHtml.find(m => m.name === "Next.js")?.confidence).toBe("high");
  });

  it("never over-claims above the catalog's declared ceiling", () => {
    // OpenAI is declared "medium" in the catalog; even with multiple signals it
    // must not be promoted to "high".
    const html = `<script src="https://platform.openai.com/static/js/app.js"></script><a href="https://openai.com">OpenAI</a>`;
    const openai = matchSignatures({}, html).find(m => m.name === "OpenAI");
    expect(openai?.confidence).not.toBe("high");
  });

  it("detects component types from a validated Content-Security-Policy host-source", () => {
    // A precise host-source in a strong (code-loading) directive is real evidence.
    const csp =
      "default-src 'self' *.vercel.com; connect-src ws-us3.pusher.com https://*.ingest.sentry.io; script-src js.stripe.com";
    const matches = matchSignatures({ "content-security-policy": csp }, "");
    expect(matches.some(m => m.name === "Pusher")).toBe(true);
    expect(matches.some(m => m.name === "Stripe")).toBe(true);
    // Sentry appears only as a wildcard source (weak, no corroboration) -> not reported.
    expect(matches.some(m => m.name === "Sentry")).toBe(false);
    // Contentful is not referenced at all.
    expect(matches.some(m => m.name === "Contentful")).toBe(false);
  });

  it("does not detect Contentful from a frame-ancestors or image-CDN reference", () => {
    // stripe.com exposes `app.contentful.com` in frame-ancestors (who may frame
    // the page, not what the site loads) — must NOT surface as Contentful.
    const frameAncestors = matchSignatures(
      { "content-security-policy": "frame-ancestors https://app.contentful.com 'self'" },
      "",
    );
    expect(frameAncestors.some(m => m.name === "Contentful")).toBe(false);
    // vercel.com allows images.ctfassets.net in img-src (passive allowlist) — weak,
    // and with no HTML corroboration it must not surface either.
    const imgSrc = matchSignatures(
      { "content-security-policy": "img-src https://images.ctfassets.net 'self'" },
      "",
    );
    expect(imgSrc.some(m => m.name === "Contentful")).toBe(false);
    // A wildcard `*.contentful.com` in connect-src alone is not proof of use.
    const wildcard = matchSignatures(
      { "content-security-policy": "connect-src https://*.contentful.com 'self'" },
      "",
    );
    expect(wildcard.some(m => m.name === "Contentful")).toBe(false);
  });

  it("requires a corroborating signal for weak CSP evidence", () => {
    // A weak (wildcard) connect-src without any HTML/non-CSP signal is not enough.
    const weakOnly = matchSignatures(
      { "content-security-policy": "connect-src https://*.ingest.sentry.io 'self'" },
      "",
    );
    expect(weakOnly.some(m => m.name === "Sentry")).toBe(false);
    // The same weak source corroborated by an HTML signal IS reported.
    const weakCorroborated = matchSignatures(
      { "content-security-policy": "connect-src https://*.ingest.sentry.io 'self'" },
      `<html><script src="https://browser.sentry-cdn.com/5/5.30.4/bundle.min.js"></script></html>`,
    );
    expect(weakCorroborated.some(m => m.name === "Sentry")).toBe(true);
  });

  it("keeps a precise strong CSP host-source as real evidence without HTML", () => {
    // Stripe's own site loads js.stripe.com as a precise script-src/frame-src
    // source but the marketing homepage HTML does not reference the payment SDK.
    const stripe = matchSignatures(
      { "content-security-policy": "script-src https://js.stripe.com 'self'; connect-src https://r.stripe.com 'self'" },
      "",
    );
    expect(stripe.find(m => m.name === "Stripe")?.confidence).toBe("medium");
  });

  it("does not match Tailwind CSS on class-name prose alone", () => {
    const matches = matchSignatures({}, `<html><body class="flex items-center px-4 bg-white shadow-md">hello</body></html>`);
    expect(matches.some(m => m.name === "Tailwind CSS")).toBe(false);
  });

  it("matches Tailwind CSS only on a real asset/config marker", () => {
    const asset = matchSignatures({}, `<html><link rel="stylesheet" href="https://cdn.tailwindcss.com/3.4.0"></html>`);
    expect(asset.some(m => m.name === "Tailwind CSS")).toBe(true);
    const config = matchSignatures({}, `<html><script src="/js/tailwind.config.js"></script></html>`);
    expect(config.some(m => m.name === "Tailwind CSS")).toBe(true);
  });

  it("does not match Bootstrap on class-name prose alone", () => {
    const matches = matchSignatures({}, `<html><div class="container"><div class="row"><div class="col-md-6"><button class="btn btn-primary"></html>`);
    expect(matches.some(m => m.name === "Bootstrap")).toBe(false);
  });

  it("matches Bootstrap only on a real asset reference", () => {
    const asset = matchSignatures({}, `<html><link rel="stylesheet" href="/dist/css/bootstrap.min.css"></html>`);
    expect(asset.some(m => m.name === "Bootstrap")).toBe(true);
    const cdn = matchSignatures({}, `<html><link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.8/dist/css/bootstrap.min.css"></html>`);
    expect(cdn.some(m => m.name === "Bootstrap")).toBe(true);
  });

  it("requires the nginx version slash in the server header", () => {
    expect(matchSignatures({ server: "nginx" }, "").some(m => m.name === "Nginx")).toBe(false);
    expect(matchSignatures({ server: "nginx/1.24.0" }, "").some(m => m.name === "Nginx")).toBe(true);
  });

  it("does not match Varnish from a Fastly-style via header", () => {
    const viaOnly = matchSignatures({ via: "1.1 varnish (Varnish/5.0) fastly" }, "");
    expect(viaOnly.some(m => m.name === "Varnish")).toBe(false);
    const xVarnish = matchSignatures({ "x-varnish": "12345" }, "");
    expect(xVarnish.some(m => m.name === "Varnish")).toBe(true);
  });

  it("does not match Anthropic from prose text or a bare anchor link", () => {
    const prose = matchSignatures({}, `<html><p>Built with Claude and Anthropic</p></html>`);
    expect(prose.some(m => m.name === "Anthropic")).toBe(false);
    // A bare anchor link to the vendor homepage is a sponsor/credit, not a load.
    const linked = matchSignatures({}, `<html><a href="https://anthropic.com">Claude</a></html>`);
    expect(linked.some(m => m.name === "Anthropic")).toBe(false);
    // A genuine resource load still detects it.
    const loaded = matchSignatures({}, `<html><script src="https://cdn.anthropic.com/claude.js"></script></html>`);
    expect(loaded.some(m => m.name === "Anthropic")).toBe(true);
  });

  it("does not match GitHub Pages from a referenced github.io URL or a bare GitHub.com header", () => {
    // A referenced github.io asset is not a Pages host in itself.
    const url = matchSignatures({}, `<html><video src="https://sveltejs.github.io/assets/preview.mp4"></html>`);
    expect(url.some(m => m.name === "GitHub Pages")).toBe(false);
    // The `server: GitHub.com` header is what GitHub's own site sends too, so on a
    // non-github.io hostname it must NOT be labelled GitHub Pages (self-fire bug).
    const header = matchSignatures({ server: "GitHub.com" }, "", "github.com");
    expect(header.some(m => m.name === "GitHub Pages")).toBe(false);
  });

  it("matches GitHub Pages only on a *.github.io hostname", () => {
    const pages = matchSignatures({ server: "GitHub.com" }, "", "octocat.github.io");
    expect(pages.some(m => m.name === "GitHub Pages")).toBe(true);
    // No github.io hostname, no GitHub Pages even with the GitHub.com header.
    const custom = matchSignatures({ server: "GitHub.com" }, "", "custom.example.com");
    expect(custom.some(m => m.name === "GitHub Pages")).toBe(false);
  });

  it("does not match Keycloak from prose text", () => {
    expect(matchSignatures({}, `<html><p>we use keycloak for SSO</p></html>`).some(m => m.name === "Keycloak")).toBe(false);
    expect(matchSignatures({}, `<html><a href="/user/login/keycloak">Log in</a></html>`).some(m => m.name === "Keycloak")).toBe(true);
  });

  it("does not match WooCommerce from prose text or a bare brand link", () => {
    expect(matchSignatures({}, `<html><p>woocommerce checkout</p></html>`).some(m => m.name === "WooCommerce")).toBe(false);
    expect(matchSignatures({}, `<html><a href="https://woocommerce.com/">WooCommerce</a></html>`).some(m => m.name === "WooCommerce")).toBe(false);
    expect(matchSignatures({}, `<html><link href="https://woocommerce.com/wp-content/plugins/woocommerce/assets/js/js-cookie.js"></html>`).some(m => m.name === "WooCommerce")).toBe(true);
  });

  it("does not match D3.js / Amazon S3 from incidental embedded-script text", () => {
    // Incidental mentions of a library or a storage host inside an unrelated
    // embedded script (the github.com phantom-trigger case) must not count as a
    // match. Contentful is intentionally excluded here: ctfassets.net is
    // Contentful's exclusive asset CDN, so a real reference is genuine evidence.
    const incidental = `<html><script>const assets=["ctfassets.net","d3.js","https://cdn.s3.amazonaws.com/x.png","bucket.s3.us-east-1.amazonaws.com"];</script></html>`;
    const m = matchSignatures({}, incidental);
    expect(m.some(x => x.name === "D3.js")).toBe(false);
    expect(m.some(x => x.name === "Amazon S3")).toBe(false);
  });

  it("matches D3.js / Amazon S3 when actually loaded as a resource", () => {
    const loaded = `<html><script src="https://cdn.jsdelivr.net/npm/d3.v7.min.js"></script><script src="https://mybucket.s3.amazonaws.com/app.js"></script></html>`;
    const m = matchSignatures({}, loaded);
    expect(m.some(x => x.name === "D3.js")).toBe(true);
    expect(m.some(x => x.name === "Amazon S3")).toBe(true);
  });

  it("catalog exceeds 300 matchers with source + evidence", () => {
    expect(SIGNATURES.length).toBeGreaterThan(300);
    for (const s of SIGNATURES) {
      expect(typeof s.source).toBe("string");
      expect(Array.isArray(s.evidence)).toBe(true);
      expect(s.evidence.length).toBeGreaterThan(0);
    }
  });
});
