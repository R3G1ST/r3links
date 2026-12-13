import { Hono } from "hono";
import { renderSVG } from "uqr";
import { badRequest, readJson } from "./http";
import { getLinkBySlug, linkStatus, resolveBase, validateTargetUrl } from "./links";
import { generateSlug, normalizeSlug } from "./slugs";
import type { Env } from "./types";
import { clampInt, clientIp, dateKey, hmacSha256, iso } from "./utils";

export const publicApi = new Hono<{ Bindings: Env }>();

async function verifyTurnstile(
  c: { env: Env; req: { raw: Request } },
  token: unknown,
): Promise<boolean> {
  const secret = c.env.TURNSTILE_SECRET;
  if (!secret) return true; // Turnstile не настроен — остаются лимиты и honeypot
  if (typeof token !== "string" || !token) return false;

  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  const ip = clientIp(c.req.raw);
  if (ip) form.append("remoteip", ip);

  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form,
    });
    const data = (await response.json()) as { success?: boolean };
    return data.success === true;
  } catch (error) {
    console.error("turnstile verification failed", error);
    return false;
  }
}

function countFrom(result: D1Result<unknown> | undefined): number {
  const row = result?.results?.[0] as { c?: number } | undefined;
  return Number(row?.c ?? 0);
}

publicApi.post("/public/links", async (c) => {
  const body = await readJson(c);
  if (!body) return badRequest(c, "Тело запроса должно быть JSON-объектом");

  if (typeof body.company === "string" && body.company.trim()) {
    return badRequest(c, "Не удалось создать ссылку");
  }

  const db = c.env.DB;
  const publicBase = resolveBase(c.req.url, c.env.PUBLIC_BASE);
  const target = validateTargetUrl(body.url, publicBase);
  if (target.error) return badRequest(c, target.error, "url");

  try {
    if (c.env.ADMIN_HOST && new URL(target.url!).host === c.env.ADMIN_HOST) {
      return badRequest(c, "Нельзя сокращать ссылку на админку");
    }
  } catch {
    /* target проверен выше */
  }

  if (!(await verifyTurnstile(c, body.turnstileToken))) {
    return c.json(
      { error: "captcha_failed", message: "Подтвердите, что вы не робот" },
      400,
    );
  }

  const now = Date.now();
  const secret = c.env.IP_HASH_SECRET || "r3links";
  const ipHash = await hmacSha256(secret, `${clientIp(c.req.raw) || "unknown"}|${dateKey(now)}`);
  const hourLimit = clampInt(c.env.PUBLIC_RATE_PER_HOUR, 1, 1000, 10);
  const dayLimit = clampInt(c.env.PUBLIC_RATE_PER_DAY, 1, 10000, 30);

  const [hourResult, dayResult] = await db.batch([
    db
      .prepare("SELECT COUNT(*) AS c FROM public_rate WHERE ip_hash = ? AND ts >= ?")
      .bind(ipHash, now - 60 * 60 * 1000),
    db
      .prepare("SELECT COUNT(*) AS c FROM public_rate WHERE ip_hash = ? AND ts >= ?")
      .bind(ipHash, now - 24 * 60 * 60 * 1000),
  ]);

  if (countFrom(hourResult) >= hourLimit || countFrom(dayResult) >= dayLimit) {
    c.header("Retry-After", "3600");
    return c.json(
      {
        error: "rate_limited",
        message: "Слишком много ссылок. Попробуйте позже.",
      },
      429,
    );
  }

  const ttlDays = clampInt(c.env.PUBLIC_TTL_DAYS, 0, 3650, 30);
  const expiresAt = ttlDays > 0 ? now + ttlDays * 86_400_000 : null;

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const slug = generateSlug();
    if (await getLinkBySlug(db, slug)) continue;

    const id = crypto.randomUUID();
    try {
      await db.batch([
        db
          .prepare(
            `INSERT INTO links
              (id, slug, url, note, password_hash, expires_at, max_clicks, clicks, active, created_at, updated_at, source)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, 'public')`,
          )
          .bind(id, slug, target.url!, "", null, expiresAt, null, now, now),
        db.prepare("INSERT INTO public_rate (ip_hash, ts) VALUES (?, ?)").bind(ipHash, now),
        db
          .prepare("DELETE FROM public_rate WHERE ts < ?")
          .bind(now - 7 * 24 * 60 * 60 * 1000),
      ]);
    } catch (error) {
      if (String(error).includes("UNIQUE")) continue;
      throw error;
    }

    return c.json(
      {
        slug,
        shortUrl: `${publicBase}/${slug}`,
        expiresAt: iso(expiresAt),
      },
      201,
    );
  }

  return c.json(
    { error: "internal", message: "Не удалось подобрать короткий код. Попробуйте ещё раз." },
    500,
  );
});

publicApi.get("/public/links/:slug/qr.svg", async (c) => {
  const slug = normalizeSlug(c.req.param("slug"));
  const link = await getLinkBySlug(c.env.DB, slug);
  if (!link || linkStatus(link) !== "active") {
    return c.json({ error: "not_found", message: "Ссылка не найдена" }, 404);
  }

  const base = resolveBase(c.req.url, c.env.PUBLIC_BASE);
  const svg = renderSVG(`${base}/${link.slug}`, {
    ecc: "M",
    border: 2,
    pixelSize: 8,
    blackColor: "#0b0f14",
    whiteColor: "#ffffff",
  });

  return c.body(svg, 200, {
    "Content-Type": "image/svg+xml; charset=utf-8",
    "Cache-Control": "public, max-age=3600",
  });
});
