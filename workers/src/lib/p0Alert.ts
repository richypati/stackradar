import { listPendingP0Feedback, markFeedbackNotified, type Env } from "./db";
import { publishChannelMessage, type PublishCtx } from "./nostr";

// CS P0 polling contract (PLANS/SPEC_P0_IN_CHANNEL_ALERT.md). Surface a
// severity=P0 feedback row in #stack-radar-app automatically, exactly once.
// The `notified_at IS NULL` guard is the dedupe key; we mark a row ONLY after a
// confirmed send, so a failed post is re-picked on the next tick (at-least-once,
// never mark-before-send — that can drop a real P0).

export const P0_ALERT_MENTIONS = [
  "f0c060ae7fe782dac1eab10e1de85c41a2821f424ccfad767ae50f2f91fc3ca5", // Security
  "f5eef954d037eac540df13608524b4b6ae523537ad15bc55b71ee80828f94ba6", // Dev
  "cd57178ae1a466d6ce1702d63d8fbbc840bc55e9b45ba128ea2ebd771db268e0", // Fizz
];

export const P0_ALERT_CHANNEL = "62468943-c04e-40d2-b19b-63adc8fd1e86";

export const P0_ALERT_BODY_NAMES: Record<string, string> = {
  "f0c060ae7fe782dac1eab10e1de85c41a2821f424ccfad767ae50f2f91fc3ca5": "Security",
  "f5eef954d037eac540df13608524b4b6ae523537ad15bc55b71ee80828f94ba6": "Dev",
  "cd57178ae1a466d6ce1702d63d8fbbc840bc55e9b45ba128ea2ebd771db268e0": "Fizz",
};

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max) + "…";
}

export function buildP0AlertBody(row: {
  id: number;
  type?: string | null;
  org_id?: number | null;
  user_email?: string | null;
  source?: string | null;
  message: string;
}): string {
  const org = row.org_id != null ? String(row.org_id) : "anonymous";
  const from = row.user_email ?? "anonymous";
  const source = row.source ?? "webhook";
  return [
    `[P0] CRITICAL feedback — ${row.id}`,
    `- type: ${row.type ?? "unknown"}`,
    `- org: ${org}`,
    `- from: ${from}`,
    `- source: ${source}`,
    `- message: ${truncate(row.message, 280)}`,
    "",
    "Triage → owner security+dev, priority 0. Acknowledge in-thread.",
  ].join("\n");
}

/**
 * One poll of the P0 alert queue. For each pending P0 row, post the alert then
 * mark it notified — but only on a confirmed send. Rows whose post fails (any
 * reason) are left unmarked so the next tick retries. Returns a summary.
 */
export async function runP0AlertPoll(
  env: Env,
  ctx?: Partial<PublishCtx>,
): Promise<{ checked: number; posted: number; failed: number }> {
  const channel = ctx?.channelId ?? P0_ALERT_CHANNEL;
  const relayUrl = ctx?.relayUrl ?? env.BUZZ_RELAY_URL ?? "";
  const privateKey = ctx?.privateKey ?? env.BUZZ_PRIVATE_KEY ?? "";
  const authTag = ctx?.authTag ? (ctx.authTag as string[]) : (env.BUZZ_AUTH_TAG ? JSON.parse(env.BUZZ_AUTH_TAG as string) : null);

  if (!relayUrl || !privateKey) {
    throw new Error("P0 alert poll not configured: BUZZ_RELAY_URL and BUZZ_PRIVATE_KEY are required");
  }

  const pending = await listPendingP0Feedback(env);
  let posted = 0;
  let failed = 0;

  for (const row of pending) {
    const content = buildP0AlertBody(row);
    const mentions = P0_ALERT_MENTIONS;
    try {
      const res = await publishChannelMessage(
        { relayUrl, privateKey, authTag, channelId: channel, connect: ctx?.connect },
        content,
        mentions,
      );
      if (res.ok) {
        await markFeedbackNotified(env, row.id);
        posted++;
      } else {
        failed++;
      }
    } catch {
      // Network/transport failure: leave the row unmarked so the next tick retries.
      failed++;
    }
  }

  return { checked: pending.length, posted, failed };
}
