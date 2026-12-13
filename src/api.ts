import { Hono } from "hono";
import { renderSVG } from "uqr";
import { requireAdmin } from "./auth";
import { badRequest as bad, readJson } from "./http";
import {
  getLinkById,
  getLinkBySlug,
  parseExpiry,
  parseMaxClicks,
  parseNote,
  parsePassword,
  resolveBase,
  toLinkView,
  validateTargetUrl,
} from "./links";
import { hashPassword } from "./passwords";
import { createSessionToken } from "./session";
import { getAuthSettings, updateAuthSettings } from "./settings";
import { generateSlug, normalizeSlug, validateSlug } from "./slugs";
import type { Env, LinkRow, LinkSummary } from "./types";
import { clampInt, iso } from "./utils";

export const api = new Hono<{ Bindings: Env }>();

api.use("*", requireAdmin);

async function scalar(
  db: D1Database,
  sql: string,
  ...params: unknown[]
): Promise<number> {
  const row = await db
    .prepare(sql)
    .bind(...params)
    .first<{ c: number }>();
  return Number(row?.c ?? 0);
}

export async function overallStats(db: D1Database): Promise<LinkSummary> {
  const now = Date.now();
  const today = Date.UTC(
    new Date(now).getUTCFullYear(),
    new Date(now).getUTCMonth(),
    new Date(now).getUTCDate(),
  );
  const [links, active, clicks, clicksToday, clicks7d, clicks30d] = await Promise.all([
    scalar(db, "SELECT COUNT(*) AS c FROM links"),
    scalar(
      db,
      "SELECT COUNT(*) AS c FROM links WHERE active = 1 AND (expires_at IS NULL OR expires_at > ?) AND (max_clicks IS NULL OR clicks < max_clicks)",
      now,
    ),
    scalar(db, "SELECT COALESCE(SUM(clicks), 0) AS c FROM links"),
    scalar(db, "SELECT COUNT(*) AS c FROM clicks WHERE ts >= ?", today),
    scalar(db, "SELECT COUNT(*) AS c FROM clicks WHERE ts >= ?", now - 7 * 86400000),
    scalar(db, "SELECT COUNT(*) AS c FROM clicks WHERE ts >= ?", now - 30 * 86400000),
  ]);
  return { links, active, clicks, clicksToday, clicks7d, clicks30d };
}

api.get("/stats", async (c) => {
  return c.json(await overallStats(c.env.DB));
});

api.get("/settings/auth", async (c) => {
  const settings = await getAuthSettings(c.env.DB);
  c.header("Cache-Control", "no-store");
  return c.json({
    mode: settings.mode,
    hasPassword: Boolean(settings.passwordHash),
    passwordUpdatedAt: iso(settings.passwordUpdatedAt),
    version: settings.version,
  });
});

api.patch("/settings/auth", async (c) => {
  const body = await readJson(c);
  if (!body) return bad(c, "Тело запроса должно быть JSON-объектом");

  const mode = body.mode;
  if (mode !== "key" && mode !== "password" && mode !== "open") {
    return bad(c, "Некорректный режим доступа", "mode");
  }

  const current = await getAuthSettings(c.env.DB);
  let passwordHash = current.passwordHash;
  let passwordUpdatedAt = current.passwordUpdatedAt;

  if ("password" in body) {
    if (body.password !== null && typeof body.password !== "string") {
      return bad(c, "Пароль должен быть строкой", "password");
    }
    if (typeof body.password === "string" && body.password.length > 0) {
      if (body.password.length < 8) {
        return bad(c, "Пароль должен содержать минимум 8 символов", "password");
      }
      if (body.password.length > 128) {
        return bad(c, "Пароль слишком длинный (максимум 128 символов)", "password");
      }
      passwordHash = await hashPassword(body.password);
      passwordUpdatedAt = Date.now();
    }
  }

  if (mode === "password" && !passwordHash) {
    return bad(c, "Задайте пароль для входа", "password");
  }

  const updated = await updateAuthSettings(c.env.DB, {
    mode,
    passwordHash,
    passwordUpdatedAt,
  });

  let token: string | null = null;
  let expiresAt: string | null = null;
  if (mode === "password") {
    const session = await createSessionToken(c.env.ADMIN_KEY, updated.version);
    token = session.token;
    expiresAt = iso(session.expiresAt);
  }

  c.header("Cache-Control", "no-store");
  return c.json({
    mode: updated.mode,
    hasPassword: Boolean(updated.passwordHash),
    passwordUpdatedAt: iso(updated.passwordUpdatedAt),
    version: updated.version,
    token,
    expiresAt,
  });
});

