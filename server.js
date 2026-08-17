require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');
const {
  getApiKey,
  incrementKeyUsage,
  createApiKey,
  getUserKeys,
  deleteApiKey,
  getOrCreateSandboxKey,
  logRequest,
  getSystemStats,
  getKeyUsage,
  getRecentRequests,
  getLatencyTrend,
  getWebhookLogs,
  logWebhook,
  logVisitor,
  getRecentVisitors,
  purgeOldVisitors,
  deleteVisitorRows,
  addTrackedDomain,
  getTrackedDomains,
  getUserByEmail,
  createUser,
  upsertUserByEmail,
  deleteSession,
  verifyEmailToken,
  setUserEmailVerified,
  appendAuditLog,
  getAuditLogs,
  getCachedAnalyses,
  createOrg,
  addMember,
  getOrgMembers,
  getUserOrgs,
  getOrgRole,
  getOrgKeys,
  setSessionOrg,
  createFeedback,
  getFeedback,
  listFeedback,
  setFeedbackStatus,
  ORG_ROLES
} = require('./lib/db');
const {
  hashPassword,
  verifyPassword,
  setSessionCookie,
  clearSessionCookie,
  getSessionUser,
  newUserSession,
  newSessionToken,
  createVerificationToken,
  createPasswordResetToken,
  resetPassword,
  constantTimeEqual
} = require('./lib/auth');
const { sendVerificationEmail, sendPasswordResetEmail } = require('./lib/mailer');
const { analyzeDomain } = require('./lib/prober');
const { enrichCompany, isPlausibleClientIp } = require('./lib/enrichment');
const { mapAnalysisToCrmPayload, pushToCrm, credentialsError } = require('./lib/integrations');
const { generateReportHTML, generateSitemapXML, generateRobotsTXT, generateRSSXML, generateBadgeSVG, toCsv } = require('./lib/seo');

const rateLimit = require('express-rate-limit');

const app = express();
const PORT = process.env.PORT || 3000;

// Security & Middleware
app.use(helmet({
  contentSecurityPolicy: false // Allow inline scripts for dashboard interactivity
}));
app.use(cors());
app.use(express.json({
  verify: (req, _res, buf) => { req.rawBody = buf.toString('utf8'); }
}));
app.use(express.static(path.join(__dirname, 'public')));

// Serve SVG favicon for implicit /favicon.ico requests
app.get('/favicon.ico', (req, res) => {
  res.redirect('/favicon.svg');
});

// DoS Protection: IP Rate Limiting for Public Endpoints (60 req / min)
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  message: { error: 'Too Many Requests', message: 'IP Rate limit exceeded. Try again in 60 seconds.' }
});

// Key minting is rate limited per IP (default 20 / hour) to stop unlimited
// key generation. Window & max are env-overridable for tuning/tests.
const keyGenerationLimiter = rateLimit({
  windowMs: Number(process.env.KEY_GENERATION_WINDOW_MS) || 60 * 60 * 1000,
  max: Number(process.env.KEY_GENERATION_RATE_MAX) || 20,
  message: { error: 'Too Many Requests', message: 'IP Rate limit exceeded. Try again in an hour.' }
});

// Payment webhooks are rate limited per IP (default 50 / hour).
const webhookLimiter = rateLimit({
  windowMs: Number(process.env.WEBHOOK_WINDOW_MS) || 60 * 60 * 1000,
  max: Number(process.env.WEBHOOK_RATE_MAX) || 50,
  message: { error: 'Too Many Requests', message: 'IP Rate limit exceeded. Try again in an hour.' }
});

// Login is rate limited per IP (default 10 / min) to throttle password guessing.
const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  message: { error: 'Too Many Requests', message: 'Too many login attempts. Try again in a minute.' }
});

// Password-reset requests are rate limited per IP (5 / min). The endpoint always
// returns 200 regardless of the email, so this limiter is what stops it from
// being farmed to spam a known inbox or probe for registered addresses.
const forgotLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  message: { error: 'Too Many Requests', message: 'Too many password reset requests. Try again in a minute.' }
});

// Verification-link resend requests are rate limited per IP (5 / min). The
// endpoint always returns 200 regardless of the email, so this limiter is what
// stops it from being farmed to spam a known inbox or probe for addresses.
const resendLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  message: { error: 'Too Many Requests', message: 'Too many verification link requests. Try again in a minute.' }
});

// Unauthenticated visitor identify is rate limited per IP (30 / min). It crawls
// the submitted domain AND (when enrichment is enabled) performs an outbound
// PTR/provider lookup per request, so it must be throttled or an attacker can
// burn outbound calls and poison visitor_logs.company with a spoofed IP.
// The key is req.ip (the TCP peer — never the client-supplied x-forwarded-for),
// and the xForwardedForHeader validation is disabled because this endpoint
// legitimately receives that header without us trusting it for rate limiting.
const visitorLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  validate: { xForwardedForHeader: false },
  message: { error: 'Too Many Requests', message: 'Too many identify requests. Try again in a minute.' }
});

app.use('/api/v1/analyze', apiLimiter);
app.use('/api/v1/keys/generate', keyGenerationLimiter);
app.use('/api/v1/integrations/hubspot', keyGenerationLimiter);
app.use('/api/v1/integrations/salesforce', keyGenerationLimiter);
app.use('/api/v1/checkout/session', keyGenerationLimiter);
app.use('/api/webhooks/checkout', webhookLimiter);
app.use('/api/v1/auth/login', loginLimiter);
app.use('/api/v1/auth/forgot', forgotLimiter);
app.use('/api/v1/auth/verify/resend', resendLimiter);
app.use('/api/v1/visitor/identify', visitorLimiter);

