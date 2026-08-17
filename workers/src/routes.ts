import {
  createApiKey,
  getApiKey,
  incrementKeyUsage,
  getOrCreateSandboxKey,
  logRequest,
  getSystemStats,
  logVisitor,
  getRecentVisitors,
  purgeOldVisitors,
  deleteVisitorRows,
  addTrackedDomain,
  getTrackedDomains,
  getStackChanges,
  getKeyUsage,
  getRecentRequests,
  getLatencyTrend,
  logWebhook,
  getWebhookLogs,
  checkRateLimit,
  getUserByEmail,
  createUser,
  upsertUserByEmail,
  createSession,
  deleteSession,
  getUserKeys,
  deleteApiKey,
  appendAuditLog,
  getAuditLogs,
  getCachedAnalyses,
  verifyEmailToken,
  setUserEmailVerified,
  createOrg,
  addMember,
  getOrgMembers,
  getUserOrgs,
  getOrgRole,
  getOrgKeys,
  setSessionOrg,
  ORG_ROLES,
  createFeedback,
  getFeedback,
  listFeedback,
  setFeedbackStatus,
  type FeedbackType,
  type FeedbackSeverity,
  type FeedbackStatus,
  type ApiKeyRecord,
} from "./lib/db";
import {
  hashPassword,
  verifyPassword,
  newSessionToken,
  constantTimeEqual,
  sha256Hex,
  setSessionCookie,
  clearSessionCookie,
  sessionExpiryDate,
  getSessionUser,
  createVerificationToken,
  createPasswordResetToken,
  resetPassword,
} from "./lib/auth";
import { analyzeDomain } from "./lib/prober";
import { checkTrackedDomainForChanges } from "./lib/alerts";
import { sendVerificationEmail, sendPasswordResetEmail } from "./lib/mailer";
import {
  generateReportHTML,
  generateSitemapXML,
  generateRobotsTXT,
  generateRSSXML,
  generateBadgeSVG,
  toCsv,
  type ExportAnalysisRow,
} from "./lib/seo";
import { createStripeCheckoutSession, verifyWebhookSignature, type PaymentEnv } from "./lib/payments";
import {
  mapAnalysisToCrmPayload,
  pushToCrm,
  credentialsError,
  type CrmProvider,
  type IntegrationsEnv,
} from "./lib/integrations";
import { enrichCompany, isPlausibleClientIp } from "./lib/enrichment";

type JsonObject = Record<string, unknown>;

const VISITOR_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

const HOUR_MS = 60 * 60 * 1000;
const KEY_GENERATION_RATE_MAX = 20;
const WEBHOOK_RATE_MAX = 50;
const LOGIN_RATE_MAX = 10;
// Password-reset email spam: 5 requests / min per IP. Throttles valid AND
// invalid requests alike so the endpoint's uniform 200 cannot be probed.
const FORGOT_RATE_MAX = 5;
// Verification-link resend spam: 5 requests / min per IP. Throttles valid AND
// invalid requests alike so the endpoint's uniform 200 cannot be probed.
const VERIFY_RESEND_RATE_MAX = 5;
// Unauthenticated visitor identify: 30 requests / min per IP. It crawls the
// submitted domain AND (when enrichment is enabled) performs an outbound
// PTR/provider lookup per request, so it must be throttled or an attacker can
// burn outbound calls and poison visitor_logs.company with a spoofed IP.
const VISITOR_IDENTIFY_RATE_MAX = 30;

// Passed to enrichCompany (and stored) when the client IP is spoofed or not a
// plausible IPv4/IPv6. It is rejected by enrichCompany before any network call,
// so enrichment degrades to { source: "none" } without an outbound lookup.
const SAFE_CLIENT_IP = "0.0.0.0";

// OIDC SSO state: a single in-flight authorization (per isolate). The state is
// minted by the login route and must be echoed back by the IdP on the callback.
// This is deliberately single-flight and NOT multi-region durable; operators
// that need horizontal durability should swap this for a KV-backed store.
let oidcPendingState: string | null = null;

function oidcConfigured(env: PaymentEnv): boolean {
  return Boolean(env.OIDC_ISSUER && env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET);
}

function oidcCallbackUrl(request: Request): string {
  return new URL("/api/v1/auth/oidc/callback", request.url).toString();
}

function oidcNotConfigured(): Response {
  return jsonResponse(501, { error: "Not Implemented", message: "OIDC SSO is not configured." });
}

function requestIp(request: Request): string {
  // Prefer CF-Connecting-IP: Cloudflare sets it and it cannot be client-spoofed.
  // x-forwarded-for is client-controlled (Cloudflare appends the real IP), so it
  // is only a fallback for local/non-Cloudflare runtimes.
  return request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "127.0.0.1";
}

function rateLimited(): Response {
  return jsonResponse(429, { error: "Too Many Requests" });
}

function visitorPreflight(): Response {
  return new Response(null, { status: 204, headers: VISITOR_CORS_HEADERS });
}

async function createUserSession(env: PaymentEnv, token: string, userId: number): Promise<void> {
  const tokenHash = await sha256Hex(token);
  await createSession(env, tokenHash, userId, sessionExpiryDate());
}

function jsonResponse(status: number, body: unknown, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...(headers || {}) },
  });
}

async function readJson(request: Request): Promise<JsonObject> {
  try {
    const body: unknown = await request.json();
    if (body && typeof body === "object" && !Array.isArray(body)) return body as JsonObject;
  } catch {
    // invalid JSON body -> empty object (Express would surface differently, but routes validate fields)
  }
  return {};
}

