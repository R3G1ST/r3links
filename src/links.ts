import type { Env, LinkRow, LinkStatus, LinkView } from "./types";
import { booleanFromDb, clientIp, dateKey, hmacSha256, iso, truncate } from "./utils";

export function resolveBase(requestUrl: string, configured: string | undefined): string {
  const parsed = new URL(requestUrl);
  if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "::1") {
    return parsed.origin;
  }
  const value = (configured ?? "").trim();
  if (value) return value.replace(/\/+$/, "");
  return parsed.origin;
}

export function linkStatus(link: LinkRow, now = Date.now()): LinkStatus {
  if (!link.active) return "disabled";
  if (link.expires_at !== null && link.expires_at <= now) return "expired";
  if (link.max_clicks !== null && link.clicks >= link.max_clicks) return "limit";
  return "active";
}

export function toLinkView(link: LinkRow, base: string): LinkView {
  return {
    id: link.id,
    slug: link.slug,
    url: link.url,
    shortUrl: `${base}/${link.slug}`,
    note: link.note,
    status: linkStatus(link),
    active: booleanFromDb(link.active),
    hasPassword: Boolean(link.password_hash),
    clicks: link.clicks,
    maxClicks: link.max_clicks,
    expiresAt: iso(link.expires_at),
    createdAt: iso(link.created_at) ?? "",
    updatedAt: iso(link.updated_at) ?? "",
    source: link.source || "admin",
  };
}

export async function getLinkBySlug(db: D1Database, slug: string): Promise<LinkRow | null> {
  return db.prepare("SELECT * FROM links WHERE slug = ?").bind(slug).first<LinkRow>();
}

export async function getLinkById(db: D1Database, id: string): Promise<LinkRow | null> {
  return db.prepare("SELECT * FROM links WHERE id = ?").bind(id).first<LinkRow>();
}

export async function recordClick(env: Env, request: Request, link: LinkRow): Promise<void> {
  const ts = Date.now();
  const ip = clientIp(request);
  const secret = env.IP_HASH_SECRET || "r3links";
  const ipHash = ip ? await hmacSha256(secret, `${ip}|${dateKey(ts)}`) : null;
  const cf = (request as Request & { cf?: { country?: string } }).cf;
  const country = cf?.country ? truncate(cf.country, 8) : null;
  const referer = truncate(request.headers.get("Referer") ?? "", 500) || null;
  const ua = truncate(request.headers.get("User-Agent") ?? "", 300) || null;

  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO clicks (link_id, ts, country, referer, ua, ip_hash) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(link.id, ts, country, referer, ua, ipHash),
    env.DB.prepare(
      "UPDATE links SET clicks = clicks + 1 WHERE id = ? AND (max_clicks IS NULL OR clicks < max_clicks)",
    ).bind(link.id),
  ]);
}

export interface ValidationResult {
  url?: string;
  error?: string;
}

export function validateTargetUrl(raw: unknown, base: string): ValidationResult {
  if (typeof raw !== "string" || !raw.trim()) return { error: "Укажите URL" };
  const value = raw.trim();
  if (value.length > 2048) return { error: "URL слишком длинный (максимум 2048 символов)" };
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { error: "Некорректный URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { error: "Разрешены только ссылки http:// и https://" };
  }
  try {
    if (parsed.host === new URL(base).host) {
      return { error: "Нельзя сокращать ссылку на сам сократитель" };
    }
  } catch {
    /* base может быть относительным — проверку пропускаем */
  }
  return { url: parsed.toString() };
}

export function parseExpiry(value: unknown): { expiresAt?: number | null; error?: string } {
  if (value === null || value === undefined || value === "") return { expiresAt: null };
  let ms: number;
  if (typeof value === "number") {
    ms = value;
  } else if (typeof value === "string") {
    ms = Date.parse(value);
  } else {
    return { error: "Некорректная дата истечения" };
  }
  if (!Number.isFinite(ms)) return { error: "Некорректная дата истечения" };
  if (ms < 0 || ms > 8_640_000_000_000_000) return { error: "Дата истечения вне допустимого диапазона" };
  return { expiresAt: Math.trunc(ms) };
}

export function parseMaxClicks(value: unknown): { maxClicks?: number | null; error?: string } {
  if (value === null || value === undefined || value === "") return { maxClicks: null };
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 1) {
    return { error: "Лимит переходов должен быть целым числом больше нуля" };
  }
  if (parsed > 1_000_000) return { error: "Лимит переходов слишком большой (максимум 1 000 000)" };
  return { maxClicks: parsed };
}

export function parseNote(value: unknown): { note?: string; error?: string } {
  if (value === null || value === undefined) return { note: "" };
  if (typeof value !== "string") return { error: "Заметка должна быть строкой" };
  const note = value.trim();
  if (note.length > 200) return { error: "Заметка слишком длинная (максимум 200 символов)" };
  return { note };
}

export function parsePassword(value: unknown): { password?: string | null; error?: string } {
  if (value === null || value === undefined) return { password: null };
  if (typeof value !== "string") return { error: "Пароль должен быть строкой" };
  if (value.length === 0) return { password: null };
  if (value.length > 128) return { error: "Пароль слишком длинный (максимум 128 символов)" };
  return { password: value };
}