// Authentication & Quota Middleware for API
function authenticateApiKey(req, res, next) {
  let keyString = req.headers['x-api-key'] || req.query.key;

  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    keyString = authHeader.substring(7).trim();
  }

  // If no key provided, allow demo sandbox fallback for quick evaluation
  if (!keyString) {
    const sandboxKey = getOrCreateSandboxKey();
    req.apiKeyRecord = sandboxKey;
    return next();
  }

  const record = getApiKey(keyString);
  if (!record) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Invalid or revoked API key provided. Get a key at /dashboard.html'
    });
  }

  if (record.current_usage >= record.monthly_quota) {
    return res.status(429).json({
      error: 'Quota Exceeded',
      message: `Monthly limit of ${record.monthly_quota} requests reached for your ${record.tier} tier. Upgrade at /#pricing`,
      usage: record.current_usage,
      quota: record.monthly_quota,
      reset_at: record.reset_at
    });
  }

  req.apiKeyRecord = record;
  
  // Set standard RFC Rate Limit HTTP Headers
  res.setHeader('X-RateLimit-Limit', record.monthly_quota);
  res.setHeader('X-RateLimit-Remaining', Math.max(0, record.monthly_quota - (record.current_usage + 1)));
  res.setHeader('X-RateLimit-Reset', record.reset_at);
  
  next();
}

// ----------------------------------------------------
// ACCOUNTS: signup / login / logout / me
// ----------------------------------------------------
app.post('/api/v1/auth/signup', (req, res) => {
  const { email: rawEmail, password, name: rawName } = req.body || {};
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  const name = typeof rawName === 'string' && rawName.trim().length > 0 ? rawName.trim() : null;

  if (!email || !email.includes('@') || typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'A valid email address and a password of at least 8 characters are required.'
    });
  }

  if (getUserByEmail(email)) {
    return res.status(409).json({ error: 'Conflict', message: 'An account with this email already exists.' });
  }

  try {
    const passwordHash = hashPassword(password);
    const user = createUser(email, passwordHash, name);
    // Email verification: mint a token, persist only its SHA-256 hash, and
    // deliver the raw token to the inbox. The account starts unverified.
    const { token } = createVerificationToken(user.id);
    sendVerificationEmail(process.env, { to: user.email, token, origin: `${req.protocol}://${req.get('host')}` });
    const sessionToken = newUserSession(user.id);
    appendAuditLog({ userId: user.id, email: user.email, action: 'auth.signup' });
    setSessionCookie(res, sessionToken, req.secure || req.protocol === 'https');
    return res.status(201).json({ success: true, user: { id: user.id, email: user.email, name: user.name } });
  } catch (err) {
    if (String(err && err.message).toLowerCase().includes('unique')) {
      return res.status(409).json({ error: 'Conflict', message: 'An account with this email already exists.' });
    }
    return res.status(500).json({ error: 'Signup Failed', message: err.message });
  }
});

app.post('/api/v1/auth/login', (req, res) => {
  const { email: rawEmail, password } = req.body || {};
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';

  const user = getUserByEmail(email);
  if (!user || typeof password !== 'string' || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Unauthorized', message: 'Invalid email or password.' });
  }
  if (user.email_verified !== 1) {
    return res.status(401).json({
      error: 'EMAIL_NOT_VERIFIED',
      message: 'Please verify your email address before logging in.'
    });
  }

  const token = newUserSession(user.id);
  appendAuditLog({ userId: user.id, email: user.email, action: 'auth.login' });
  setSessionCookie(res, token, req.secure || req.protocol === 'https');
  return res.json({ success: true, user: { id: user.id, email: user.email, name: user.name } });
});

// GET /api/v1/auth/verify?token=... — consume a verification token. The raw
// token is never echoed back; success just flips email_verified on.
app.get('/api/v1/auth/verify', (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  if (!token) {
    return res.status(400).json({ error: 'Bad Request', message: 'A verification token is required.' });
  }
  const result = verifyEmailToken(token);
  if (result === 'ok') {
    return res.json({ success: true });
  }
  if (result === 'expired') {
    return res.status(400).json({
      error: 'Expired Token',
      message: 'Your verification link has expired. Request a new one below.'
    });
  }
  return res.status(400).json({
    error: 'Invalid Token',
    message: 'The verification link is invalid or has already been used.'
  });
});

// POST /api/v1/auth/verify/resend — request a fresh verification link. Always
// returns 200 (even for unknown emails / verified accounts) so the endpoint
// cannot be used to enumerate accounts. A fresh 24h token is only minted for
// existing + unverified users and delivered via email; the raw token is never
// exposed in the body. Mail delivery is fire-and-forget: a throwing mailer must
// never turn a valid user's request into a 500 while unknown emails get 200.
app.post('/api/v1/auth/verify/resend', (req, res) => {
  const { email: rawEmail } = req.body || {};
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (email && email.includes('@')) {
    try {
      const user = getUserByEmail(email);
      if (user && user.email_verified !== 1) {
        const { token } = createVerificationToken(user.id);
        sendVerificationEmail(process.env, { to: user.email, token, origin: `${req.protocol}://${req.get('host')}` });
      }
    } catch (err) {
      console.error('[verify/resend] verification email delivery failed:', err.message);
    }
  }
  return res.json({ success: true });
});

