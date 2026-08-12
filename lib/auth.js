const crypto = require('crypto');
const {
  createSession,
  deleteSession,
  getUserBySessionTokenHash,
  storeVerificationToken
} = require('./db');

const SESSION_COOKIE = 'sr_session';
const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const SCRYPT_N = 16384;

// Stored format: `scrypt:<N>$<saltHex>$<hashHex>` (salt 16 bytes, key 32 bytes).
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return `scrypt:${SCRYPT_N}$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== `scrypt:${SCRYPT_N}`) return false;
  const [, salt, hash] = parts;
  let derived;
  try {
    derived = crypto.scryptSync(password, salt, 32);
  } catch (e) {
    return false;
  }
  const expected = Buffer.from(hash, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

function newSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function sessionExpiryDate() {
  return new Date(Date.now() + SESSION_MS).toISOString();
}

function setSessionCookie(res, token, secure = false) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; HttpOnly; Path=/; Max-Age=${SESSION_DAYS * 24 * 60 * 60}; SameSite=Lax${secure ? '; Secure' : ''}`);
}

function clearSessionCookie(res, secure = false) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure ? '; Secure' : ''}`);
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

function getSessionUser(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const tokenHash = sha256Hex(token);
  const row = getUserBySessionTokenHash(tokenHash);
  if (!row) return null;
  if (new Date(row.expires_at) < new Date()) {
    deleteSession(tokenHash);
    return null;
  }
  return { id: row.user_id, email: row.email, name: row.name, tokenHash };
}

function newUserSession(userId) {
  const token = newSessionToken();
  const tokenHash = sha256Hex(token);
  createSession(tokenHash, userId, sessionExpiryDate());
  return token;
}

/**
 * Mint and persist an email-verification token (32-byte hex, SHA-256 hash at
 * rest, 24h expiry). The raw token is returned to the caller ONCE for delivery
 * to the user's inbox; only the hash is stored.
 */
function createVerificationToken(userId) {
  const token = newSessionToken();
  const tokenHash = sha256Hex(token);
  const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS).toISOString();
  storeVerificationToken(userId, tokenHash, expiresAt);
  return { token, tokenHash, expiresAt };
}

module.exports = {
  SESSION_COOKIE,
  VERIFICATION_TTL_MS,
  hashPassword,
  verifyPassword,
  newSessionToken,
  sha256Hex,
  constantTimeEqual,
  sessionExpiryDate,
  setSessionCookie,
  clearSessionCookie,
  parseCookies,
  getSessionUser,
  newUserSession,
  createVerificationToken
};