api.get("/links", async (c) => {
  const db = c.env.DB;
  const base = resolveBase(c.req.url, c.env.PUBLIC_BASE);
  const limit = clampInt(c.req.query("limit"), 1, 100, 30);
  const offset = clampInt(c.req.query("offset"), 0, 1_000_000, 0);
  const q = (c.req.query("q") ?? "").trim();
  const status = (c.req.query("status") ?? "").trim();
  const now = Date.now();

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (q) {
    clauses.push("(slug LIKE ? OR url LIKE ? OR note LIKE ?)");
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  if (status === "active") {
    clauses.push(
      "active = 1 AND (expires_at IS NULL OR expires_at > ?) AND (max_clicks IS NULL OR clicks < max_clicks)",
    );
    params.push(now);
  } else if (status === "disabled") {
    clauses.push("active = 0");
  } else if (status === "expired") {
    clauses.push(
      "active = 1 AND ((expires_at IS NOT NULL AND expires_at <= ?) OR (max_clicks IS NOT NULL AND clicks >= max_clicks))",
    );
    params.push(now);
  }

  const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
  const [rows, count] = await db.batch([
    db
      .prepare(`SELECT * FROM links${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .bind(...params, limit, offset),
    db.prepare(`SELECT COUNT(*) AS c FROM links${where}`).bind(...params),
  ]);

  const total = Number((count?.results?.[0] as { c?: number } | undefined)?.c ?? 0);
  const items = ((rows?.results ?? []) as unknown as LinkRow[]).map((row) =>
    toLinkView(row, base),
  );
  return c.json({ items, total, limit, offset });
});

api.post("/links", async (c) => {
  const db = c.env.DB;
  const base = resolveBase(c.req.url, c.env.PUBLIC_BASE);
  const body = await readJson(c);
  if (!body) return bad(c, "Тело запроса должно быть JSON-объектом");

  const target = validateTargetUrl(body.url, base);
  if (target.error) return bad(c, target.error, "url");

  const note = parseNote(body.note);
  if (note.error) return bad(c, note.error, "note");

  const maxClicks = parseMaxClicks(body.maxClicks);
  if (maxClicks.error) return bad(c, maxClicks.error, "maxClicks");

  const expiry = parseExpiry(body.expiresAt);
  if (expiry.error) return bad(c, expiry.error, "expiresAt");
  if (expiry.expiresAt !== null && expiry.expiresAt !== undefined && expiry.expiresAt <= Date.now()) {
    return bad(c, "Дата истечения должна быть в будущем", "expiresAt");
  }

  const password = parsePassword(body.password);
  if (password.error) return bad(c, password.error, "password");

  let slug = "";
  if ("slug" in body && body.slug !== null && body.slug !== undefined && typeof body.slug !== "string") {
    return bad(c, "Слаг должен быть строкой", "slug");
  }
  const customSlug = typeof body.slug === "string" ? normalizeSlug(body.slug) : "";
  if (customSlug) {
    const slugError = validateSlug(customSlug);
    if (slugError) return bad(c, slugError, "slug");
    slug = customSlug;
    if (await getLinkBySlug(db, slug)) {
      return c.json({ error: "conflict", message: "Такой слаг уже занят", field: "slug" }, 409);
    }
  } else {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      slug = generateSlug();
      if (!(await getLinkBySlug(db, slug))) break;
      slug = "";
    }
    if (!slug) return c.json({ error: "internal", message: "Не удалось подобрать слаг" }, 500);
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  const passwordHash = password.password ? await hashPassword(password.password) : null;

  try {
    await db
      .prepare(
        `INSERT INTO links
          (id, slug, url, note, password_hash, expires_at, max_clicks, clicks, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`,
      )
      .bind(
        id,
        slug,
        target.url,
        note.note ?? "",
        passwordHash,
        expiry.expiresAt ?? null,
        maxClicks.maxClicks ?? null,
        now,
        now,
      )
      .run();
  } catch (error) {
    if (String(error).includes("UNIQUE")) {
      return c.json({ error: "conflict", message: "Такой слаг уже занят", field: "slug" }, 409);
    }
    throw error;
  }

  const link: LinkRow = {
    id,
    slug,
    url: target.url!,
    note: note.note ?? "",
    password_hash: passwordHash,
    expires_at: expiry.expiresAt ?? null,
    max_clicks: maxClicks.maxClicks ?? null,
    clicks: 0,
    active: 1,
    created_at: now,
    updated_at: now,
    source: "admin",
  };
  return c.json(toLinkView(link, base), 201);
});

api.get("/links/:id", async (c) => {
  const link = await getLinkById(c.env.DB, c.req.param("id"));
  if (!link) return c.json({ error: "not_found", message: "Ссылка не найдена" }, 404);
  const base = resolveBase(c.req.url, c.env.PUBLIC_BASE);
  return c.json(toLinkView(link, base));
});

api.patch("/links/:id", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const link = await getLinkById(db, id);
  if (!link) return c.json({ error: "not_found", message: "Ссылка не найдена" }, 404);

  const body = await readJson(c);
  if (!body) return bad(c, "Тело запроса должно быть JSON-объектом");

  const base = resolveBase(c.req.url, c.env.PUBLIC_BASE);
  const updates: string[] = [];
  const values: unknown[] = [];

  if ("url" in body) {
    const target = validateTargetUrl(body.url, base);
    if (target.error) return bad(c, target.error, "url");
    updates.push("url = ?");
    values.push(target.url);
  }

  if ("slug" in body) {
    if (typeof body.slug !== "string" || !body.slug.trim()) {
      return bad(c, "Укажите слаг", "slug");
    }
    const slug = normalizeSlug(body.slug);
    const slugError = validateSlug(slug);
    if (slugError) return bad(c, slugError, "slug");
    const existing = await getLinkBySlug(db, slug);
    if (existing && existing.id !== id) {
      return c.json({ error: "conflict", message: "Такой слаг уже занят", field: "slug" }, 409);
    }
    updates.push("slug = ?");
    values.push(slug);
  }

  if ("note" in body) {
    const note = parseNote(body.note);
    if (note.error) return bad(c, note.error, "note");
    updates.push("note = ?");
    values.push(note.note ?? "");
  }

  if ("expiresAt" in body) {
    const expiry = parseExpiry(body.expiresAt);
    if (expiry.error) return bad(c, expiry.error, "expiresAt");
    updates.push("expires_at = ?");
    values.push(expiry.expiresAt ?? null);
  }

  if ("maxClicks" in body) {
    const maxClicks = parseMaxClicks(body.maxClicks);
    if (maxClicks.error) return bad(c, maxClicks.error, "maxClicks");
    updates.push("max_clicks = ?");
    values.push(maxClicks.maxClicks ?? null);
  }

  if ("password" in body) {
    const password = parsePassword(body.password);
    if (password.error) return bad(c, password.error, "password");
    updates.push("password_hash = ?");
    values.push(password.password ? await hashPassword(password.password) : null);
  }

  if ("active" in body) {
    if (typeof body.active !== "boolean") return bad(c, "Поле active должно быть boolean", "active");
    updates.push("active = ?");
    values.push(body.active ? 1 : 0);
  }

  if (!updates.length) return bad(c, "Нет полей для обновления");

  updates.push("updated_at = ?");
  values.push(Date.now());
  values.push(id);
  await db.prepare(`UPDATE links SET ${updates.join(", ")} WHERE id = ?`).bind(...values).run();

  const updated = await getLinkById(db, id);
  return c.json(toLinkView(updated!, base));
});

api.delete("/links/:id", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const link = await getLinkById(db, id);
  if (!link) return c.json({ error: "not_found", message: "Ссылка не найдена" }, 404);
  await db.batch([
    db.prepare("DELETE FROM clicks WHERE link_id = ?").bind(id),
    db.prepare("DELETE FROM links WHERE id = ?").bind(id),
  ]);
  return c.body(null, 204);
});

api.get("/links/:id/clicks", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const link = await getLinkById(db, id);
  if (!link) return c.json({ error: "not_found", message: "Ссылка не найдена" }, 404);

  const limit = clampInt(c.req.query("limit"), 1, 200, 50);
  const now = Date.now();
  const today = Date.UTC(
    new Date(now).getUTCFullYear(),
    new Date(now).getUTCMonth(),
    new Date(now).getUTCDate(),
  );

  const [
    total,
    unique,
    todayClicks,
    weekClicks,
    monthClicks,
    countriesResult,
    referersResult,
    recentResult,
  ] = await Promise.all([
    scalar(db, "SELECT COUNT(*) AS c FROM clicks WHERE link_id = ?", id),
    scalar(db, "SELECT COUNT(DISTINCT ip_hash) AS c FROM clicks WHERE link_id = ?", id),
    scalar(db, "SELECT COUNT(*) AS c FROM clicks WHERE link_id = ? AND ts >= ?", id, today),
    scalar(db, "SELECT COUNT(*) AS c FROM clicks WHERE link_id = ? AND ts >= ?", id, now - 7 * 86400000),
    scalar(db, "SELECT COUNT(*) AS c FROM clicks WHERE link_id = ? AND ts >= ?", id, now - 30 * 86400000),
    db
      .prepare(
        "SELECT COALESCE(country, '—') AS country, COUNT(*) AS clicks FROM clicks WHERE link_id = ? GROUP BY country ORDER BY clicks DESC LIMIT 8",
      )
      .bind(id)
      .all<{ country: string; clicks: number }>(),
    db
      .prepare(
        "SELECT COALESCE(NULLIF(referer, ''), 'прямой заход') AS referer, COUNT(*) AS clicks FROM clicks WHERE link_id = ? GROUP BY referer ORDER BY clicks DESC LIMIT 8",
      )
      .bind(id)
      .all<{ referer: string; clicks: number }>(),
    db
      .prepare(
        "SELECT ts, country, referer, ua, ip_hash FROM clicks WHERE link_id = ? ORDER BY ts DESC LIMIT ?",
      )
      .bind(id, limit)
      .all<{
        ts: number;
        country: string | null;
        referer: string | null;
        ua: string | null;
        ip_hash: string | null;
      }>(),
  ]);

  return c.json({
    summary: {
      total,
      unique,
      today: todayClicks,
      week: weekClicks,
      month: monthClicks,
      countries: countriesResult.results ?? [],
      referers: referersResult.results ?? [],
    },
    clicks: (recentResult.results ?? []).map((row) => ({
      ts: row.ts,
      at: iso(row.ts),
      country: row.country,
      referer: row.referer,
      ua: row.ua,
      visitor: row.ip_hash ? row.ip_hash.slice(0, 8) : null,
    })),
  });
});

api.get("/links/:id/qr.svg", async (c) => {
  const link = await getLinkById(c.env.DB, c.req.param("id"));
  if (!link) return c.json({ error: "not_found", message: "Ссылка не найдена" }, 404);
  const base = resolveBase(c.req.url, c.env.PUBLIC_BASE);
  const shortUrl = `${base}/${link.slug}`;
  const svg = renderSVG(shortUrl, {
    ecc: "M",
    border: 2,
    pixelSize: 8,
    blackColor: "#0b0f14",
    whiteColor: "#ffffff",
  });
  return c.body(svg, 200, {
    "Content-Type": "image/svg+xml; charset=utf-8",
    "Content-Disposition": `inline; filename="${link.slug}.svg"`,
    "Cache-Control": "no-store",
  });
});