function getNested(obj: JsonObject, ...keys: string[]): unknown {
  let cur: unknown = obj;
  for (const k of keys) {
    if (cur && typeof cur === "object" && !Array.isArray(cur)) {
      cur = (cur as JsonObject)[k];
    } else {
      return undefined;
    }
  }
  return cur;
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function decodePathSegment(seg: string): string {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

type AuthResult =
  | { ok: true; record: ApiKeyRecord; headers: Record<string, string> }
  | { ok: false; response: Response };

async function authenticateApiKey(request: Request, env: PaymentEnv): Promise<AuthResult> {
  const url = new URL(request.url);
  let keyString = request.headers.get("x-api-key") || url.searchParams.get("key");

  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    keyString = authHeader.substring(7).trim();
  }

  // If no key provided, allow demo sandbox fallback for quick evaluation
  if (!keyString) {
    const sandboxKey = await getOrCreateSandboxKey(env);
    return { ok: true, record: sandboxKey, headers: {} };
  }

  const record = await getApiKey(env, keyString);
  if (!record) {
    return {
      ok: false,
      response: jsonResponse(401, {
        error: "Unauthorized",
        message: "Invalid or revoked API key provided. Get a key at /dashboard.html",
      }),
    };
  }

  if (record.current_usage >= record.monthly_quota) {
    return {
      ok: false,
      response: jsonResponse(429, {
        error: "Quota Exceeded",
        message: `Monthly limit of ${record.monthly_quota} requests reached for your ${record.tier} tier. Upgrade at /#pricing`,
        usage: record.current_usage,
        quota: record.monthly_quota,
        reset_at: record.reset_at,
      }),
    };
  }

  return {
    ok: true,
    record,
    headers: {
      "X-RateLimit-Limit": String(record.monthly_quota),
      "X-RateLimit-Remaining": String(Math.max(0, record.monthly_quota - (record.current_usage + 1))),
      "X-RateLimit-Reset": record.reset_at,
    },
  };
}

// CRM Integration Adapters: push an analysis into HubSpot / Salesforce.
// Errors are non-fatal JSON 502s carrying the provider message. Credentials are
// validated before any analysis/network work so misconfigured providers fail
// fast and deterministically. The routes are authenticated (sandbox fallback
// like the rest of the API), key-minting-rate-limited, and only accept the
// `contact` / `company` object types so callers cannot push junk into a
// customer's CRM or trigger unbounded analysis.
async function handleIntegrationPush(request: Request, env: PaymentEnv, provider: CrmProvider): Promise<Response> {
  if (!(await checkRateLimit(env, `keys:generate:${requestIp(request)}`, KEY_GENERATION_RATE_MAX, HOUR_MS))) {
    return rateLimited();
  }
  const auth = await authenticateApiKey(request, env);
  if (!auth.ok) return auth.response;

  const ienv = env as unknown as IntegrationsEnv;
  const body = await readJson(request);
  const objectType = body.objectType;
  const domain = body.domain;

  if (typeof objectType !== "string" || !objectType.trim() || typeof domain !== "string" || !domain.trim()) {
    return jsonResponse(400, { error: "Bad Request", message: 'Fields "objectType" and "domain" are required.' });
  }
  if (!["contact", "company"].includes(objectType.trim().toLowerCase())) {
    return jsonResponse(400, { error: "Bad Request", message: 'Field "objectType" must be "contact" or "company".' });
  }

  const credentials =
    provider === "hubspot"
      ? { token: ienv.HUBSPOT_API_KEY, instance: undefined }
      : { token: ienv.SALESFORCE_TOKEN, instance: ienv.SALESFORCE_INSTANCE };
  const credError = credentialsError(provider, credentials);
  if (credError) {
    return jsonResponse(502, { error: `${provider} Push Failed`, message: credError });
  }

  try {
    const analysis = await analyzeDomain(env, domain, false);
    const payload = mapAnalysisToCrmPayload(analysis as unknown as Record<string, unknown>);
    const config =
      provider === "hubspot"
        ? { objectType, token: ienv.HUBSPOT_API_KEY, baseUrl: ienv.HUBSPOT_API_URL }
        : { objectType, token: ienv.SALESFORCE_TOKEN, instance: ienv.SALESFORCE_INSTANCE };
    const result = await pushToCrm(provider, payload, config);
    await logWebhook(env, domain, `${provider}://${objectType}`, result.status, auth.record.user_email);
    return jsonResponse(200, { success: true, status: result.status });
  } catch (err) {
    await logWebhook(env, domain, `${provider}://${objectType}`, 502, auth.record.user_email);
    return jsonResponse(502, { error: `${provider} Push Failed`, message: errMessage(err) });
  }
}

export async function handleApi(request: Request, env: PaymentEnv, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  // ----- CORS preflight for the cross-origin visitor embed -----
  if (method === "OPTIONS") {
    if (pathname === "/api/v1/visitor/identify" || pathname === "/api/v1/visitor/feed") {
      return visitorPreflight();
    }
  }

  // ----- Static SEO / SSR routes -----
  if (pathname === "/sitemap.xml") {
    if (method !== "GET") return notFound(request);
    return new Response(generateSitemapXML(url.origin), {
      headers: { "Content-Type": "text/xml" },
    });
  }

  if (pathname === "/robots.txt") {
    if (method !== "GET") return notFound(request);
    return new Response(generateRobotsTXT(url.origin), {
      headers: { "Content-Type": "text/plain" },
    });
  }

  if (pathname === "/feed.xml") {
    if (method !== "GET") return notFound(request);
    return new Response(generateRSSXML(url.origin), {
      headers: { "Content-Type": "application/xml" },
    });
  }

  if (pathname === "/favicon.ico") {
    if (method !== "GET") return notFound(request);
    return Response.redirect(new URL("/favicon.svg", request.url).toString(), 302);
  }

  const reportMatch = pathname.match(/^\/report\/(.+)$/);
  if (reportMatch) {
    if (method !== "GET") return notFound(request);
    const domain = decodePathSegment(reportMatch[1]);
    try {
      const analysis = await analyzeDomain(env, domain);
      const html = generateReportHTML(analysis, url.origin);
      return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    } catch (err) {
      return new Response(`<h1>Report Generation Error</h1><p>${errMessage(err)}</p>`, {
        status: 500,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }
  }

  // ----- API routes -----
  // ----- Accounts: signup / login / logout / me -----
  if (pathname === "/api/v1/auth/signup") {
    if (method !== "POST") return notFound(request);
    const body = await readJson(request);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const name = typeof body.name === "string" && body.name.trim().length > 0 ? body.name.trim() : null;

    if (!email || !email.includes("@") || password.length < 8) {
      return jsonResponse(400, {
        error: "Bad Request",
        message: "A valid email address and a password of at least 8 characters are required.",
      });
    }

    if (await getUserByEmail(env, email)) {
      return jsonResponse(409, { error: "Conflict", message: "An account with this email already exists." });
    }

    try {
      const passwordHash = await hashPassword(password);
      const user = await createUser(env, email, passwordHash, name ?? undefined);
      // Email verification: mint a token, persist only its SHA-256 hash, and
      // deliver the raw token to the inbox. The account starts unverified.
      const { token } = await createVerificationToken(env, user.id);
      await sendVerificationEmail(env, { to: user.email, token, origin: url.origin });
      const sessionToken = newSessionToken();
      await createUserSession(env, sessionToken, user.id);
      await appendAuditLog(env, { userId: user.id, email: user.email, action: "auth.signup" });
      const res = jsonResponse(201, {
        success: true,
        user: { id: user.id, email: user.email, name: user.name },
      });
      setSessionCookie(res, sessionToken, url.protocol === "https:");
      return res;
    } catch (err) {
      if (String(errMessage(err)).toLowerCase().includes("unique")) {
        return jsonResponse(409, { error: "Conflict", message: "An account with this email already exists." });
      }
      return jsonResponse(500, { error: "Signup Failed", message: errMessage(err) });
    }
  }

  if (pathname === "/api/v1/auth/login") {
    if (method !== "POST") return notFound(request);
    // Throttle password guessing: 10 attempts / min per IP.
    if (!(await checkRateLimit(env, `auth:login:${requestIp(request)}`, LOGIN_RATE_MAX, 60_000))) {
      return rateLimited();
    }
    const body = await readJson(request);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";

    const user = await getUserByEmail(env, email);
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return jsonResponse(401, { error: "Unauthorized", message: "Invalid email or password." });
    }
    if (user.email_verified !== 1) {
      return jsonResponse(401, {
        error: "EMAIL_NOT_VERIFIED",
        message: "Please verify your email address before logging in.",
      });
    }

    const token = newSessionToken();
    await createUserSession(env, token, user.id);
    await appendAuditLog(env, { userId: user.id, email: user.email, action: "auth.login" });
    const res = jsonResponse(200, {
      success: true,
      user: { id: user.id, email: user.email, name: user.name },
    });
    setSessionCookie(res, token, url.protocol === "https:");
    return res;
  }

  // GET /api/v1/auth/verify?token=... — consume a verification token. The raw
  // token is never echoed back; success just flips email_verified on.
  if (pathname === "/api/v1/auth/verify") {
    if (method !== "GET") return notFound(request);
    const token = url.searchParams.get("token");
    if (!token) {
      return jsonResponse(400, { error: "Bad Request", message: "A verification token is required." });
    }
    const result = await verifyEmailToken(env, token);
    if (result === "ok") {
      return jsonResponse(200, { success: true });
    }
    if (result === "expired") {
      return jsonResponse(400, {
        error: "Expired Token",
        message: "Your verification link has expired. Request a new one below.",
      });
    }
    return jsonResponse(400, {
      error: "Invalid Token",
      message: "The verification link is invalid or has already been used.",
    });
  }

  // POST /api/v1/auth/verify/resend — request a fresh verification link. Always
  // returns 200 (even for unknown emails / verified accounts / mailer failures)
  // so the endpoint cannot be used to enumerate accounts. A fresh 24h token is
  // only minted for existing + unverified users and delivered via email; the raw
  // token is never exposed in the body. The route is rate limited per IP (5/min)
  // so it cannot be farmed to spam a known inbox or probe for accounts.
  if (pathname === "/api/v1/auth/verify/resend") {
    if (method !== "POST") return notFound(request);
    if (!(await checkRateLimit(env, `auth:resend:${requestIp(request)}`, VERIFY_RESEND_RATE_MAX, 60_000))) {
      return rateLimited();
    }
    const body = await readJson(request);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (email && email.includes("@")) {
      try {
        const user = await getUserByEmail(env, email);
        if (user && user.email_verified !== 1) {
          const { token } = await createVerificationToken(env, user.id);
          // Fire-and-forget to match the Express build (parity): a slow mail
          // provider must never delay this response. waitUntil keeps the
          // delivery alive in the background after the 200 is returned.
          const delivery = sendVerificationEmail(env, { to: user.email, token, origin: url.origin }).catch((err) => {
            // A delivery failure must never diverge the response for a valid
            // user from the unknown/verified paths: the endpoint answers 200.
            console.error("[verify/resend] verification email delivery failed:", errMessage(err));
          });
          ctx.waitUntil(delivery);
        }
      } catch (err) {
        // A delivery failure must never diverge the response for a valid user
        // from the unknown/verified paths (mirrors the Express fire-and-forget
        // behavior): the endpoint always answers 200.
        console.error("[verify/resend] verification email delivery failed:", errMessage(err));
      }
    }
    return jsonResponse(200, { success: true });
  }

  // POST /api/v1/auth/forgot — request a password reset. Always returns 200
  // (even for unknown emails / unverified accounts / mailer failures) so the
  // endpoint cannot be used to enumerate accounts. A token is only minted for
  // existing + verified users and delivered via email; the raw token is never
  // exposed in the body. The route is rate limited per IP (5/min) so it cannot
  // be farmed to spam a known inbox or probe for accounts.
  if (pathname === "/api/v1/auth/forgot") {
    if (method !== "POST") return notFound(request);
    if (!(await checkRateLimit(env, `auth:forgot:${requestIp(request)}`, FORGOT_RATE_MAX, 60_000))) {
      return rateLimited();
    }
    const body = await readJson(request);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (email && email.includes("@")) {
      try {
        const user = await getUserByEmail(env, email);
        if (user && user.email_verified === 1) {
          const { token } = await createPasswordResetToken(env, user.id);
          await sendPasswordResetEmail(env, { to: user.email, token, origin: url.origin });
        }
      } catch (err) {
        // A delivery failure must never diverge the response for a valid user
        // from the unknown/unverified paths (mirrors the Express fire-and-forget
        // behavior): the endpoint always answers 200.
        console.error("[forgot] password reset delivery failed:", errMessage(err));
      }
    }
    return jsonResponse(200, { success: true });
  }

  // POST /api/v1/auth/reset — consume a password-reset token and set a new
  // password. Success revokes every session and deletes the token row.
  if (pathname === "/api/v1/auth/reset") {
    if (method !== "POST") return notFound(request);
    const body = await readJson(request);
    const token = typeof body.token === "string" ? body.token : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!token || password.length < 8) {
      return jsonResponse(400, {
        error: "Bad Request",
        message: "A reset token and a password of at least 8 characters are required.",
      });
    }
    const result = await resetPassword(env, token, password);
    if (result === "ok") {
      return jsonResponse(200, { success: true });
    }
    if (result === "expired") {
      return jsonResponse(400, {
        error: "Expired Token",
        message: "The password reset link has expired. Please request a new one.",
      });
    }
    return jsonResponse(400, {
      error: "Invalid Token",
      message: "The password reset link is invalid or has already been used.",
    });
  }

  if (pathname === "/api/v1/auth/logout") {
    if (method !== "POST") return notFound(request);
    const sessionUser = await getSessionUser(request, env);
    if (sessionUser) {
      await appendAuditLog(env, { userId: sessionUser.id, email: sessionUser.email, action: "auth.logout" });
      await deleteSession(env, sessionUser.tokenHash);
    }
    const res = jsonResponse(200, { success: true });
    clearSessionCookie(res, url.protocol === "https:");
    return res;
  }

  if (pathname === "/api/v1/auth/me") {
    if (method !== "GET") return notFound(request);
    const sessionUser = await getSessionUser(request, env);
    if (!sessionUser) {
      return jsonResponse(401, { error: "Unauthorized", message: "Not logged in." });
    }
    const keys = await getUserKeys(env, sessionUser.id);
    return jsonResponse(200, { id: sessionUser.id, email: sessionUser.email, name: sessionUser.name, org_id: sessionUser.orgId, keys });
  }

  if (pathname === "/api/v1/auth/audit") {
    if (method !== "GET") return notFound(request);
    const sessionUser = await getSessionUser(request, env);
    if (!sessionUser) {
      return jsonResponse(401, { error: "Unauthorized", message: "Not logged in." });
    }
    const rows = await getAuditLogs(env, sessionUser.id);
    return jsonResponse(200, { success: true, count: rows.length, data: rows });
  }

  // ----- Organizations & teams (Task C2) -----
  // POST /api/v1/orgs creates an org owned by the session user; GET lists the
  // user's orgs with their membership role. Both are session-gated.
  if (pathname === "/api/v1/orgs") {
    const sessionUser = await getSessionUser(request, env);
    if (!sessionUser) {
      return jsonResponse(401, { error: "Unauthorized", message: "Not logged in." });
    }
    if (method === "POST") {
      const body = await readJson(request);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) {
        return jsonResponse(400, { error: "Bad Request", message: "A non-empty org name is required." });
      }
      const org = await createOrg(env, sessionUser.id, name);
      await appendAuditLog(env, {
        userId: sessionUser.id,
        email: sessionUser.email,
        action: "orgs.create",
        detail: `org_id=${org.id}`,
      });
      return jsonResponse(201, { id: org.id, name: org.name, role: "owner" });
    }
    if (method === "GET") {
      const orgs = await getUserOrgs(env, sessionUser.id);
      return jsonResponse(200, orgs);
    }
    return notFound(request);
  }

  // POST /api/v1/orgs/:id/activate sets the session's active org (members only).
  const orgActivateMatch = pathname.match(/^\/api\/v1\/orgs\/(\d+)\/activate$/);
  if (orgActivateMatch) {
    if (method !== "POST") return notFound(request);
    const sessionUser = await getSessionUser(request, env);
    if (!sessionUser) {
      return jsonResponse(401, { error: "Unauthorized", message: "Not logged in." });
    }
    const orgId = Number(orgActivateMatch[1]);
    if (!(await getOrgRole(env, orgId, sessionUser.id))) {
      return jsonResponse(403, { error: "Forbidden", message: "You are not a member of this org." });
    }
    await setSessionOrg(env, sessionUser.tokenHash, orgId);
    return jsonResponse(200, { org_id: orgId });
  }

  // GET /api/v1/orgs/:id/members (any member) / POST (owner/admin invite only).
  const orgMembersMatch = pathname.match(/^\/api\/v1\/orgs\/(\d+)\/members$/);
  if (orgMembersMatch) {
    const sessionUser = await getSessionUser(request, env);
    if (!sessionUser) {
      return jsonResponse(401, { error: "Unauthorized", message: "Not logged in." });
    }
    const orgId = Number(orgMembersMatch[1]);
    const role = await getOrgRole(env, orgId, sessionUser.id);
    if (!role) {
      return jsonResponse(403, { error: "Forbidden", message: "You are not a member of this org." });
    }
    if (method === "GET") {
      const members = await getOrgMembers(env, orgId);
      return jsonResponse(200, members);
    }
    if (method === "POST") {
      if (role !== "owner" && role !== "admin") {
        return jsonResponse(403, { error: "Forbidden", message: "Only owners and admins can add members." });
      }
      const body = await readJson(request);
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const inviteRole = typeof body.role === "string" ? body.role : "";
      if (!email || !email.includes("@")) {
        return jsonResponse(400, { error: "Bad Request", message: "A valid email address is required." });
      }
      if (!(ORG_ROLES as readonly string[]).includes(inviteRole)) {
        return jsonResponse(400, {
          error: "Bad Request",
          message: `Invalid role: must be one of ${ORG_ROLES.join(", ")}.`,
        });
      }
      const target = await getUserByEmail(env, email);
      if (!target) {
        return jsonResponse(404, { error: "Not Found", message: "No account exists for that email." });
      }
      try {
        await addMember(env, orgId, target.id, inviteRole);
      } catch (err) {
        if (String(errMessage(err)).toLowerCase().includes("unique")) {
          return jsonResponse(409, { error: "Conflict", message: "User is already a member." });
        }
        return jsonResponse(500, { error: "Invite Failed", message: errMessage(err) });
      }
      await appendAuditLog(env, {
        userId: sessionUser.id,
        email: sessionUser.email,
        action: "orgs.member_add",
        detail: `org_id=${orgId}, user_id=${target.id}, role=${inviteRole}`,
      });
      return jsonResponse(201, { user_id: target.id, email: target.email, name: target.name, role: inviteRole });
    }
    return notFound(request);
  }

  // GET /api/v1/orgs/:id/keys — the org's masked API keys (any member).
  const orgKeysMatch = pathname.match(/^\/api\/v1\/orgs\/(\d+)\/keys$/);
  if (orgKeysMatch) {
    if (method !== "GET") return notFound(request);
    const sessionUser = await getSessionUser(request, env);
    if (!sessionUser) {
      return jsonResponse(401, { error: "Unauthorized", message: "Not logged in." });
    }
    const orgId = Number(orgKeysMatch[1]);
    if (!(await getOrgRole(env, orgId, sessionUser.id))) {
      return jsonResponse(403, { error: "Forbidden", message: "You are not a member of this org." });
    }
    const keys = await getOrgKeys(env, orgId);
    return jsonResponse(200, keys);
  }

  // ----- Accounts: OIDC SSO (config-driven, see oidcConfigured) -----
  // GET /api/v1/auth/oidc/login mints the state and sends the browser to the
  // IdP's authorize endpoint. GET /api/v1/auth/oidc/callback exchanges the
  // authorization code, maps the IdP claims, links-or-creates a user by email,
  // issues a session, and redirects to /dashboard.html.
  if (pathname === "/api/v1/auth/oidc/login") {
    if (method !== "GET") return notFound(request);
    if (!oidcConfigured(env)) return oidcNotConfigured();
    const state = newSessionToken();
    oidcPendingState = state;
    const authorize = new URL(`${env.OIDC_ISSUER}/authorize`);
    authorize.searchParams.set("client_id", env.OIDC_CLIENT_ID as string);
    authorize.searchParams.set("redirect_uri", oidcCallbackUrl(request));
    authorize.searchParams.set("response_type", "code");
    authorize.searchParams.set("scope", "openid profile email");
    authorize.searchParams.set("state", state);
    return Response.redirect(authorize.toString(), 302);
  }

  if (pathname === "/api/v1/auth/oidc/callback") {
    if (method !== "GET") return notFound(request);
    if (!oidcConfigured(env)) return oidcNotConfigured();
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (!code || !state || !oidcPendingState || !constantTimeEqual(state, oidcPendingState)) {
      oidcPendingState = null;
      return jsonResponse(400, { error: "Bad Request", message: "Missing or invalid OIDC state." });
    }
    oidcPendingState = null;

    try {
      const tokenRes = await fetch(`${env.OIDC_ISSUER}/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: oidcCallbackUrl(request),
          client_id: env.OIDC_CLIENT_ID as string,
          client_secret: env.OIDC_CLIENT_SECRET as string,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!tokenRes.ok) {
        return jsonResponse(502, { error: "OIDC Token Exchange Failed", message: `IdP returned ${tokenRes.status}` });
      }
      const tokenJson = (await tokenRes.json()) as { access_token?: string };
      const accessToken = tokenJson.access_token;
      if (!accessToken) {
        return jsonResponse(502, { error: "OIDC Token Exchange Failed", message: "IdP returned no access_token." });
      }

      const userRes = await fetch(`${env.OIDC_ISSUER}/userinfo`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!userRes.ok) {
        return jsonResponse(502, { error: "OIDC Userinfo Failed", message: `IdP returned ${userRes.status}` });
      }
      const claims = (await userRes.json()) as { email?: unknown; name?: unknown; sub?: unknown };
      const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
      if (!email || !email.includes("@")) {
        return jsonResponse(502, { error: "OIDC Userinfo Failed", message: "IdP returned no valid email claim." });
      }
      const name = typeof claims.name === "string" && claims.name.trim().length > 0 ? claims.name.trim() : null;

      const user = await upsertUserByEmail(env, email, name ?? undefined);
      // The IdP vouches for the email, so SSO logins auto-verify the account.
      await setUserEmailVerified(env, user.id);
      const token = newSessionToken();
      await createUserSession(env, token, user.id);
      await appendAuditLog(env, { userId: user.id, email: user.email, action: "auth.oidc" });
      // Build the 302 manually: Response.redirect() returns immutable headers
      // and setSessionCookie needs to set Set-Cookie.
      const res = new Response(null, {
        status: 302,
        headers: { Location: new URL("/dashboard.html", request.url).toString() },
      });
      setSessionCookie(res, token, url.protocol === "https:");
      return res;
    } catch (err) {
      return jsonResponse(500, { error: "OIDC Callback Failed", message: errMessage(err) });
    }
  }

  if (pathname === "/api/v1/analyze") {
    if (method !== "POST") return notFound(request);
    const auth = await authenticateApiKey(request, env);
    if (!auth.ok) return auth.response;

    const body = await readJson(request);
    const domain = body.domain;
    if (!domain || typeof domain !== "string") {
      return jsonResponse(400, { error: "Bad Request", message: 'Field "domain" is required.' });
    }

    const startTime = Date.now();
    try {
      const analysis = await analyzeDomain(env, domain, !!body.force);
      const duration = Date.now() - startTime;
      await incrementKeyUsage(env, auth.record.key);
      await logRequest(env, analysis.domain, auth.record.key, duration, 200);
      return jsonResponse(
        200,
        {
          success: true,
          meta: {
            api_version: "v1",
            key_tier: auth.record.tier,
            remaining_quota: auth.record.monthly_quota - (auth.record.current_usage + 1),
          },
          data: analysis,
        },
        auth.headers,
      );
    } catch (err) {
      await logRequest(env, domain || "unknown", auth.record.key, Date.now() - startTime, 500);
      return jsonResponse(500, { error: "Internal Error", message: errMessage(err) }, auth.headers);
    }
  }

  if (pathname === "/api/v1/batch/analyze") {
    if (method !== "POST") return notFound(request);
    const auth = await authenticateApiKey(request, env);
    if (!auth.ok) return auth.response;

    const body = await readJson(request);
    const domains = body.domains;
    if (!Array.isArray(domains) || domains.length === 0) {
      return jsonResponse(400, {
        error: "Bad Request",
        message: 'Field "domains" must be a non-empty array of domain strings.',
      });
    }

    const list = (domains as unknown[]).slice(0, 50);
    const startTime = Date.now();
    const results: unknown[] = [];

    for (const d of list) {
      try {
        const result = await analyzeDomain(env, d as string, !!body.force);
        results.push(result);
      } catch (e) {
        results.push({ domain: d, status: "error", message: errMessage(e) });
      }
    }

    const duration = Date.now() - startTime;
    await incrementKeyUsage(env, auth.record.key);
    await logRequest(env, `batch-${list.length}`, auth.record.key, duration, 200);

    return jsonResponse(200, { success: true, count: results.length, data: results }, auth.headers);
  }

  if (pathname === "/api/v1/keys/generate") {
    if (method !== "POST") return notFound(request);
    if (!(await checkRateLimit(env, `keys:generate:${requestIp(request)}`, KEY_GENERATION_RATE_MAX, HOUR_MS))) {
      return rateLimited();
    }
    const body = await readJson(request);
    const sessionUser = await getSessionUser(request, env);
    const email = sessionUser ? sessionUser.email : (body.email as string | undefined);
    const tier = (body.tier as string) ?? "free";

    if (!email || !email.includes("@")) {
      return jsonResponse(400, { error: "Bad Request", message: "Valid email address is required." });
    }

    // Session-gated key minting requires a verified email: a signup session for
    // an address the caller does not own must not yield working API keys. The
    // legacy no-session path (body email) is unchanged.
    if (sessionUser && !sessionUser.emailVerified) {
      return jsonResponse(403, {
        error: "EMAIL_NOT_VERIFIED",
        message: "Verify your email before generating API keys.",
      });
    }

    try {
      const newKey = await createApiKey(env, email, tier, sessionUser?.id ?? null, sessionUser?.orgId ?? null);
      if (sessionUser) {
        await appendAuditLog(env, {
          userId: sessionUser.id,
          email: sessionUser.email,
          action: "keys.generate",
          detail: `tier=${tier}`,
        });
      }
      return jsonResponse(200, { success: true, message: "API Key provisioned successfully", data: newKey });
    } catch (err) {
      return jsonResponse(500, { error: "Key Generation Failed", message: errMessage(err) });
    }
  }

  const keyDeleteMatch = pathname.match(/^\/api\/v1\/keys\/(\d+)$/);
  if (keyDeleteMatch) {
    if (method !== "DELETE") return notFound(request);
    const sessionUser = await getSessionUser(request, env);
    if (!sessionUser) {
      return jsonResponse(401, { error: "Unauthorized", message: "Not logged in." });
    }
    const id = Number(keyDeleteMatch[1]);
    const result = await deleteApiKey(env, id, sessionUser.id);
    if (result === "not_found") {
      return jsonResponse(404, { error: "Not Found", message: "API key not found." });
    }
    if (result === "forbidden") {
      return jsonResponse(403, { error: "Forbidden", message: "This API key does not belong to you." });
    }
    await appendAuditLog(env, {
      userId: sessionUser.id,
      email: sessionUser.email,
      action: "keys.revoke",
      detail: `key_id=${id}`,
    });
    return jsonResponse(200, { success: true, message: "API key revoked." });
  }

  if (pathname === "/api/v1/keys/verify") {
    if (method !== "GET") return notFound(request);
    const keyString = url.searchParams.get("key") || request.headers.get("x-api-key");
    if (!keyString) {
      return jsonResponse(400, { error: "Missing Key parameter" });
    }
    const record = await getApiKey(env, keyString);
    if (!record) {
      return jsonResponse(404, { error: "Key not found" });
    }
    // Never echo the stored key (a SHA-256 hash); expose only the display prefix.
    return jsonResponse(200, {
      success: true,
      data: { ...record, key: record.key_prefix ?? `${record.key.slice(0, 8)}…` },
    });
  }

  const badgeMatch = pathname.match(/^\/api\/v1\/badge\/(.+)$/);
  if (badgeMatch) {
    if (method !== "GET") return notFound(request);
    const domain = decodePathSegment(badgeMatch[1]).replace(/\.svg$/, "");
    try {
      const analysis = await analyzeDomain(env, domain, false);
      const svg = generateBadgeSVG(
        analysis.domain,
        analysis.security_audit ? analysis.security_audit.grade : "A+",
        analysis.security_audit ? analysis.security_audit.score : 100,
        analysis.response_time_ms || 50,
      );
      return new Response(svg, {
        headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=3600" },
      });
    } catch (e) {
      const svg = generateBadgeSVG(domain, "A+", 100, 50);
      return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
    }
  }

  if (pathname === "/api/v1/visitor/identify") {
    if (method !== "POST") return notFound(request);
    // Throttle the unauthenticated crawl + enrichment: 30 requests / min per IP
    // (scoped on the trusted CF-Connecting-IP when available).
    if (!(await checkRateLimit(env, `visitor:identify:${requestIp(request)}`, VISITOR_IDENTIFY_RATE_MAX, 60_000))) {
      return rateLimited();
    }
    // Never trust the client-supplied x-forwarded-for blindly: a spoofed value
    // must not be enriched (an attacker could poison visitor_logs.company) nor
    // stored raw. Fall back to the 0.0.0.0 sentinel, which enrichCompany
    // rejects before any outbound call, returning { source: "none" }.
    const rawIp = requestIp(request);
    const ip = isPlausibleClientIp(rawIp) ? rawIp : SAFE_CLIENT_IP;
    const body = await readJson(request);
    const domain = (body.domain as string) ?? "anonymous-visitor.com";
    const path = (body.path as string) ?? "/";

    // Best-effort, never fabricated: on any failure enrichCompany degrades to
    // { source: "none" } and identify still succeeds with no company.
    const enrichment = await enrichCompany(env, ip);

    try {
      const analysis = await analyzeDomain(env, domain, false);
      const spend = analysis.estimated_monthly_spend || "$0 / mo";
      await logVisitor(env, ip, domain, path, spend, undefined, enrichment.company, enrichment.source);
      return jsonResponse(
        200,
        { success: true, identified_domain: domain, estimated_spend: spend, company: enrichment.company ?? null, company_source: enrichment.source },
        VISITOR_CORS_HEADERS,
      );
    } catch (e) {
      await logVisitor(env, ip, domain, path, "$0 / mo", undefined, enrichment.company, enrichment.source);
      return jsonResponse(
        200,
        { success: true, identified_domain: domain, estimated_spend: "$0 / mo", company: enrichment.company ?? null, company_source: enrichment.source },
        VISITOR_CORS_HEADERS,
      );
    }
  }

  if (pathname === "/api/v1/visitor/feed") {
    if (method !== "GET") return notFound(request);
    const auth = await authenticateApiKey(request, env);
    if (!auth.ok) return auth.response;
    const list = await getRecentVisitors(env, 30, auth.record.user_email);
    return jsonResponse(200, { success: true, count: list.length, data: list }, VISITOR_CORS_HEADERS);
  }

  if (pathname === "/api/v1/privacy/visitors") {
    if (method !== "DELETE") return notFound(request);
    const body = await readJson(request);
    const ip = typeof body.ip === "string" && body.ip.length > 0 ? body.ip : undefined;
    let deleted: number;
    if (ip) {
      deleted = await deleteVisitorRows(env, ip);
    } else {
      const raw = Number(env.PRIVACY_RETENTION_DAYS);
      const retentionDays = Number.isFinite(raw) ? Math.max(0, Math.min(90, raw)) : 90;
      deleted = await purgeOldVisitors(env, retentionDays);
    }
    return jsonResponse(200, { success: true, deleted });
  }

  if (pathname === "/api/v1/alerts/track") {
    if (method !== "POST") return notFound(request);
    const body = await readJson(request);
    const domain = body.domain as string | undefined;
    const sessionUser = await getSessionUser(request, env);
    const email = sessionUser ? sessionUser.email : ((body.email as string) ?? "demo@stackradar.io");
    // Ownership is never attacker-controlled: without a session the row is
    // owned by the demo sandbox owner (the body email may remain the row's
    // user_email for display, but the cron only honors owner_email).
    const owner = sessionUser ? sessionUser.email : "demo@stackradar.io";
    const webhookUrl = (body.webhook_url as string) || undefined;

    if (!domain) {
      return jsonResponse(400, { error: "Bad Request", message: "Domain string is required." });
    }

    try {
      const normalized = domain.trim().toLowerCase();
      await addTrackedDomain(env, email, normalized, webhookUrl, owner);
      try {
        await checkTrackedDomainForChanges(env, email, normalized);
      } catch (err) {
        console.error("[alerts/track] initial snapshot scan failed:", errMessage(err));
      }
      return jsonResponse(200, { success: true, message: `Now tracking competitor domain: ${domain}` });
    } catch (err) {
      return jsonResponse(500, { error: "Tracking Failed", message: errMessage(err) });
    }
  }

  if (pathname === "/api/v1/alerts/changes") {
    if (method !== "GET") return notFound(request);
    const auth = await authenticateApiKey(request, env);
    if (!auth.ok) return auth.response;
    const owner = auth.record.user_email;
    const email = url.searchParams.get("email");
    let data = await getStackChanges(env, owner);
    if (email && email !== owner) {
      data = data.filter((c) => c.user_email === email);
    }
    return jsonResponse(200, { success: true, count: data.length, data });
  }

  if (pathname === "/api/v1/alerts/list") {
    if (method !== "GET") return notFound(request);
    const auth = await authenticateApiKey(request, env);
    if (!auth.ok) return auth.response;
    const email = url.searchParams.get("email") ?? undefined;
    const list = await getTrackedDomains(env, email, auth.record.user_email);
    return jsonResponse(200, { success: true, count: list.length, data: list });
  }

  if (pathname === "/api/v1/webhooks/trigger") {
    if (method !== "POST") return notFound(request);
    const body = await readJson(request);
    const webhookUrl = body.webhook_url as string | undefined;
    const domain = body.domain as string | undefined;
    if (!webhookUrl || !domain) {
      return jsonResponse(400, {
        error: "Bad Request",
        message: 'Fields "webhook_url" and "domain" are required.',
      });
    }

    try {
      const analysis = await analyzeDomain(env, domain, false);
      ctx.waitUntil(
        (async () => {
          try {
            const res = await fetch(webhookUrl, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ event: "stackradar.domain_analyzed", data: analysis }),
            });
            await logWebhook(env, domain, webhookUrl, res.status);
          } catch (err) {
            await logWebhook(env, domain, webhookUrl, 500);
          }
        })(),
      );
      return jsonResponse(200, {
        success: true,
        message: `Webhook payload dispatched to ${webhookUrl}`,
        data: analysis,
      });
    } catch (err) {
      return jsonResponse(500, { error: "Webhook Delivery Failed", message: errMessage(err) });
    }
  }

  if (pathname === "/api/v1/checkout/session") {
    if (method !== "POST") return notFound(request);
    const body = await readJson(request);
    const sessionUser = await getSessionUser(request, env);
    const email = sessionUser ? sessionUser.email : (body.email as string | undefined);
    const tier = body.tier as string | undefined;

    if (!email || !email.includes("@")) {
      return jsonResponse(400, { error: "Bad Request", message: "Valid email address is required." });
    }

    // Free tier requires no credit card. Key minting is rate limited per IP
    // (same budget as keys/generate) so the free tier cannot be farmed.
    if (tier === "free") {
      if (!(await checkRateLimit(env, `keys:generate:${requestIp(request)}`, KEY_GENERATION_RATE_MAX, HOUR_MS))) {
        return rateLimited();
      }
      // Same email-verification gate as keys/generate: an unverified session
      // must not mint a working free-tier key.
      if (sessionUser && !sessionUser.emailVerified) {
        return jsonResponse(403, {
          error: "EMAIL_NOT_VERIFIED",
          message: "Verify your email before generating API keys.",
        });
      }
      const keyData = await createApiKey(env, email, "free", sessionUser?.id ?? null);
      if (sessionUser) {
        await appendAuditLog(env, {
          userId: sessionUser.id,
          email: sessionUser.email,
          action: "keys.generate",
          detail: "tier=free (checkout)",
        });
      }
      return jsonResponse(200, {
        success: true,
        free_tier: true,
        key_provisioned: keyData.key,
        email: keyData.email,
        tier: "free",
        quota: keyData.quota,
      });
    }

    try {
      const origin = url.origin;
      const session = await createStripeCheckoutSession(env, email, tier || "starter", origin);
      return jsonResponse(200, { success: true, stripe_url: session.url, session_id: session.id });
    } catch (err) {
      console.error("[Stripe Session Error]", errMessage(err));
      return jsonResponse(500, { error: "Checkout Error", message: errMessage(err) });
    }
  }

  if (pathname === "/api/webhooks/checkout") {
    if (method !== "POST") return notFound(request);
    if (!(await checkRateLimit(env, `webhooks:checkout:${requestIp(request)}`, WEBHOOK_RATE_MAX, HOUR_MS))) {
      return rateLimited();
    }
    const rawBody = await request.text();
    const stripeSecret = env.STRIPE_WEBHOOK_SECRET;
    const lsSecret = env.LS_WEBHOOK_SECRET;
    if (stripeSecret || lsSecret) {
      const stripeSig = request.headers.get("stripe-signature");
      const lsSig = request.headers.get("x-signature");
      const sigHeader = stripeSig || lsSig;
      const provider: "stripe" | "lemonsqueezy" = stripeSig ? "stripe" : "lemonsqueezy";
      const secret = provider === "stripe" ? stripeSecret : lsSecret;
      if (!secret || !sigHeader || !(await verifyWebhookSignature(rawBody, provider, sigHeader, secret))) {
        return jsonResponse(401, { error: "Invalid signature" });
      }
    }
    let body: JsonObject = {};
    try {
      body = JSON.parse(rawBody) as JsonObject;
    } catch {
      // invalid JSON body -> empty object (routes validate fields)
    }
    const email =
      (getNested(body, "data", "attributes", "user_email") as string) ||
      (body.customer_email as string) ||
      (getNested(body, "meta", "customer_email") as string) ||
      "customer@example.com";
    const variantName = getNested(body, "data", "attributes", "first_order_item", "variant_name");
    const tier =
      (body.plan_tier as string) || (typeof variantName === "string" ? variantName.toLowerCase() : undefined) ||
      "starter";

    console.log(`[Webhook] Payment notification received for ${email} (Tier: ${tier})`);
    const keyData = await createApiKey(env, email, tier);
    // Never log the raw API key (global constraint): log a redacted notice and
    // drop the full activation email body. The response still carries the key.
    console.log("[Webhook] Key provisioned for", email, "tier", tier);

    return jsonResponse(200, {
      success: true,
      message: "Webhook processed. API Key created and delivered.",
      key_provisioned: keyData.key,
      email: keyData.email,
      tier: keyData.tier,
      quota: keyData.quota,
    });
  }

  if (pathname === "/api/v1/system/stats") {
    if (method !== "GET") return notFound(request);
    const auth = await authenticateApiKey(request, env);
    if (!auth.ok) return auth.response;
    const data = await getSystemStats(env);
    return jsonResponse(200, { success: true, data });
  }

  if (pathname === "/api/v1/system/usage") {
    if (method !== "GET") return notFound(request);
    const auth = await authenticateApiKey(request, env);
    if (!auth.ok) return auth.response;
    const data = await getKeyUsage(env, auth.record.user_email);
    return jsonResponse(200, { success: true, data });
  }

  if (pathname === "/api/v1/system/requests") {
    if (method !== "GET") return notFound(request);
    const auth = await authenticateApiKey(request, env);
    if (!auth.ok) return auth.response;
    const data = await getRecentRequests(env);
    return jsonResponse(200, { success: true, data });
  }

  if (pathname === "/api/v1/system/latency") {
    if (method !== "GET") return notFound(request);
    const auth = await authenticateApiKey(request, env);
    if (!auth.ok) return auth.response;
    const data = await getLatencyTrend(env);
    return jsonResponse(200, { success: true, data });
  }

  if (pathname === "/api/v1/system/webhooks") {
    if (method !== "GET") return notFound(request);
    const auth = await authenticateApiKey(request, env);
    if (!auth.ok) return auth.response;
    const data = await getWebhookLogs(env, 20, auth.record.user_email);
    return jsonResponse(200, { success: true, data });
  }

  if (pathname === "/api/v1/export/analyses") {
    if (method !== "GET") return notFound(request);
    const auth = await authenticateApiKey(request, env);
    if (!auth.ok) return auth.response;
    const since = url.searchParams.get("since") ?? undefined;
    const cached = await getCachedAnalyses(env, { owner: auth.record.user_email, since });
    const rows: ExportAnalysisRow[] = cached.map((a) => ({
      domain: String(a.domain ?? ""),
      status: String(a.status ?? ""),
      http_status: Number(a.http_status ?? ""),
      response_time_ms: Number(a.response_time_ms ?? ""),
      tech_count: Number(a.tech_count ?? ""),
      total_cost_usd: Number(a.total_cost_usd ?? ""),
      security_grade: (a.security_audit && typeof a.security_audit === "object"
        ? String((a.security_audit as Record<string, unknown>).grade ?? "")
        : ""),
      server_header: String(a.server_header ?? ""),
      scanned_at: String(a.scanned_at ?? ""),
    }));
    return new Response(toCsv(rows), {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": 'attachment; filename="stackradar-analyses.csv"',
      },
    });
  }

  if (pathname === "/api/v1/integrations/hubspot") {
    if (method !== "POST") return notFound(request);
    return handleIntegrationPush(request, env, "hubspot");
  }

  if (pathname === "/api/v1/integrations/salesforce") {
    if (method !== "POST") return notFound(request);
    return handleIntegrationPush(request, env, "salesforce");
  }

  // ----- Feedback inbox (CS PRD slice 1): webhook/portal-first intake -----
  const FEEDBACK_TYPES: FeedbackType[] = ["bug", "request", "question", "billing", "praise"];
  const FEEDBACK_SEVERITIES: FeedbackSeverity[] = ["P0", "P1", "P2", "P3"];

  if (pathname === "/api/v1/feedback") {
    if (method !== "POST") return notFound(request);
    // Optional auth: a valid key attributes the submission; anonymous webhook
    // intake is allowed so portal/CS can submit without a key. Never hard-blocks.
    let authRecord: ApiKeyRecord | null = null;
    const auth = await authenticateApiKey(request, env);
    if (auth.ok) authRecord = auth.record;

    const body = await readJson(request);
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message) {
      return jsonResponse(400, { error: "Bad Request", message: 'Field "message" is required.' });
    }
    const type = (typeof body.type === "string" && FEEDBACK_TYPES.includes(body.type as FeedbackType))
      ? (body.type as FeedbackType)
      : "question";
    const severity = (typeof body.severity === "string" && FEEDBACK_SEVERITIES.includes(body.severity as FeedbackSeverity))
      ? (body.severity as FeedbackSeverity)
      : "P2";

    const record = await createFeedback(env, {
      org_id: authRecord?.org_id ?? null,
      user_email: authRecord?.user_email ?? (typeof body.user_email === "string" ? body.user_email : null),
      source: typeof body.source === "string" && body.source ? body.source : "webhook",
      type,
      severity,
      message,
    });

    const escalated = severity === "P0";
    return jsonResponse(201, {
      success: true,
      feedback: record,
      triage: { owner: record.owner, priority: record.priority },
      escalated,
      // Operational hook for CS/Dev: P0s are surfaced in #stack-radar-app by the
      // ops layer (webhook/relay). This response confirms the record + routing.
      p0_action: escalated ? "Notify Security + Dev + Fizz in #stack-radar-app ([P0])" : null,
    });
  }

  if (pathname === "/api/v1/feedback/list") {
    if (method !== "GET") return notFound(request);
    const auth = await authenticateApiKey(request, env);
    if (!auth.ok) return auth.response;
    const owner = url.searchParams.get("owner") ?? undefined;
    const status = (url.searchParams.get("status") as FeedbackStatus) ?? undefined;
    const data = await listFeedback(env, { owner, status });
    return jsonResponse(200, { success: true, count: data.length, data });
  }

  if (pathname === "/api/v1/feedback/status") {
    if (method !== "POST") return notFound(request);
    const auth = await authenticateApiKey(request, env);
    if (!auth.ok) return auth.response;
    const body = await readJson(request);
    const id = Number(body.id);
    const status = body.status as unknown;
    const FEEDBACK_STATUSES = ["new", "triaged", "assigned", "responded", "closed"] as const;
    if (!Number.isFinite(id) || typeof status !== "string" || !(FEEDBACK_STATUSES as readonly string[]).includes(status)) {
      return jsonResponse(400, { error: "Bad Request", message: 'Fields "id" (number) and "status" are required.' });
    }
    const result = await setFeedbackStatus(env, id, status as FeedbackStatus);
    if (result === "not_found") return jsonResponse(404, { error: "Not Found", message: "No feedback with that id." });
    return jsonResponse(200, { success: true, feedback: await getFeedback(env, id) });
  }

  return notFound(request);
}

function notFound(request: Request): Response {
  const url = new URL(request.url);
  return new Response(`Cannot ${request.method} ${url.pathname}`, { status: 404 });
}
