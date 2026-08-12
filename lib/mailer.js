const DEFAULT_FROM = 'StackRadar <no-reply@stackradar.io>';
const RESEND_URL = 'https://api.resend.com/emails';

function resolveConfig(cfg) {
  // Express callers pass `process.env`; tests pass a plain object.
  const config = cfg || process.env;
  return {
    provider: (config.MAILER || 'console').toLowerCase(),
    from: config.MAILER_FROM || DEFAULT_FROM,
    resendKey: config.RESEND_API_KEY,
  };
}

async function sendResend(config, opts) {
  if (!config.resendKey) {
    return { sent: false, provider: 'unconfigured' };
  }
  try {
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: config.from,
        to: opts.to,
        subject: opts.subject,
        text: opts.text,
        ...(opts.html ? { html: opts.html } : {}),
      }),
    });
    return { sent: res.ok, provider: 'resend' };
  } catch (e) {
    return { sent: false, provider: 'resend' };
  }
}

/**
 * Pluggable mailer. `MAILER=console` (default) logs the message to stdout and
 * reports success without ever touching the network — safe for dev/tests.
 * `MAILER=resend` posts to the Resend API when `RESEND_API_KEY` is set, and
 * returns `{ sent: false, provider: "unconfigured" }` when the key is missing.
 * Never throws and never logs the message body or secrets on failure.
 */
async function sendMail(cfg, opts) {
  const config = resolveConfig(cfg);
  if (config.provider === 'resend') {
    return sendResend(config, opts);
  }
  if (config.provider === 'smtp') {
    return { sent: false, provider: 'unconfigured' };
  }
  console.log(`[mailer:console] From: ${config.from}\nTo: ${opts.to}\nSubject: ${opts.subject}\n\n${opts.text}`);
  return { sent: true, provider: 'console' };
}

function sendVerificationEmail(cfg, { to, token, origin }) {
  const link = `${origin}/verify?token=${encodeURIComponent(token)}`;
  return sendMail(cfg, {
    to,
    subject: 'Verify your email',
    text: `Confirm this address to finish setting up your StackRadar account.\n\nVerify your email: ${link}\n\nIf you did not request this, you can safely ignore this message.`,
    html: `<p>Confirm this address to finish setting up your StackRadar account.</p><p><a href="${link}">Verify your email</a></p><p>If you did not request this, you can safely ignore this message.</p>`,
  });
}

function sendPasswordResetEmail(cfg, { to, token, origin }) {
  const link = `${origin}/reset?token=${encodeURIComponent(token)}`;
  return sendMail(cfg, {
    to,
    subject: 'Reset your password',
    text: `We received a request to reset your StackRadar password.\n\nReset your password: ${link}\n\nIf you did not request this, you can safely ignore this message.`,
    html: `<p>We received a request to reset your StackRadar password.</p><p><a href="${link}">Reset your password</a></p><p>If you did not request this, you can safely ignore this message.</p>`,
  });
}

module.exports = {
  sendMail,
  sendVerificationEmail,
  sendPasswordResetEmail,
};