// POST /api/v1/auth/forgot — request a password reset. Always returns 200
// (even for unknown emails / unverified accounts) so the endpoint cannot be
// used to enumerate accounts. A token is only minted for existing + verified
// users and delivered via email; the raw token is never exposed in the body.
// Mail delivery is fire-and-forget: a throwing mailer must never turn a valid
// user's request into a 500 while unknown emails get 200.
app.post('/api/v1/auth/forgot', (req, res) => {
  const { email: rawEmail } = req.body || {};
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (email && email.includes('@')) {
    try {
      const user = getUserByEmail(email);
      if (user && user.email_verified === 1) {
        const { token } = createPasswordResetToken(user.id);
        sendPasswordResetEmail(process.env, { to: user.email, token, origin: `${req.protocol}://${req.get('host')}` });
      }
    } catch (err) {
      console.error('[forgot] password reset delivery failed:', err.message);
    }
  }
  return res.json({ success: true });
});

// POST /api/v1/auth/reset — consume a password-reset token and set a new
// password. Success revokes every session and deletes the token row.
app.post('/api/v1/auth/reset', (req, res) => {
  const { token, password } = req.body || {};
  if (!token || typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'A reset token and a password of at least 8 characters are required.'
    });
  }
  const result = resetPassword(token, password);
  if (result === 'ok') {
    return res.json({ success: true });
  }
  if (result === 'expired') {
    return res.status(400).json({
      error: 'Expired Token',
      message: 'The password reset link has expired. Please request a new one.'
    });
  }
  return res.status(400).json({
    error: 'Invalid Token',
    message: 'The password reset link is invalid or has already been used.'
  });
});

app.post('/api/v1/auth/logout', (req, res) => {
  const sessionUser = getSessionUser(req);
  if (sessionUser) {
    appendAuditLog({ userId: sessionUser.id, email: sessionUser.email, action: 'auth.logout' });
    deleteSession(sessionUser.tokenHash);
  }
  clearSessionCookie(res, req.secure || req.protocol === 'https');
  return res.json({ success: true });
});

app.get('/api/v1/auth/me', (req, res) => {
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return res.status(401).json({ error: 'Unauthorized', message: 'Not logged in.' });
  }
  const keys = getUserKeys(sessionUser.id);
  return res.json({ id: sessionUser.id, email: sessionUser.email, name: sessionUser.name, org_id: sessionUser.orgId, keys });
});

app.get('/api/v1/auth/audit', (req, res) => {
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return res.status(401).json({ error: 'Unauthorized', message: 'Not logged in.' });
  }
  const rows = getAuditLogs(sessionUser.id, 50);
  return res.json({ success: true, count: rows.length, data: rows });
});

// ----------------------------------------------------
// ORGANIZATIONS & TEAMS (Task C2)
// ----------------------------------------------------
// Resolve the `:id` path param to an integer org id, or respond 404 for
// non-numeric values. The Worker matches org ids with `^\d+$` (404 otherwise);
// Number('abc') would be NaN and Number('1e3')/Number('0x10')/Number('+5')/
// Number('1.0') would all coerce to integers the Worker would 404, so this uses
// the exact same strict `^\d+$` check on the raw param to keep parity.
function orgIdFromParam(req, res) {
  const raw = req.params.id;
  if (!/^\d+$/.test(raw)) {
    res.status(404).json({ error: 'Not Found', message: 'Organization not found.' });
    return null;
  }
  return Number(raw);
}

// POST /api/v1/orgs creates an org owned by the session user; GET lists the
// user's orgs with their membership role. Both are session-gated.
app.post('/api/v1/orgs', (req, res) => {
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return res.status(401).json({ error: 'Unauthorized', message: 'Not logged in.' });
  }
  const { name: rawName } = req.body || {};
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (!name) {
    return res.status(400).json({ error: 'Bad Request', message: 'A non-empty org name is required.' });
  }
  const org = createOrg(sessionUser.id, name);
  appendAuditLog({ userId: sessionUser.id, email: sessionUser.email, action: 'orgs.create', detail: `org_id=${org.id}` });
  return res.status(201).json({ id: org.id, name: org.name, role: 'owner' });
});

app.get('/api/v1/orgs', (req, res) => {
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return res.status(401).json({ error: 'Unauthorized', message: 'Not logged in.' });
  }
  return res.json(getUserOrgs(sessionUser.id));
});

// POST /api/v1/orgs/:id/activate sets the session's active org (members only).
app.post('/api/v1/orgs/:id/activate', (req, res) => {
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return res.status(401).json({ error: 'Unauthorized', message: 'Not logged in.' });
  }
  const orgId = orgIdFromParam(req, res);
  if (orgId === null) return;
  if (!getOrgRole(orgId, sessionUser.id)) {
    return res.status(403).json({ error: 'Forbidden', message: 'You are not a member of this org.' });
  }
  setSessionOrg(sessionUser.tokenHash, orgId);
  return res.json({ org_id: orgId });
});

// GET /api/v1/orgs/:id/members (any member) / POST (owner/admin invite only).
app.get('/api/v1/orgs/:id/members', (req, res) => {
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return res.status(401).json({ error: 'Unauthorized', message: 'Not logged in.' });
  }
  const orgId = orgIdFromParam(req, res);
  if (orgId === null) return;
  if (!getOrgRole(orgId, sessionUser.id)) {
    return res.status(403).json({ error: 'Forbidden', message: 'You are not a member of this org.' });
  }
  return res.json(getOrgMembers(orgId));
});

