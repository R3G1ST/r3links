import { constantTimeEqual, hmacSha256 } from "./utils";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface SessionToken {
  token: string;
  expiresAt: number;
}

/**
 * Токен без состояния: v1.<expiresAt>.<authVersion>.<hmac>.
 * HMAC считается от ADMIN_KEY, поэтому ротация ключа инвалидирует сессии.
 */
export async function createSessionToken(
  secret: string,
  version: number,
  ttlMs = SESSION_TTL_MS,
): Promise<SessionToken> {
  const expiresAt = Date.now() + ttlMs;
  const payload = `v1.${expiresAt}.${version}`;
  const signature = await hmacSha256(secret, payload);
  return { token: `${payload}.${signature}`, expiresAt };
}

export async function verifySessionToken(
  token: string | undefined,
  secret: string,
  version: number,
): Promise<boolean> {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return false;

  const expiresAt = Number(parts[1]);
  const tokenVersion = Number(parts[2]);
  const signature = parts[3]!;
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now() || tokenVersion !== version) {
    return false;
  }

  const expected = await hmacSha256(secret, `v1.${expiresAt}.${tokenVersion}`);
  return constantTimeEqual(signature, expected);
}
