import { b64urlDecode, b64urlEncode, constantTimeEqual, hmacSha256, randomBytes } from "./utils";

const ITERATIONS = 10_000;
const encoder = new TextEncoder();

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    key,
    256,
  );
  return new Uint8Array(bits);
}

/**
 * Формат: pbkdf2$<iterations>$<salt>$<hash>.
 * 10 000 итераций выбраны, чтобы укладываться в CPU-лимит бесплатного тарифа Workers.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, ITERATIONS);
  return `pbkdf2$${ITERATIONS}$${b64urlEncode(salt)}$${b64urlEncode(hash)}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 1) return false;
  try {
    const salt = b64urlDecode(parts[2]!);
    const expected = parts[3]!;
    const actual = b64urlEncode(await derive(password, salt, iterations));
    return constantTimeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function unlockCookieName(slug: string): string {
  return `r3u_${slug}`;
}

export async function createUnlockToken(
  slug: string,
  secret: string,
  ttlSeconds = 3600,
): Promise<{ value: string; maxAge: number }> {
  const expires = Date.now() + ttlSeconds * 1000;
  const signature = await hmacSha256(secret, `${slug}.${expires}`);
  return { value: `${expires}.${signature}`, maxAge: ttlSeconds };
}

export async function verifyUnlockToken(
  token: string | undefined,
  slug: string,
  secret: string,
): Promise<boolean> {
  if (!token) return false;
  const separator = token.indexOf(".");
  if (separator < 1) return false;
  const expiresRaw = token.slice(0, separator);
  const signature = token.slice(separator + 1);
  const expires = Number(expiresRaw);
  if (!Number.isFinite(expires) || expires < Date.now()) return false;
  const expected = await hmacSha256(secret, `${slug}.${expires}`);
  return constantTimeEqual(signature, expected);
}