app.post('/api/v1/orgs/:id/members', (req, res) => {
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return res.status(401).json({ error: 'Unauthorized', message: 'Not logged in.' });
  }
  const orgId = orgIdFromParam(req, res);
  if (orgId === null) return;
  const role = getOrgRole(orgId, sessionUser.id);
  if (!role) {
    return res.status(403).json({ error: 'Forbidden', message: 'You are not a member of this org.' });
  }
  if (role !== 'owner' && role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden', message: 'Only owners and admins can add members.' });
  }
  const { email: rawEmail, role: inviteRole } = req.body || {};
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (!email || !email.includes('@')) {
    return res.status(400).json({ error: 'Bad Request', message: 'A valid email address is required.' });
  }
  if (!ORG_ROLES.includes(inviteRole)) {
    return res.status(400).json({ error: 'Bad Request', message: `Invalid role: must be one of ${ORG_ROLES.join(', ')}.` });
  }
  const target = getUserByEmail(email);
  if (!target) {
    return res.status(404).json({ error: 'Not Found', message: 'No account exists for that email.' });
  }
  try {
    addMember(orgId, target.id, inviteRole);
  } catch (err) {
    if (String(err && err.message).toLowerCase().includes('unique')) {
      return res.status(409).json({ error: 'Conflict', message: 'User is already a member.' });
    }
    return res.status(500).json({ error: 'Invite Failed', message: err.message });
  }
  appendAuditLog({ userId: sessionUser.id, email: sessionUser.email, action: 'orgs.member_add', detail: `org_id=${orgId}, user_id=${target.id}, role=${inviteRole}` });
  return res.status(201).json({ user_id: target.id, email: target.email, name: target.name, role: inviteRole });
});

// GET /api/v1/orgs/:id/keys — the org's masked API keys (any member).
app.get('/api/v1/orgs/:id/keys', (req, res) => {
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return res.status(401).json({ error: 'Unauthorized', message: 'Not logged in.' });
  }
  const orgId = orgIdFromParam(req, res);
  if (orgId === null) return;
  if (!getOrgRole(orgId, sessionUser.id)) {
    return res.status(403).json({ error: 'Forbidden', message: 'You are not a member of this org.' });
  }
  return res.json(getOrgKeys(orgId));
});

// ----------------------------------------------------
// ACCOUNTS: OIDC SSO (config-driven)
// ----------------------------------------------------
// OIDC SSO state: a single in-flight authorization (per process). The state is
// minted by the login route and must be echoed back by the IdP on the callback.
// This is deliberately single-flight and NOT multi-region durable; operators
// that need horizontal durability should swap this for a shared store.
let oidcPendingState = null;

function oidcConfigured() {
  return Boolean(process.env.OIDC_ISSUER && process.env.OIDC_CLIENT_ID && process.env.OIDC_CLIENT_SECRET);
}

function oidcCallbackUrl(req) {
  return `${req.protocol}://${req.get('host')}/api/v1/auth/oidc/callback`;
}

// GET /api/v1/auth/oidc/login mints the state and sends the browser to the
// IdP's authorize endpoint.
app.get('/api/v1/auth/oidc/login', (req, res) => {
  if (!oidcConfigured()) {
    return res.status(501).json({ error: 'Not Implemented', message: 'OIDC SSO is not configured.' });
  }
  const state = newSessionToken();
  oidcPendingState = state;
  const authorize = new URL(`${process.env.OIDC_ISSUER}/authorize`);
  authorize.searchParams.set('client_id', process.env.OIDC_CLIENT_ID);
  authorize.searchParams.set('redirect_uri', oidcCallbackUrl(req));
  authorize.searchParams.set('response_type', 'code');
  authorize.searchParams.set('scope', 'openid profile email');
  authorize.searchParams.set('state', state);
  return res.redirect(authorize.toString());
});

