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
    const matches = matchSignatures({}, `<html><script src="/_next/static/chunks/openai.js"></script></html>`);
    expect(matches.some(m => m.name === "OpenAI")).toBe(true);
  });
});
