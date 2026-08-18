import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createFeedback, getFeedback, listPendingP0Feedback } from "../src/lib/db";
import { buildP0AlertBody, runP0AlertPoll } from "../src/lib/p0Alert";
import { botPubkey } from "../src/lib/nostr";
import type { NostrSocket } from "../src/lib/nostr";

const RELAY = "wss://relay.example.test";
const KEY = "1111111111111111111111111111111111111111111111111111111111111111";

interface FakeSocketOpts {
  /** If true, the AUTH challenge → event re-send flow is honored. */
  needAuth: boolean;
  /** Whether the relay accepts the EVENT (OK true) or rejects it (OK false). */
  acceptEvent: boolean;
  /** Reject reason when not accepted. */
  rejectReason?: string;
  /** If set, messages are dropped entirely (simulates a relay outage). */
  dropAll?: boolean;
}

function makeFakeSocket(opts: FakeSocketOpts) {
  const sent: string[] = [];
  const handlers: Record<string, ((ev: unknown) => void)[]> = { open: [], message: [], error: [], close: [] };
  const socket: NostrSocket & { sent: string[]; emit: (e: string, d?: unknown) => void } = {
    sent,
    send: (data) => { sent.push(data); },
    close: () => { emit("close"); },
    addEventListener: (type, h) => handlers[type].push(h),
    emit: (e, d) => handlers[e].forEach((h) => h(d)),
  };
  const { emit } = socket;

  function dispatchFrame(frame: string) {
    let msg: unknown[];
    try { msg = JSON.parse(frame); } catch { return; }
    const [type, ...rest] = msg;
    if (type === "EVENT") {
      if (opts.dropAll) return;
      const [event] = rest;
      const id = (event as { id: string }).id;
      if (opts.acceptEvent) {
        emit("message", { data: JSON.stringify(["OK", id, true, ""]) });
      } else {
        emit("message", { data: JSON.stringify(["OK", id, false, opts.rejectReason ?? "rejected"]) });
      }
    } else if (type === "AUTH") {
      // AUTH response carries the owner auth tag; now accepted, no further frames.
    }
  }

  setImmediate(() => emit("open"));
  // Replay sent frames as messages after open, since the real relay answers async.
  socket.send = (data) => { sent.push(data); dispatchFrame(data); };

  // Trigger AUTH challenge on open when the relay requires auth.
  if (opts.needAuth) {
    setTimeout(() => emit("message", { data: JSON.stringify(["AUTH", "challenge-123"]) }), 0);
  }
  return socket;
}

describe("p0 alert buildP0AlertBody", () => {
  it("formats the [P0] message shape with all fields and truncates long messages", () => {
    const row = {
      id: 42,
      type: "bug",
      org_id: 7,
      user_email: "ops@stackradar.io",
      source: "webhook",
      message: "x".repeat(300),
    };
    const body = buildP0AlertBody(row);
    expect(body).toContain("[P0] CRITICAL feedback — 42");
    expect(body).toContain("- type: bug");
    expect(body).toContain("- org: 7");
    expect(body).toContain("- from: ops@stackradar.io");
    expect(body).toContain("- source: webhook");
    expect(body).toContain("Triage → owner security+dev, priority 0. Acknowledge in-thread.");
    const msgLine = body.split("\n").find((l) => l.startsWith("- message: "));
    expect(msgLine!.length).toBeLessThanOrEqual(280 + "- message: ".length + 1);
    expect(msgLine).toContain("…");
  });

  it("falls back to anonymous org/from when absent", () => {
    const body = buildP0AlertBody({ id: 1, type: "question", message: "hi" });
    expect(body).toContain("- org: anonymous");
    expect(body).toContain("- from: anonymous");
  });
});

describe("p0 alert botPubkey", () => {
  it("derives a 64-hex x-only pubkey (matches the bot identity used in-channel)", () => {
    const pub = botPubkey(KEY);
    expect(pub).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("p0 alert poll", () => {
  it("posts a P0 exactly once and marks it so a re-poll does not re-fire", async () => {
    const rec = await createFeedback(env, { type: "billing", severity: "P0", message: "checkout blocked" });
    const connect = () => makeFakeSocket({ needAuth: true, acceptEvent: true });

    const first = await runP0AlertPoll(env, { relayUrl: RELAY, privateKey: KEY, authTag: ["auth", "owner", "", "sig"], channelId: "ch", connect });
    expect(first).toEqual({ checked: 1, posted: 1, failed: 0 });

    // Row now marked notified + triaged; a re-poll finds nothing.
    const after = await getFeedback(env, rec.id);
    expect(after?.notified_at).not.toBeNull();
    expect(after?.status).toBe("triaged");
    const pending = await listPendingP0Feedback(env);
    expect(pending.find((r) => r.id === rec.id)).toBeUndefined();

    const second = await runP0AlertPoll(env, { relayUrl: RELAY, privateKey: KEY, authTag: ["auth", "owner", "", "sig"], channelId: "ch", connect });
    expect(second).toEqual({ checked: 0, posted: 0, failed: 0 });
  });

  it("never posts non-P0 feedback", async () => {
    await createFeedback(env, { type: "bug", severity: "P1", message: "p1 issue" });
    await createFeedback(env, { type: "question", severity: "P2", message: "p2 question" });
    await createFeedback(env, { type: "praise", severity: "P3", message: "p3 praise" });
    const connect = () => makeFakeSocket({ needAuth: false, acceptEvent: true });
    const res = await runP0AlertPoll(env, { relayUrl: RELAY, privateKey: KEY, authTag: ["auth", "owner", "", "sig"], channelId: "ch", connect });
    expect(res).toEqual({ checked: 0, posted: 0, failed: 0 });
  });

  it("leaves a P0 unmarked on relay failure so the next tick retries (not dropped)", async () => {
    const rec = await createFeedback(env, { type: "bug", severity: "P0", message: "data loss" });
    // First poll: relay rejects.
    const failConnect = () => makeFakeSocket({ needAuth: true, acceptEvent: false, rejectReason: "restricted: not a relay member" });
    const failed = await runP0AlertPoll(env, { relayUrl: RELAY, privateKey: KEY, authTag: ["auth", "owner", "", "sig"], channelId: "ch", connect: failConnect });
    expect(failed).toEqual({ checked: 1, posted: 0, failed: 1 });
    const afterFail = await getFeedback(env, rec.id);
    expect(afterFail?.notified_at).toBeNull();
    expect(afterFail?.status).toBe("new");

    // Second poll: relay healthy → posts and marks.
    const okConnect = () => makeFakeSocket({ needAuth: true, acceptEvent: true });
    const retried = await runP0AlertPoll(env, { relayUrl: RELAY, privateKey: KEY, authTag: ["auth", "owner", "", "sig"], channelId: "ch", connect: okConnect });
    expect(retried).toEqual({ checked: 1, posted: 1, failed: 0 });
    const afterOk = await getFeedback(env, rec.id);
    expect(afterOk?.notified_at).not.toBeNull();
  });

  it("throws when relay/key secrets are missing (config guard)", async () => {
    const rec = await createFeedback(env, { type: "bug", severity: "P0", message: "config" });
    await expect(
      runP0AlertPoll(env, { relayUrl: "", privateKey: "", authTag: null, channelId: "ch", connect: () => makeFakeSocket({ needAuth: false, acceptEvent: true }) })
    ).rejects.toThrow(/BUZZ_RELAY_URL and BUZZ_PRIVATE_KEY/);
    expect((await getFeedback(env, rec.id))?.notified_at).toBeNull();
  });
});