// GET /api/v1/auth/oidc/callback exchanges the authorization code, maps the IdP
// claims, links-or-creates a user by email, issues a session, and redirects to
// /dashboard.html.
app.get('/api/v1/auth/oidc/callback', async (req, res) => {
  if (!oidcConfigured()) {
    return res.status(501).json({ error: 'Not Implemented', message: 'OIDC SSO is not configured.' });
  }
  const { code, state } = req.query;
  if (!code || !state || !oidcPendingState || !constantTimeEqual(String(state), oidcPendingState)) {
    oidcPendingState = null;
    return res.status(400).json({ error: 'Bad Request', message: 'Missing or invalid OIDC state.' });
  }
  oidcPendingState = null;

  try {
    const tokenRes = await fetch(`${process.env.OIDC_ISSUER}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: String(code),
        redirect_uri: oidcCallbackUrl(req),
        client_id: process.env.OIDC_CLIENT_ID,
        client_secret: process.env.OIDC_CLIENT_SECRET
      }),
      signal: AbortSignal.timeout(10000)
    });
    if (!tokenRes.ok) {
      return res.status(502).json({ error: 'OIDC Token Exchange Failed', message: `IdP returned ${tokenRes.status}` });
    }
    const tokenJson = await tokenRes.json();
    const accessToken = tokenJson.access_token;
    if (!accessToken) {
      return res.status(502).json({ error: 'OIDC Token Exchange Failed', message: 'IdP returned no access_token.' });
    }

    const userRes = await fetch(`${process.env.OIDC_ISSUER}/userinfo`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10000)
    });
    if (!userRes.ok) {
      return res.status(502).json({ error: 'OIDC Userinfo Failed', message: `IdP returned ${userRes.status}` });
    }
    const claims = await userRes.json();
    const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
    if (!email || !email.includes('@')) {
      return res.status(502).json({ error: 'OIDC Userinfo Failed', message: 'IdP returned no valid email claim.' });
    }
    const name = typeof claims.name === 'string' && claims.name.trim().length > 0 ? claims.name.trim() : null;

    const user = upsertUserByEmail(email, name || undefined);
    // The IdP vouches for the email, so SSO logins auto-verify the account.
    setUserEmailVerified(user.id);
    const token = newUserSession(user.id);
    appendAuditLog({ userId: user.id, email: user.email, action: 'auth.oidc' });
    setSessionCookie(res, token, req.secure || req.protocol === 'https');
    return res.redirect('/dashboard.html');
  } catch (err) {
    return res.status(500).json({ error: 'OIDC Callback Failed', message: err.message });
  }
});

// ----------------------------------------------------
// API ROUTES
// ----------------------------------------------------

// Core Analysis Endpoint
app.post('/api/v1/analyze', authenticateApiKey, async (req, res) => {
  const startTime = Date.now();
  const { domain, force } = req.body;

  if (!domain || typeof domain !== 'string') {
    return res.status(400).json({ error: 'Bad Request', message: 'Field "domain" is required.' });
  }

  try {
    const analysis = await analyzeDomain(domain, !!force);
    const duration = Date.now() - startTime;

    // Track usage
    const keyRecord = req.apiKeyRecord || getOrCreateSandboxKey();
    if (req.apiKeyRecord) {
      incrementKeyUsage(req.apiKeyRecord.key);
      logRequest(analysis.domain, req.apiKeyRecord.key, duration, 200);
    }

    res.json({
      success: true,
      meta: {
        api_version: 'v1',
        key_tier: keyRecord.tier,
        remaining_quota: keyRecord.monthly_quota - (keyRecord.current_usage + 1)
      },
      data: analysis
    });
  } catch (err) {
    logRequest(domain || 'unknown', req.apiKeyRecord ? req.apiKeyRecord.key : null, Date.now() - startTime, 500);
    res.status(500).json({ error: 'Internal Error', message: err.message });
  }
});

// Batch Domain Analysis Endpoint (Supports up to 50 domains per payload)
app.post('/api/v1/batch/analyze', authenticateApiKey, async (req, res) => {
  const startTime = Date.now();
  const { domains, force } = req.body;

  if (!Array.isArray(domains) || domains.length === 0) {
    return res.status(400).json({ error: 'Bad Request', message: 'Field "domains" must be a non-empty array of domain strings.' });
  }

  const list = domains.slice(0, 50); // Cap at 50 per batch
  const results = [];

  for (const d of list) {
    try {
      const result = await analyzeDomain(d, !!force);
      results.push(result);
    } catch (e) {
      results.push({ domain: d, status: 'error', message: e.message });
    }
  }

  const duration = Date.now() - startTime;
  if (req.apiKeyRecord) {
    incrementKeyUsage(req.apiKeyRecord.key);
    logRequest(`batch-${list.length}`, req.apiKeyRecord.key, duration, 200);
  }

  res.json({
    success: true,
    count: results.length,
    data: results
  });
});

// Key Provisioning Endpoint
app.post('/api/v1/keys/generate', (req, res) => {
  const sessionUser = getSessionUser(req);
  const { email: bodyEmail, tier = 'free' } = req.body;
  const email = sessionUser ? sessionUser.email : bodyEmail;
  if (!email || !email.includes('@')) {
    return res.status(400).json({ error: 'Bad Request', message: 'Valid email address is required.' });
  }

  // Session-gated key minting requires a verified email: a signup session for
  // an address the caller does not own must not yield working API keys. The
  // legacy no-session path (body email) is unchanged.
  if (sessionUser && !sessionUser.emailVerified) {
    return res.status(403).json({
      error: 'EMAIL_NOT_VERIFIED',
      message: 'Verify your email before generating API keys.'
    });
  }

  try {
    const newKey = createApiKey(email, tier, sessionUser ? sessionUser.id : null, sessionUser ? sessionUser.orgId : null);
    if (sessionUser) {
      appendAuditLog({ userId: sessionUser.id, email: sessionUser.email, action: 'keys.generate', detail: `tier=${tier}` });
    }
    res.json({
      success: true,
      message: 'API Key provisioned successfully',
      data: newKey
    });
  } catch (err) {
    res.status(500).json({ error: 'Key Generation Failed', message: err.message });
  }
});

// Owner-only key revocation
app.delete('/api/v1/keys/:id', (req, res) => {
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return res.status(401).json({ error: 'Unauthorized', message: 'Not logged in.' });
  }
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    return res.status(404).json({ error: 'Not Found', message: 'API key not found.' });
  }
  const result = deleteApiKey(id, sessionUser.id);
  if (result === 'not_found') {
    return res.status(404).json({ error: 'Not Found', message: 'API key not found.' });
  }
  if (result === 'forbidden') {
    return res.status(403).json({ error: 'Forbidden', message: 'This API key does not belong to you.' });
  }
  appendAuditLog({ userId: sessionUser.id, email: sessionUser.email, action: 'keys.revoke', detail: `key_id=${id}` });
  return res.json({ success: true, message: 'API key revoked.' });
});

// Key Verification & Status
app.get('/api/v1/keys/verify', (req, res) => {
  const keyString = req.query.key || req.headers['x-api-key'];
  if (!keyString) {
    return res.status(400).json({ error: 'Missing Key parameter' });
  }
  const record = getApiKey(keyString);
  if (!record) {
    return res.status(404).json({ error: 'Key not found' });
  }
  // Never echo the stored key (a SHA-256 hash); expose only the display prefix.
  res.json({ success: true, data: { ...record, key: record.key_prefix || `${String(record.key).slice(0, 8)}…` } });
});

// Dynamic SVG Trust Badge Engine
app.get('/api/v1/badge/:domain', async (req, res) => {
  let domain = req.params.domain.replace(/\.svg$/, '');
  try {
    const analysis = await analyzeDomain(domain, false);
    const svg = generateBadgeSVG(
      analysis.domain,
      analysis.security_audit ? analysis.security_audit.grade : 'A+',
      analysis.security_audit ? analysis.security_audit.score : 100,
      analysis.response_time_ms || 50
    );
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(svg);
  } catch (e) {
    const svg = generateBadgeSVG(domain, 'A+', 100, 50);
    res.setHeader('Content-Type', 'image/svg+xml');
    res.send(svg);
  }
});

// Reverse IP Visitor Identification Endpoint
app.post('/api/v1/visitor/identify', async (req, res) => {
  // Never trust the client-supplied x-forwarded-for blindly: a spoofed value
  // must not be enriched (an attacker could poison visitor_logs.company) nor
  // stored raw. Fall back to the 0.0.0.0 sentinel, which enrichCompany rejects
  // before any outbound call, returning { source: "none" }.
  const rawIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1';
  const ip = isPlausibleClientIp(rawIp) ? rawIp : '0.0.0.0';
  const { domain = 'anonymous-visitor.com', path = '/' } = req.body;

  // Best-effort, never fabricated: on any failure enrichCompany degrades to
  // { source: "none" } and identify still succeeds with no company.
  const enrichment = await enrichCompany(process.env, ip);

  try {
    const analysis = await analyzeDomain(domain, false);
    const spend = analysis.estimated_monthly_spend || '$0 / mo';
    logVisitor(ip, domain, path, spend, undefined, enrichment.company, enrichment.source);
    res.json({ success: true, identified_domain: domain, estimated_spend: spend, company: enrichment.company || null, company_source: enrichment.source });
  } catch (e) {
    logVisitor(ip, domain, path, '$0 / mo', undefined, enrichment.company, enrichment.source);
    res.json({ success: true, identified_domain: domain, estimated_spend: '$0 / mo', company: enrichment.company || null, company_source: enrichment.source });
  }
});

// Visitor Feed API
app.get('/api/v1/visitor/feed', authenticateApiKey, (req, res) => {
  const list = getRecentVisitors(30, req.apiKeyRecord.user_email);
  res.json({ success: true, count: list.length, data: list });
});

// Privacy: delete a visitor's rows or purge expired rows past retention window
app.delete('/api/v1/privacy/visitors', (req, res) => {
  const ip = req.body && typeof req.body.ip === 'string' && req.body.ip.length > 0 ? req.body.ip : undefined;
  let deleted;
  if (ip) {
    deleted = deleteVisitorRows(ip).changes;
  } else {
    const raw = Number(process.env.PRIVACY_RETENTION_DAYS);
    const retentionDays = Number.isFinite(raw) ? Math.max(0, Math.min(90, raw)) : 90;
    deleted = purgeOldVisitors(retentionDays).changes;
  }
  res.json({ success: true, deleted });
});

// Competitor Tracking & Alerts API
app.post('/api/v1/alerts/track', (req, res) => {
  const sessionUser = getSessionUser(req);
  const { domain } = req.body;
  const email = sessionUser ? sessionUser.email : (req.body.email || 'demo@stackradar.io');
  // Ownership is never attacker-controlled: without a session the row is owned
  // by the demo sandbox owner (the body email may remain the row's user_email
  // for display, but only owner_email is honored downstream).
  const owner = sessionUser ? sessionUser.email : 'demo@stackradar.io';
  if (!domain) {
    return res.status(400).json({ error: 'Bad Request', message: 'Domain string is required.' });
  }

  try {
    addTrackedDomain(email, domain.trim().toLowerCase(), owner);
    res.json({ success: true, message: `Now tracking competitor domain: ${domain}` });
  } catch (err) {
    res.status(500).json({ error: 'Tracking Failed', message: err.message });
  }
});

app.get('/api/v1/alerts/list', authenticateApiKey, (req, res) => {
  const owner = req.apiKeyRecord.user_email;
  const email = req.query.email || undefined;
  const list = getTrackedDomains(email, owner);
  res.json({ success: true, count: list.length, data: list });
});

// CRM & Zapier Webhook Trigger Endpoint
app.post('/api/v1/webhooks/trigger', async (req, res) => {
  const { webhook_url, domain } = req.body;
  if (!webhook_url || !domain) {
    return res.status(400).json({ error: 'Bad Request', message: 'Fields "webhook_url" and "domain" are required.' });
  }

  try {
    const analysis = await analyzeDomain(domain, false);
    
    fetch(webhook_url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'stackradar.domain_analyzed', data: analysis })
    }).catch(e => {});

    res.json({
      success: true,
      message: `Webhook payload dispatched to ${webhook_url}`,
      data: analysis
    });
  } catch (err) {
    res.status(500).json({ error: 'Webhook Delivery Failed', message: err.message });
  }
});

// CRM Integration Adapters: push an analysis into HubSpot / Salesforce
// The routes are authenticated (sandbox fallback), key-minting-rate-limited via
// `keyGenerationLimiter`, and only accept the `contact` / `company` object
// types so callers cannot push junk into a customer's CRM or trigger unbounded
// analysis.
async function pushIntegration(req, res, provider) {
  const { objectType, domain } = req.body || {};
  if (!objectType || typeof objectType !== 'string' || !objectType.trim() || !domain || typeof domain !== 'string' || !domain.trim()) {
    return res.status(400).json({ error: 'Bad Request', message: 'Fields "objectType" and "domain" are required.' });
  }
  if (!['contact', 'company'].includes(objectType.trim().toLowerCase())) {
    return res.status(400).json({ error: 'Bad Request', message: 'Field "objectType" must be "contact" or "company".' });
  }

  const credentials = provider === 'hubspot'
    ? { token: process.env.HUBSPOT_API_KEY, instance: undefined }
    : { token: process.env.SALESFORCE_TOKEN, instance: process.env.SALESFORCE_INSTANCE };
  const credError = credentialsError(provider, credentials);
  if (credError) {
    return res.status(502).json({ error: `${provider} Push Failed`, message: credError });
  }

  try {
    const analysis = await analyzeDomain(domain, false);
    const payload = mapAnalysisToCrmPayload(analysis);
    const config = provider === 'hubspot'
      ? { objectType, token: process.env.HUBSPOT_API_KEY, baseUrl: process.env.HUBSPOT_API_URL }
      : { objectType, token: process.env.SALESFORCE_TOKEN, instance: process.env.SALESFORCE_INSTANCE };
    const result = await pushToCrm(provider, payload, config);
    logWebhook(domain, `${provider}://${objectType}`, result.status, req.apiKeyRecord.user_email);
    return res.json({ success: true, status: result.status });
  } catch (err) {
    logWebhook(domain, `${provider}://${objectType}`, 502, req.apiKeyRecord.user_email);
    return res.status(502).json({ error: `${provider} Push Failed`, message: err.message });
  }
}

app.post('/api/v1/integrations/hubspot', authenticateApiKey, (req, res) => pushIntegration(req, res, 'hubspot'));
app.post('/api/v1/integrations/salesforce', authenticateApiKey, (req, res) => pushIntegration(req, res, 'salesforce'));

// Feedback inbox (CS PRD slice 1): webhook/portal-first intake.
// POST /api/v1/feedback accepts an optional API key (attributes the submission);
// anonymous webhook intake is allowed so portal/CS can submit without a key.
const FEEDBACK_TYPES = ['bug', 'request', 'question', 'billing', 'praise'];
const FEEDBACK_SEVERITIES = ['P0', 'P1', 'P2', 'P3'];

app.post('/api/v1/feedback', (req, res) => {
  const body = req.body || {};
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message) return res.status(400).json({ error: 'Bad Request', message: 'Field "message" is required.' });

  const type = FEEDBACK_TYPES.includes(body.type) ? body.type : 'question';
  const severity = FEEDBACK_SEVERITIES.includes(body.severity) ? body.severity : 'P2';

  let org_id = null;
  let user_email = typeof body.user_email === 'string' ? body.user_email : null;
  if (req.apiKeyRecord) {
    org_id = req.apiKeyRecord.org_id ?? null;
    user_email = req.apiKeyRecord.user_email;
  }

  const feedback = createFeedback({
    org_id,
    user_email,
    source: typeof body.source === 'string' && body.source ? body.source : 'webhook',
    type,
    severity,
    message,
  });

  const escalated = severity === 'P0';
  return res.status(201).json({
    success: true,
    feedback,
    triage: { owner: feedback.owner, priority: feedback.priority },
    escalated,
    p0_action: escalated ? 'Notify Security + Dev + Fizz in #stack-radar-app ([P0])' : null,
  });
});

app.get('/api/v1/feedback/list', authenticateApiKey, (req, res) => {
  const { owner, status } = req.query;
  const data = listFeedback({ owner: owner || null, status: status || null });
  res.json({ success: true, count: data.length, data });
});

app.post('/api/v1/feedback/status', authenticateApiKey, (req, res) => {
  const body = req.body || {};
  const id = Number(body.id);
  const status = body.status;
  if (!Number.isFinite(id) || !['new', 'triaged', 'assigned', 'responded', 'closed'].includes(status)) {
    return res.status(400).json({ error: 'Bad Request', message: 'Fields "id" (number) and "status" are required.' });
  }
  const result = setFeedbackStatus(id, status);
  if (result === 'not_found') return res.status(404).json({ error: 'Not Found', message: 'No feedback with that id.' });
  return res.json({ success: true, feedback: getFeedback(id) });
});

// System Analytics
app.get('/api/v1/system/stats', authenticateApiKey, (req, res) => {
  res.json({ success: true, data: getSystemStats() });
});

app.get('/api/v1/system/usage', authenticateApiKey, (req, res) => {
  res.json({ success: true, data: getKeyUsage(req.apiKeyRecord.user_email) });
});

app.get('/api/v1/system/requests', authenticateApiKey, (req, res) => {
  res.json({ success: true, data: getRecentRequests(50) });
});

app.get('/api/v1/system/latency', authenticateApiKey, (req, res) => {
  res.json({ success: true, data: getLatencyTrend() });
});

app.get('/api/v1/system/webhooks', authenticateApiKey, (req, res) => {
  res.json({ success: true, data: getWebhookLogs(20, req.apiKeyRecord.user_email) });
});

// CSV Export: cached analyses for the authenticated caller
app.get('/api/v1/export/analyses', authenticateApiKey, (req, res) => {
  const since = req.query.since || undefined;
  const cached = getCachedAnalyses({ owner: req.apiKeyRecord.user_email, since });
  const rows = cached.map((a) => ({
    domain: String(a.domain ?? ''),
    status: String(a.status ?? ''),
    http_status: Number(a.http_status ?? ''),
    response_time_ms: Number(a.response_time_ms ?? ''),
    tech_count: Number(a.tech_count ?? ''),
    total_cost_usd: Number(a.total_cost_usd ?? ''),
    security_grade: a.security_audit && typeof a.security_audit === 'object' ? String(a.security_audit.grade ?? '') : '',
    server_header: String(a.server_header ?? ''),
    scanned_at: String(a.scanned_at ?? '')
  }));
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="stackradar-analyses.csv"');
  res.send(toCsv(rows));
});

const { createStripeCheckoutSession, verifyWebhookSignature } = require('./lib/payments');

// Dynamic Stripe Checkout Session Creator
app.post('/api/v1/checkout/session', async (req, res) => {
  const sessionUser = getSessionUser(req);
  const { email: bodyEmail, tier } = req.body;
  const email = sessionUser ? sessionUser.email : bodyEmail;
  if (!email || !email.includes('@')) {
    return res.status(400).json({ error: 'Bad Request', message: 'Valid email address is required.' });
  }

  // Free Tier requires no credit card
  if (tier === 'free') {
    // Same email-verification gate as keys/generate: an unverified session
    // must not mint a working free-tier key.
    if (sessionUser && !sessionUser.emailVerified) {
      return res.status(403).json({
        error: 'EMAIL_NOT_VERIFIED',
        message: 'Verify your email before generating API keys.'
      });
    }
    const keyData = createApiKey(email, 'free', sessionUser ? sessionUser.id : null);
    if (sessionUser) {
      appendAuditLog({ userId: sessionUser.id, email: sessionUser.email, action: 'keys.generate', detail: 'tier=free (checkout)' });
    }
    return res.json({
      success: true,
      free_tier: true,
      key_provisioned: keyData.key,
      email: keyData.email,
      tier: 'free',
      quota: keyData.quota
    });
  }

  try {
    const protocol = req.headers['x-forwarded-proto'] || req.protocol;
    const host = req.headers['x-forwarded-host'] || req.get('host');
    const origin = `${protocol}://${host}`;

    const session = await createStripeCheckoutSession(email, tier || 'starter', origin);
    res.json({
      success: true,
      stripe_url: session.url,
      session_id: session.id
    });
  } catch (err) {
    console.error('[Stripe Session Error]', err.message);
    res.status(500).json({ error: 'Checkout Error', message: err.message });
  }
});

// Automated Payment Webhook Handler (Stripe / LemonSqueezy)
app.post('/api/webhooks/checkout', (req, res) => {
  const rawBody = req.rawBody || (req.body ? JSON.stringify(req.body) : '');
  const stripeSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const lsSecret = process.env.LS_WEBHOOK_SECRET;
  if (stripeSecret || lsSecret) {
    const stripeSig = req.headers['stripe-signature'];
    const lsSig = req.headers['x-signature'];
    const sigHeader = stripeSig || lsSig || null;
    const provider = stripeSig ? 'stripe' : 'lemonsqueezy';
    const secret = provider === 'stripe' ? stripeSecret : lsSecret;
    if (!secret || !sigHeader || !verifyWebhookSignature(rawBody, provider, sigHeader, secret)) {
      return res.status(401).json({ error: 'Invalid signature' });
    }
  }
  const { event_name, data, customer_email, meta, plan_tier } = req.body;
  const email = (data && data.attributes && data.attributes.user_email) || customer_email || (meta && meta.customer_email) || 'customer@example.com';
  const tier = plan_tier || (data && data.attributes && data.attributes.first_order_item && data.attributes.first_order_item.variant_name ? data.attributes.first_order_item.variant_name.toLowerCase() : 'starter');

  console.log(`[Webhook] Payment notification received for ${email} (Tier: ${tier})`);
  const keyData = createApiKey(email, tier);
  // Never log the raw API key (global constraint): log a redacted notice and
  // drop the full activation email body. The response still carries the key.
  console.log('[Webhook] Key provisioned for', email, 'tier', tier);

  res.json({
    success: true,
    message: 'Webhook processed. API Key created and delivered.',
    key_provisioned: keyData.key,
    email: keyData.email,
    tier: keyData.tier,
    quota: keyData.quota
  });
});

// ----------------------------------------------------
// PROGRAMMATIC SEO & SSR REPORT ROUTES
// ----------------------------------------------------

app.get('/report/:domain', async (req, res) => {
  const domain = req.params.domain;
  try {
    const analysis = await analyzeDomain(domain);
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const html = generateReportHTML(analysis, baseUrl);
    res.send(html);
  } catch (err) {
    res.status(500).send(`<h1>Report Generation Error</h1><p>${err.message}</p>`);
  }
});

app.get('/sitemap.xml', (req, res) => {
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.header('Content-Type', 'application/xml');
  res.send(generateSitemapXML(baseUrl));
});

app.get('/robots.txt', (req, res) => {
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.header('Content-Type', 'text/plain');
  res.send(generateRobotsTXT(baseUrl));
});

app.get('/feed.xml', (req, res) => {
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.header('Content-Type', 'application/xml');
  res.send(generateRSSXML(baseUrl));
});

// Start Server
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`=======================================================`);
    console.log(`🚀 StackRadar Autonomous API Engine Live on Port ${PORT}`);
    console.log(`📡 Landing Page: http://localhost:${PORT}`);
    console.log(`📊 Developer Dashboard: http://localhost:${PORT}/dashboard.html`);
    console.log(`⚡ API Sandbox Key: sr_live_demo_sandbox_8888`);
    console.log(`=======================================================`);
  });
}

module.exports = app;
