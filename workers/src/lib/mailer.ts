import type { Env } from "./db";

export interface MailerEnv extends Env {
  MAILER?: string;
  MAILER_FROM?: string;
  RESEND_API_KEY?: string;
}

export interface SendMailOptions {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface SendMailResult {
  sent: boolean;
  provider: string;
}

const DEFAULT_FROM = "StackRadar <no-reply@stackradar.io>";
const RESEND_URL = "https://api.resend.com/emails";

async function sendResend(env: MailerEnv, opts: SendMailOptions): Promise<SendMailResult> {
  const key = env.RESEND_API_KEY;
  if (!key) {
    return { sent: false, provider: "unconfigured" };
  }
  const from = env.MAILER_FROM || DEFAULT_FROM;
  try {
    const res = await fetch(RESEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: opts.to,
        subject: opts.subject,
        text: opts.text,
        ...(opts.html ? { html: opts.html } : {}),
      }),
    });
    return { sent: res.ok, provider: "resend" };
  } catch {
    return { sent: false, provider: "resend" };
  }
}

/**
 * Pluggable mailer. `MAILER=console` (default) logs the message to stdout and
 * reports success without ever touching the network — safe for dev/tests.
 * `MAILER=resend` posts to the Resend API when `RESEND_API_KEY` is set, and
 * returns `{ sent: false, provider: "unconfigured" }` when the key is missing.
 * Never throws and never logs the message body or secrets on failure.
 */
export async function sendMail(env: MailerEnv, opts: SendMailOptions): Promise<SendMailResult> {
  const provider = (env.MAILER || "console").toLowerCase();
  if (provider === "resend") {
    return sendResend(env, opts);
  }
  if (provider === "smtp") {
    return { sent: false, provider: "unconfigured" };
  }
  const from = env.MAILER_FROM || DEFAULT_FROM;
  console.log(`[mailer:console] From: ${from}\nTo: ${opts.to}\nSubject: ${opts.subject}\n\n${opts.text}`);
  return { sent: true, provider: "console" };
}

export function sendVerificationEmail(
  cfg: MailerEnv,
  { to, token, origin }: { to: string; token: string; origin: string },
): Promise<SendMailResult> {
  const link = `${origin}/verify?token=${encodeURIComponent(token)}`;
  return sendMail(cfg, {
    to,
    subject: "Verify your email",
    text: `Confirm this address to finish setting up your StackRadar account.\n\nVerify your email: ${link}\n\nIf you did not request this, you can safely ignore this message.`,
    html: `<p>Confirm this address to finish setting up your StackRadar account.</p><p><a href="${link}">Verify your email</a></p><p>If you did not request this, you can safely ignore this message.</p>`,
  });
}

export function sendPasswordResetEmail(
  cfg: MailerEnv,
  { to, token, origin }: { to: string; token: string; origin: string },
): Promise<SendMailResult> {
  const link = `${origin}/reset?token=${encodeURIComponent(token)}`;
  return sendMail(cfg, {
    to,
    subject: "Reset your password",
    text: `We received a request to reset your StackRadar password.\n\nReset your password: ${link}\n\nIf you did not request this, you can safely ignore this message.`,
    html: `<p>We received a request to reset your StackRadar password.</p><p><a href="${link}">Reset your password</a></p><p>If you did not request this, you can safely ignore this message.</p>`,
  });
}
