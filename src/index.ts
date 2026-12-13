import { Hono } from "hono";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import adminHtml from "./admin.html";
import publicHtml from "./public.html";
import { api } from "./api";
import { publicAuth } from "./auth-routes";
import { publicApi } from "./public-api";
import { getLinkBySlug, linkStatus, recordClick } from "./links";
import { createUnlockToken, unlockCookieName, verifyPassword, verifyUnlockToken } from "./passwords";
import { errorPage, FAVICON_SVG, passwordPage } from "./pages";
import { normalizeSlug } from "./slugs";
import type { Env, LinkRow } from "./types";

type App = { Bindings: Env };

const app = new Hono<App>();

const LOOKUP_RE = /^[a-z0-9][a-z0-9_-]{0,62}[a-z0-9]$/;

function hostOf(c: Context<App>): string {
  return new URL(c.req.url).host;
}

function requestHost(c: Context<App>): string {
  return (c.req.header("Host") || hostOf(c)).toLowerCase();
}

function isLocalRequest(c: Context<App>): boolean {
  if (c.env.ENVIRONMENT === "development") return true;
  const host = requestHost(c);
  return (
    host.startsWith("localhost") ||
    host.startsWith("127.0.0.1") ||
    host.startsWith("0.0.0.0") ||
    host.startsWith("[::1]")
  );
}

function isAdminHost(c: Context<App>): boolean {
  return Boolean(c.env.ADMIN_HOST) && hostOf(c) === c.env.ADMIN_HOST;
}

function isPublicHost(c: Context<App>): boolean {
  return Boolean(c.env.PUBLIC_HOST) && hostOf(c) === c.env.PUBLIC_HOST;
}

function notFoundResponse(c: Context<App>) {
  if (c.req.path.startsWith("/api/")) {
    return c.json({ error: "not_found", message: "Маршрут не найден" }, 404);
  }
  return c.html(
    errorPage(404, "Страница не найдена", "Похоже, такой страницы или ссылки не существует."),
    404,
  );
}

function serveAdmin(c: Context<App>) {
  c.header(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' blob: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'",
  );
  c.header("X-Robots-Tag", "noindex, nofollow");
  c.header("Cache-Control", "no-store");
  return c.html(adminHtml);
}

function servePublic(c: Context<App>) {
  const siteKey = c.env.TURNSTILE_SITE_KEY ?? "";
  const html = publicHtml.replace("__TURNSTILE_SITE_KEY__", JSON.stringify(siteKey));
  c.header(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; base-uri 'none'; form-action 'self'",
  );
  c.header("Cache-Control", "no-store");
  return c.html(html);
}

app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
});

app.use("*", async (c, next) => {
  const path = c.req.path;

  if (isLocalRequest(c)) {
    await next();
    return;
  }

  if (isAdminHost(c)) {
    // На админском домене нет коротких ссылок и публичного API.
    if (path.startsWith("/api/public/")) return notFoundResponse(c);
    const allowed =
      path === "/" ||
      path === "/admin" ||
      path === "/admin/" ||
      path === "/health" ||
      path === "/favicon.svg" ||
      path === "/favicon.ico" ||
      path === "/robots.txt" ||
      path.startsWith("/api/");
    if (!allowed) return notFoundResponse(c);
  } else if (isPublicHost(c)) {
    if (path === "/admin" || path === "/admin/") {
      if (!c.env.ADMIN_HOST) return notFoundResponse(c);
      return c.redirect(`https://${c.env.ADMIN_HOST}/`, 302);
    }
    // Публичный домен не должен отдавать админский API.
    if (path.startsWith("/api/") && !path.startsWith("/api/public/")) {
      return notFoundResponse(c);
    }
  }

  await next();
});

app.get("/health", (c) =>
  c.json({
    ok: true,
    service: "r3links",
    time: new Date().toISOString(),
  }),
);

app.get("/", (c) => (isAdminHost(c) ? serveAdmin(c) : servePublic(c)));

app.get("/admin", (c) => {
  if (!isLocalRequest(c) && isPublicHost(c)) {
    if (!c.env.ADMIN_HOST) return notFoundResponse(c);
    return c.redirect(`https://${c.env.ADMIN_HOST}/`, 302);
  }
  if (isAdminHost(c)) return c.redirect("/", 301);
  return serveAdmin(c);
});

app.get("/admin/", (c) => {
  if (!isLocalRequest(c) && isPublicHost(c)) {
    if (!c.env.ADMIN_HOST) return notFoundResponse(c);
    return c.redirect(`https://${c.env.ADMIN_HOST}/`, 302);
  }
  if (isAdminHost(c)) return c.redirect("/", 301);
  return serveAdmin(c);
});

