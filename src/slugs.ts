import { randomBytes } from "./utils";

/** Слаги, занятые служебными маршрутами. */
export const RESERVED_SLUGS = new Set([
  "admin",
  "api",
  "health",
  "s",
  "qr",
  "assets",
  "static",
  "favicon.ico",
  "favicon.svg",
  "robots.txt",
  "sitemap.xml",
  "cdn-cgi",
  "well-known",
  "login",
  "logout",
  "_worker",
]);

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,30}[a-z0-9]$/;
const ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";

export function normalizeSlug(value: string): string {
  return value.trim().toLowerCase();
}

/** Возвращает текст ошибки или null, если слаг корректен. */
export function validateSlug(value: string): string | null {
  const slug = normalizeSlug(value);
  if (slug.length < 3) return "Слаг должен содержать минимум 3 символа";
  if (slug.length > 32) return "Слаг должен содержать не более 32 символов";
  if (!SLUG_RE.test(slug)) {
    return "Разрешены латинские буквы, цифры, дефис и подчёркивание; начинать и заканчивать нужно буквой или цифрой";
  }
  if (RESERVED_SLUGS.has(slug)) return "Этот слаг зарезервирован";
  return null;
}

export function generateSlug(length = 7): string {
  const bytes = randomBytes(length);
  let result = "";
  for (const byte of bytes) result += ALPHABET[byte % ALPHABET.length];
  return result;
}
