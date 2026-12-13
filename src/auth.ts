import type { MiddlewareHandler } from "hono";
import type { Env } from "./types";
import { constantTimeEqual } from "./utils";

function bearerToken(header: string | undefined): string {
  if (!header) return "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1]!.trim() : "";
}

/** Проверяет админ-ключ и Origin для изменяющих запросов. */
export const requireAdmin: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const token = bearerToken(c.req.header("Authorization"));
  const expected = c.env.ADMIN_KEY ?? "";
  if (!expected || !token || !constantTimeEqual(token, expected)) {
    return c.json({ error: "unauthorized", message: "Неверный или отсутствующий админ-ключ" }, 401);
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

export function isAuthorized(header: string | undefined, expected: string): boolean {
  const token = bearerToken(header);
  return Boolean(expected) && Boolean(token) && constantTimeEqual(token, expected);
}