app.get("/favicon.svg", () =>
  new Response(FAVICON_SVG, {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  }),
);

app.get("/favicon.ico", (c) => c.body(null, 204));

app.get("/robots.txt", (c) => {
  let body = "User-agent: *\nDisallow: /admin\nDisallow: /api/\n";
  if (isAdminHost(c)) body = "User-agent: *\nDisallow: /\n";
  else if (isPublicHost(c)) body = "User-agent: *\nDisallow: /api/\n";
  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
});

app.route("/api", publicAuth);
app.route("/api", publicApi);
app.route("/api", api);

async function findBySlug(db: D1Database, rawSlug: string): Promise<LinkRow | null> {
  const slug = normalizeSlug(rawSlug);
  if (!LOOKUP_RE.test(slug)) return null;
  return getLinkBySlug(db, slug);
}

function gone(c: Context<App>, title: string, message: string, status = 410) {
  c.header("Cache-Control", "no-store");
  return c.html(errorPage(status, title, message), status as ContentfulStatusCode);
}

async function handleRedirect(c: Context<App>, rawSlug: string, actionPath: string) {
  const link = await findBySlug(c.env.DB, rawSlug);
  if (!link) {
    return gone(c, "Ссылка не найдена", "Такой короткой ссылки не существует. Проверьте адрес.", 404);
  }

  const status = linkStatus(link);
  if (status === "disabled") {
    return gone(c, "Ссылка отключена", "Владелец временно отключил эту ссылку.");
  }
  if (status === "expired") {
    return gone(c, "Срок истёк", "У этой ссылки закончился срок действия.");
  }
  if (status === "limit") {
    return gone(c, "Лимит исчерпан", "По этой ссылке больше нельзя перейти: достигнут лимит переходов.");
  }

  if (link.password_hash) {
    const cookieName = unlockCookieName(link.slug);
    const cookie = getCookie(c.req.header("Cookie"), cookieName);
    const unlocked = await verifyUnlockToken(cookie, link.slug, c.env.UNLOCK_SECRET);
    if (!unlocked) {
      if (c.req.method === "POST") {
        let form: FormData;
        try {
          form = await c.req.formData();
        } catch {
          return c.html(passwordPage(link.slug, actionPath, "Не удалось прочитать форму"), 400);
        }
        const password = String(form.get("password") ?? "");
        if (!password) {
          return c.html(passwordPage(link.slug, actionPath, "Введите пароль"), 401);
        }
        if (!(await verifyPassword(password, link.password_hash))) {
          return c.html(passwordPage(link.slug, actionPath, "Неверный пароль"), 401);
        }
        const token = await createUnlockToken(link.slug, c.env.UNLOCK_SECRET);
        const secure = new URL(c.req.url).protocol === "https:" ? "; Secure" : "";
        c.header(
          "Set-Cookie",
          `${cookieName}=${token.value}; Path=${actionPath}; Max-Age=${token.maxAge}; HttpOnly; SameSite=Lax${secure}`,
        );
        c.header("Cache-Control", "no-store");
        return c.redirect(actionPath, 303);
      }
      c.header("Cache-Control", "no-store");
      return c.html(passwordPage(link.slug, actionPath));
    }
  }

  if (c.req.method !== "HEAD") {
    try {
      await recordClick(c.env, c.req.raw, link);
    } catch (error) {
      console.error("click tracking failed", error);
    }
  }

  const headers = new Headers({
    Location: link.url,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
  });
  return new Response(c.req.method === "HEAD" ? null : "", { status: 302, headers });
}

function getCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

app.on(["GET", "HEAD"], "/s/:slug", (c) => {
  const slug = c.req.param("slug");
  return handleRedirect(c, slug, `/s/${normalizeSlug(slug)}`);
});

app.post("/s/:slug", (c) => {
  const slug = c.req.param("slug");
  return handleRedirect(c, slug, `/s/${normalizeSlug(slug)}`);
});

app.on(["GET", "HEAD"], "/:slug", (c) => {
  const slug = c.req.param("slug");
  return handleRedirect(c, slug, `/${normalizeSlug(slug)}`);
});

app.post("/:slug", (c) => {
  const slug = c.req.param("slug");
  return handleRedirect(c, slug, `/${normalizeSlug(slug)}`);
});

app.notFound((c) => notFoundResponse(c));

app.onError((error, c) => {
  console.error("unhandled error", error);
  if (c.req.path.startsWith("/api/")) {
    return c.json({ error: "internal", message: "Внутренняя ошибка" }, 500);
  }
  return c.html(
    errorPage(500, "Что-то сломалось", "Мы уже записали ошибку. Попробуйте позже."),
    500,
  );
});

export default app;
