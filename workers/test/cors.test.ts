import { SELF } from "cloudflare:test";
import { describe, it, expect } from "vitest";

describe("cors", () => {
  it("visitor identify allows cross-origin POSTs", async () => {
    const preflight = await SELF.fetch("https://stackradar.stackradarapp.workers.dev/api/v1/visitor/identify", {
      method: "OPTIONS",
      headers: { Origin: "https://customer.example.com", "Access-Control-Request-Method": "POST" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
    expect(preflight.headers.get("access-control-allow-methods")).toBe("POST, GET, OPTIONS");
    expect(preflight.headers.get("access-control-allow-headers")).toBe("Content-Type");

    const post = await SELF.fetch("https://stackradar.stackradarapp.workers.dev/api/v1/visitor/identify", {
      method: "POST",
      headers: { Origin: "https://customer.example.com", "Content-Type": "application/json" },
      body: JSON.stringify({ domain: "customer.example.com" }),
    });
    expect(post.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("visitor feed allows cross-origin GETs", async () => {
    const preflight = await SELF.fetch("https://stackradar.stackradarapp.workers.dev/api/v1/visitor/feed", {
      method: "OPTIONS",
      headers: { Origin: "https://customer.example.com", "Access-Control-Request-Method": "GET" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");

    const get = await SELF.fetch("https://stackradar.stackradarapp.workers.dev/api/v1/visitor/feed", {
      headers: { Origin: "https://customer.example.com" },
    });
    expect(get.headers.get("access-control-allow-origin")).toBe("*");
  });
});
