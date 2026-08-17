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

  it("detects component types from the Content-Security-Policy header", () => {
    // vercel.com serves a CSP that references ctfassets.net (Contentful) and
    // ws pusher — component-level signals that must be picked up from headers.
    const csp = "default-src 'self' *.vercel.com *.ingest.sentry.io ws-us3.pusher.com https://images.ctfassets.net";
    const matches = matchSignatures({ "content-security-policy": csp }, "");
    expect(matches.some(m => m.name === "Contentful")).toBe(true);
    expect(matches.some(m => m.name === "Sentry")).toBe(true);
    expect(matches.some(m => m.name === "Pusher")).toBe(true);
    expect(matches.some(m => m.name === "Stripe")).toBe(false);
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

  it("does not match Anthropic from prose text", () => {
    const prose = matchSignatures({}, `<html><p>Built with Claude and Anthropic</p></html>`);
    expect(prose.some(m => m.name === "Anthropic")).toBe(false);
    const linked = matchSignatures({}, `<html><a href="https://anthropic.com">Claude</a></html>`);
    expect(linked.some(m => m.name === "Anthropic")).toBe(true);
  });

  it("does not match GitHub Pages from a referenced github.io URL", () => {
    const url = matchSignatures({}, `<html><video src="https://sveltejs.github.io/assets/preview.mp4"></html>`);
    expect(url.some(m => m.name === "GitHub Pages")).toBe(false);
    const header = matchSignatures({ server: "GitHub.com" }, "");
    expect(header.some(m => m.name === "GitHub Pages")).toBe(true);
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

  it("catalog exceeds 300 matchers with source + evidence", () => {
    expect(SIGNATURES.length).toBeGreaterThan(300);
    for (const s of SIGNATURES) {
      expect(typeof s.source).toBe("string");
      expect(Array.isArray(s.evidence)).toBe(true);
      expect(s.evidence.length).toBeGreaterThan(0);
    }
  });
});
