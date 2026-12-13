import { Hono } from "hono";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import adminHtml from "./admin.html";
import { api } from "./api";
import { publicAuth } from "./auth-routes";
import { getLinkBySlug, linkStatus, recordClick } from "./links";
import { createUnlockToken, unlockCookieName, verifyPassword, verifyUnlockToken } from "./passwords";
import { errorPage, FAVICON_SVG, passwordPage } from "./pages";
import { normalizeSlug } from "./slugs";
import type { Env, LinkRow } from "./types";

type App = { Bindings: Env };

const app = new Hono<App>();

const LOOKUP_RE = /^[a-z0-9][a-z0-9_-]{0,62}[a-z0-9]$/;

app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
});

app.get("/health", (c) =>
  c.json({
    ok: true,
    service: "r3links",
    time: new Date().toISOString(),
  }),
);

app.get("/", (c) => c.redirect("/admin", 302));

app.get("/admin", (c) => {
  c.header(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' blob: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'",
  );
  c.header("X-Robots-Tag", "noindex, nofollow");
  c.header("Cache-Control", "no-store");
  return c.html(adminHtml);
});

app.get("/admin/", (c) => c.redirect("/admin", 301));

app.get("/favicon.svg", () =>
  new Response(FAVICON_SVG, {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  }),
);

app.get("/favicon.ico", (c) => c.body(null, 204));

app.get("/robots.txt", () =>
  new Response("User-agent: *\nDisallow: /admin\nDisallow: /api/\n", {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  }),
);

app.route("/api", publicAuth);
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

app.notFound((c) => {
  if (c.req.path.startsWith("/api/")) {
    return c.json({ error: "not_found", message: "Маршрут не найден" }, 404);
  }
  return c.html(
    errorPage(404, "Страница не найдена", "Похоже, такой страницы или ссылки не существует."),
    404,
  );
});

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
