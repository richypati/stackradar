import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import {
  createFeedback,
  getFeedback,
  listFeedback,
  setFeedbackStatus,
  triageFeedback,
  type FeedbackRecord,
} from "../src/lib/db";
import { handleApi } from "../src/routes";
import type { PaymentEnv } from "../src/lib/payments";

function apiEnv(): PaymentEnv {
  return { ...env, STRIPE_SECRET_KEY: "test" } as unknown as PaymentEnv;
}

function fakeCtx(): ExecutionContext {
  return { waitUntil: () => {} } as unknown as ExecutionContext;
}

describe("feedback triage", () => {
  it("routes by type and escalates P0 to security+dev", () => {
    expect(triageFeedback("bug", "P2")).toEqual({ owner: "dev", priority: 2 });
    expect(triageFeedback("request", "P1")).toEqual({ owner: "pm", priority: 1 });
    expect(triageFeedback("billing", "P3")).toEqual({ owner: "sales", priority: 3 });
    expect(triageFeedback("question", "P2")).toEqual({ owner: "cs", priority: 2 });
    expect(triageFeedback("praise", "P3")).toEqual({ owner: "cs", priority: 3 });
    expect(triageFeedback("billing", "P0")).toEqual({ owner: "security+dev", priority: 0 });
  });
});

describe("feedback inbox", () => {
  it("persists and auto-triages a submission", async () => {
    const rec = await createFeedback(env, {
      type: "bug",
      severity: "P2",
      message: "The dashboard export returns a 500.",
    });
    expect(rec.id).toBeGreaterThan(0);
    expect(rec.status).toBe("new");
    expect(rec.owner).toBe("dev");
    expect(rec.priority).toBe(2);
    const fetched = await getFeedback(env, rec.id);
    expect(fetched?.message).toBe("The dashboard export returns a 500.");
  });

  it("escalates P0 with priority 0 and security+dev owner", async () => {
    const rec = await createFeedback(env, {
      type: "billing",
      severity: "P0",
      message: "Cannot pay — checkout blocked.",
    });
    expect(rec.owner).toBe("security+dev");
    expect(rec.priority).toBe(0);
  });

  it("lists by owner and status, lowest priority first", async () => {
    const a = await createFeedback(env, { type: "bug", severity: "P1", message: "__list_crash__" });
    const b = await createFeedback(env, { type: "bug", severity: "P3", message: "__list_low__" });
    const dev = await listFeedback(env, { owner: "dev" });
    expect(dev.length).toBeGreaterThan(0);
    // P1 (priority 1) must sort ahead of P3 (priority 3).
    const posA = (dev as FeedbackRecord[]).findIndex((r) => r.id === a.id);
    const posB = (dev as FeedbackRecord[]).findIndex((r) => r.id === b.id);
    expect(posA).toBeGreaterThanOrEqual(0);
    expect(posB).toBeGreaterThanOrEqual(0);
    expect(posA).toBeLessThan(posB);
  });

  it("updates status and stamps responded_at", async () => {
    const rec = await createFeedback(env, { type: "question", message: "Where is my key?" });
    await setFeedbackStatus(env, rec.id, "responded");
    const updated = await getFeedback(env, rec.id);
    expect(updated?.status).toBe("responded");
    expect(updated?.responded_at).toBeTruthy();
  });

  it("ingests via POST /api/v1/feedback (anonymous webhook)", async () => {
    const req = new Request("https://example.com/api/v1/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "question", severity: "P2", message: "Hello support" }),
    });
    const res = await handleApi(req, apiEnv(), fakeCtx());
    expect(res.status).toBe(201);
    const body = (await res.json()) as { success: boolean; feedback: FeedbackRecord; escalated: boolean };
    expect(body.success).toBe(true);
    expect(body.feedback.message).toBe("Hello support");
    expect(body.escalated).toBe(false);
  });

  it("rejects an empty message with 400", async () => {
    const req = new Request("https://example.com/api/v1/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "question", message: "   " }),
    });
    const res = await handleApi(req, apiEnv(), fakeCtx());
    expect(res.status).toBe(400);
  });

  it("marks a P0 ingest as escalated", async () => {
    const req = new Request("https://example.com/api/v1/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "billing", severity: "P0", message: "Cannot pay" }),
    });
    const res = await handleApi(req, apiEnv(), fakeCtx());
    expect(res.status).toBe(201);
    const body = (await res.json()) as { escalated: boolean; feedback: FeedbackRecord };
    expect(body.escalated).toBe(true);
    expect(body.feedback.owner).toBe("security+dev");
  });
});
