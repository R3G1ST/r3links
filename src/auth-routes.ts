import { Hono } from "hono";
import { badRequest, readJson } from "./http";
import { verifyPassword } from "./passwords";
import { createSessionToken } from "./session";
import { getAuthSettings } from "./settings";
import type { Env } from "./types";

/** Публичные маршруты аутентификации: статус режима и вход по паролю. */
export const publicAuth = new Hono<{ Bindings: Env }>();

publicAuth.get("/auth/status", async (c) => {
  const settings = await getAuthSettings(c.env.DB);
  c.header("Cache-Control", "no-store");
  return c.json({ mode: settings.mode, hasPassword: Boolean(settings.passwordHash) });
});

publicAuth.post("/auth/login", async (c) => {
  const settings = await getAuthSettings(c.env.DB);
  c.header("Cache-Control", "no-store");

  if (settings.mode === "open") {
    return c.json({ mode: "open", token: null });
  }
  if (settings.mode !== "password") {
    return c.json(
      { error: "key_required", message: "Сейчас вход по ключу Cloudflare" },
      400,
    );
  }

  const body = await readJson(c);
  if (!body || typeof body.password !== "string" || !body.password) {
    return badRequest(c, "Введите пароль", "password");
  }
  if (!(await verifyPassword(body.password, settings.passwordHash))) {
    return c.json({ error: "invalid_password", message: "Неверный пароль" }, 401);
  }

  const session = await createSessionToken(c.env.ADMIN_KEY, settings.version);
  return c.json({
    mode: "password",
    token: session.token,
    expiresAt: new Date(session.expiresAt).toISOString(),
  });
});
