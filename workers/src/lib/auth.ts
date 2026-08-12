import {
  getUserBySessionTokenHash,
  deleteSession,
  storeVerificationToken,
  storePasswordResetToken,
  getPasswordResetRow,
  deletePasswordResetRow,
  deleteUserSessions,
  setUserPassword,
  type Env,
} from "./db";

export interface SessionUser {
  id: number;
  email: string;
  name: string | null;
  tokenHash: string;
  /** The session's active org id (from `sessions.org_id`), or null. */
  orgId: number | null;
  /** Whether the account's email has been verified (fresh signups are not). */
  emailVerified: boolean;
}

export const SESSION_COOKIE = "sr_session";
export const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
export const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_KEY_BYTES = 32;
const enc = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" },
    keyMaterial,
    PBKDF2_KEY_BYTES * 8,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await deriveKey(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2:${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== `pbkdf2:${PBKDF2_ITERATIONS}`) return false;
  const [, saltHex, hashHex] = parts;
  const derived = await deriveKey(password, fromHex(saltHex), PBKDF2_ITERATIONS);
  return timingSafeEqual(derived, fromHex(hashHex));
}

export function newSessionToken(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

/** Constant-time string comparison (WebCrypto has no timingSafeEqual). */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(input));
  return toHex(new Uint8Array(digest));
}

export interface VerificationToken {
  token: string;
  tokenHash: string;
  expiresAt: string;
}

/**
 * Mint and persist an email-verification token (32-byte hex, SHA-256 hash at
 * rest, 24h expiry). The raw token is returned to the caller ONCE for delivery
 * to the user's inbox; only the hash is stored.
 */
export async function createVerificationToken(env: Env, userId: number): Promise<VerificationToken> {
  const token = newSessionToken();
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS).toISOString();
  await storeVerificationToken(env, userId, tokenHash, expiresAt);
  return { token, tokenHash, expiresAt };
}

/**
 * Mint and persist a password-reset token (32-byte hex, SHA-256 hash at rest,
 * 1-hour expiry). The raw token is returned to the caller ONCE for delivery to
 * the user's inbox; only the hash is stored.
 */
export async function createPasswordResetToken(env: Env, userId: number): Promise<VerificationToken> {
  const token = newSessionToken();
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS).toISOString();
  await storePasswordResetToken(env, userId, tokenHash, expiresAt);
  return { token, tokenHash, expiresAt };
}

/**
 * Consume a password-reset token and set a new password. Returns "ok" after
 * validating the token, re-hashing the password, updating the user, deleting
 * the token row, and revoking every session; "invalid" for an unknown token;
 * "expired" when the token exists but its deadline has passed (row cleaned up).
 */
export async function resetPassword(env: Env, token: string, newPassword: string): Promise<"ok" | "invalid" | "expired"> {
  if (!token) return "invalid";
  const tokenHash = await sha256Hex(token);
  const row = await getPasswordResetRow(env, tokenHash);
  if (!row) return "invalid";
  if (new Date(row.expires_at) < new Date()) {
    await deletePasswordResetRow(env, row.id);
    return "expired";
  }
  const passwordHash = await hashPassword(newPassword);
  await setUserPassword(env, row.user_id, passwordHash);
  await deleteUserSessions(env, row.user_id);
  await deletePasswordResetRow(env, row.id);
  return "ok";
}

export function setSessionCookie(response: Response, token: string, secure = false): void {
  response.headers.set(
    "Set-Cookie",
    `${SESSION_COOKIE}=${token}; HttpOnly; Path=/; Max-Age=${SESSION_DAYS * 24 * 60 * 60}; SameSite=Lax${secure ? "; Secure" : ""}`,
  );
}

export function clearSessionCookie(response: Response, secure = false): void {
  response.headers.set(
    "Set-Cookie",
    `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure ? "; Secure" : ""}`,
  );
}

export function sessionExpiryDate(): string {
  return new Date(Date.now() + SESSION_MS).toISOString();
}

export async function getSessionUser(request: Request, env: Env): Promise<SessionUser | null> {
  const cookieHeader = request.headers.get("cookie");
  const token = parseCookie(cookieHeader, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await getUserBySessionTokenHash(env, tokenHash);
  if (!row) return null;
  if (new Date(row.expires_at) < new Date()) {
    await deleteSession(env, tokenHash);
    return null;
  }
  return { id: row.user_id, email: row.email, name: row.name, tokenHash, orgId: row.org_id ?? null, emailVerified: row.email_verified === 1 };
}

export function parseCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return part.slice(idx + 1).trim();
    }
  }
  return null;
}
