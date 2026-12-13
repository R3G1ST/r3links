import type { MiddlewareHandler } from "hono";
import { getAuthSettings } from "./settings";
import { verifySessionToken } from "./session";
import type { Env } from "./types";
import { constantTimeEqual } from "./utils";

function bearerToken(header: string | undefined): string {
  if (!header) return "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1]!.trim() : "";
}

export function isAdminKey(header: string | undefined, expected: string): boolean {
  const token = bearerToken(header);
  return Boolean(expected) && Boolean(token) && constantTimeEqual(token, expected);
}

/**
 * Доступ к API:
 * - admin_mode=key      — только ADMIN_KEY;
 * - admin_mode=password — ADMIN_KEY или подписанный сессионный токен;
 * - admin_mode=open     — без авторизации.
 *
 * ADMIN_KEY принимается всегда как резервный вход, чтобы нельзя было
 * заблокировать себя, забыв пароль.
 */
export const requireAdmin: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const settings = await getAuthSettings(c.env.DB);
  const token = bearerToken(c.req.header("Authorization"));
  const expected = c.env.ADMIN_KEY ?? "";

  let allowed = false;
  if (token && expected && constantTimeEqual(token, expected)) {
    allowed = true;
  } else if (settings.mode === "open") {
    allowed = true;
  } else if (
    settings.mode === "password" &&
    expected &&
    token &&
    (await verifySessionToken(token, expected, settings.version))
  ) {
    allowed = true;
  }

  if (!allowed) {
    return c.json(
      {
        error: settings.mode === "password" ? "password_required" : "unauthorized",
        message:
          settings.mode === "password"
            ? "Требуется пароль администратора"
            : "Неверный или отсутствующий админ-ключ",
      },
      401,
    );
  }

  const method = c.req.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const origin = c.req.header("Origin");
    if (origin) {
      try {
        if (new URL(origin).host !== new URL(c.req.url).host) {
          return c.json({ error: "forbidden_origin", message: "Запрос с чужого Origin" }, 403);
        }
      } catch {
        return c.json({ error: "forbidden_origin", message: "Некорректный Origin" }, 403);
      }
    }
  }

  await next();
};
