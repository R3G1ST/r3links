import { beforeEach, describe, expect, it } from "vitest";
import { SELF } from "cloudflare:test";
import { testEnv } from "./test-env";

const BASE = "https://short.test";
const AUTH = {
  Authorization: "Bearer test-admin-key",
  "Content-Type": "application/json",
};

async function fetchJson(url: string, init: RequestInit = {}) {
  const response = await SELF.fetch(url, init);
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { response, data: data as any };
}

async function jsonRequest(path: string, init: RequestInit = {}) {
  return fetchJson(BASE + path, init);
}

async function createLink(body: Record<string, unknown>, init: RequestInit = {}) {
  return jsonRequest("/api/links", {
    method: "POST",
    headers: AUTH,
    body: JSON.stringify(body),
    ...init,
  });
}

beforeEach(async () => {
  await testEnv.DB.batch([
    testEnv.DB.prepare("DELETE FROM clicks"),
    testEnv.DB.prepare("DELETE FROM links"),
    testEnv.DB.prepare("DELETE FROM settings"),
    testEnv.DB.prepare("DELETE FROM public_rate"),
  ]);
});

describe("служебные маршруты", () => {
  it("health отвечает ok", async () => {
    const { response, data } = await jsonRequest("/health");
    expect(response.status).toBe(200);
    expect(data.ok).toBe(true);
    expect(data.service).toBe("r3links");
  });

  it("корень отдаёт публичную страницу", async () => {
    const response = await SELF.fetch(BASE + "/");
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("Сократить ссылку");
    expect(html).not.toContain("Вход в админку");
  });

  it("страница админки отдаётся без авторизации", async () => {
    const response = await SELF.fetch(BASE + "/admin");
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("Вход в админку");
    expect(html).toContain("R3 Links");
  });
});

describe("авторизация", () => {
  it("без ключа API отвечает 401", async () => {
    const { response } = await jsonRequest("/api/links");
    expect(response.status).toBe(401);
  });

  it("неверный ключ не проходит", async () => {
    const { response } = await jsonRequest("/api/links", {
      headers: { Authorization: "Bearer wrong" },
    });
    expect(response.status).toBe(401);
  });

  it("изменяющий запрос с чужого Origin отклоняется", async () => {
    const { response } = await createLink(
      { url: "https://reload23.ru/" },
      { headers: { ...AUTH, Origin: "https://evil.test" } },
    );
    expect(response.status).toBe(403);
  });
});

describe("создание ссылок", () => {
  it("создаёт ссылку и редиректит", async () => {
    const { response, data } = await createLink({ url: "https://reload23.ru/download" });
    expect(response.status).toBe(201);
    expect(data.slug).toMatch(/^[a-z0-9]{7}$/);
    expect(data.shortUrl).toBe(`${BASE}/${data.slug}`);

    const redirect = await SELF.fetch(`${BASE}/${data.slug}`, { redirect: "manual" });
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe("https://reload23.ru/download");
  });

  it("принимает кастомный слаг и заметку", async () => {
    const { response, data } = await createLink({
      url: "https://example.com/a?b=1",
      slug: "my-link",
      note: "тестовая",
    });
    expect(response.status).toBe(201);
    expect(data.slug).toBe("my-link");
    expect(data.note).toBe("тестовая");
    expect(data.status).toBe("active");
  });

  it("нормализует слаг в нижний регистр", async () => {
    const { data } = await createLink({ url: "https://example.com/", slug: "UPPER" });
    expect(data.slug).toBe("upper");
  });

  it("не разрешает занятый слаг", async () => {
    expect((await createLink({ url: "https://example.com/1", slug: "dup" })).response.status).toBe(201);
    const { response } = await createLink({ url: "https://example.com/2", slug: "dup" });
    expect(response.status).toBe(409);
  });

  it("не разрешает зарезервированный слаг", async () => {
    const { response } = await createLink({ url: "https://example.com/", slug: "admin" });
    expect(response.status).toBe(400);
  });

  it("отклоняет не-http схемы и мусор", async () => {
    for (const url of ["javascript:alert(1)", "ftp://example.com/", "not-a-url"]) {
      const { response } = await createLink({ url });
      expect(response.status).toBe(400);
    }
  });

  it("не сокращает ссылку на себя", async () => {
    const { response } = await createLink({ url: BASE + "/something" });
    expect(response.status).toBe(400);
  });
});

describe("срок жизни и лимит", () => {
  it("истёкшая ссылка отдаёт 410", async () => {
    const { data } = await createLink({ url: "https://example.com/expire" });
    const patch = await jsonRequest(`/api/links/${data.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({ expiresAt: new Date(Date.now() - 60_000).toISOString() }),
    });
    expect(patch.response.status).toBe(200);
    const response = await SELF.fetch(`${BASE}/${data.slug}`);
    expect(response.status).toBe(410);
  });

  it("после лимита переходов отдаёт 410", async () => {
    const { data } = await createLink({ url: "https://example.com/once", maxClicks: 1 });
    const first = await SELF.fetch(`${BASE}/${data.slug}`, { redirect: "manual" });
    expect(first.status).toBe(302);
    const second = await SELF.fetch(`${BASE}/${data.slug}`, { redirect: "manual" });
    expect(second.status).toBe(410);
  });

  it("выключенная ссылка отдаёт 410", async () => {
    const { data } = await createLink({ url: "https://example.com/off" });
    await jsonRequest(`/api/links/${data.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({ active: false }),
    });
    const response = await SELF.fetch(`${BASE}/${data.slug}`);
    expect(response.status).toBe(410);
  });
});

describe("пароль", () => {
  it("показывает форму, проверяет пароль и ставит cookie", async () => {
    const created = await createLink({ url: "https://example.com/secret", password: "s3cret" });
    expect(created.response.status).toBe(201);
    expect(created.data.hasPassword).toBe(true);

    const page = await SELF.fetch(`${BASE}/${created.data.slug}`, { redirect: "manual" });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Ссылка защищена");

    const wrong = await SELF.fetch(`${BASE}/${created.data.slug}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: "wrong" }),
      redirect: "manual",
    });
    expect(wrong.status).toBe(401);

    const right = await SELF.fetch(`${BASE}/${created.data.slug}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: "s3cret" }),
      redirect: "manual",
    });
    expect(right.status).toBe(303);
    const setCookie = right.headers.get("set-cookie") || "";
    expect(setCookie).toContain("HttpOnly");
    const cookie = setCookie.split(";")[0]!;

    const unlocked = await SELF.fetch(`${BASE}/${created.data.slug}`, {
      headers: { Cookie: cookie },
      redirect: "manual",
    });
    expect(unlocked.status).toBe(302);
    expect(unlocked.headers.get("location")).toBe("https://example.com/secret");
  });

  it("неверный пароль не пускает", async () => {
    const { data } = await createLink({ url: "https://example.com/", password: "right" });
    const response = await SELF.fetch(`${BASE}/${data.slug}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: "nope" }),
      redirect: "manual",
    });
    expect(response.status).toBe(401);
  });
});

describe("статистика", () => {
  it("считает клики и уникальных посетителей", async () => {
    const { data } = await createLink({ url: "https://example.com/stats" });
    await SELF.fetch(`${BASE}/${data.slug}`, {
      headers: { "CF-Connecting-IP": "203.0.113.10", Referer: "https://t.me/reload23" },
    });
    await SELF.fetch(`${BASE}/${data.slug}`, {
      headers: { "CF-Connecting-IP": "203.0.113.10" },
    });

    const { response, data: stats } = await jsonRequest(`/api/links/${data.id}/clicks`, {
      headers: { Authorization: "Bearer test-admin-key" },
    });
    expect(response.status).toBe(200);
    expect(stats.summary.total).toBe(2);
    expect(stats.summary.unique).toBe(1);
    expect(stats.summary.today).toBe(2);
    expect(stats.clicks.length).toBe(2);
    expect(stats.clicks[0].visitor).toHaveLength(8);
  });

  it("общая статистика учитывает ссылки и клики", async () => {
    const { data } = await createLink({ url: "https://example.com/a" });
    await SELF.fetch(`${BASE}/${data.slug}`);
    const { data: stats } = await jsonRequest("/api/stats", {
      headers: { Authorization: "Bearer test-admin-key" },
    });
    expect(stats.links).toBe(1);
    expect(stats.clicks).toBe(1);
    expect(stats.clicksToday).toBe(1);
  });
});

describe("управление", () => {
  it("список поддерживает поиск", async () => {
    await createLink({ url: "https://example.com/one", slug: "first", note: "яблоко" });
    await createLink({ url: "https://example.com/two", slug: "second", note: "груша" });
    const { data } = await jsonRequest("/api/links?q=яблоко", {
      headers: { Authorization: "Bearer test-admin-key" },
    });
    expect(data.total).toBe(1);
    expect(data.items[0].slug).toBe("first");
  });

  it("меняет URL, слаг и активность", async () => {
    const { data } = await createLink({ url: "https://example.com/old", slug: "old-slug" });
    const { response, data: updated } = await jsonRequest(`/api/links/${data.id}`, {
      method: "PATCH",
      headers: AUTH,
      body: JSON.stringify({
        url: "https://example.com/new",
        slug: "new-slug",
        active: false,
      }),
    });
    expect(response.status).toBe(200);
    expect(updated.url).toBe("https://example.com/new");
    expect(updated.slug).toBe("new-slug");
    expect(updated.active).toBe(false);

    const old = await SELF.fetch(`${BASE}/old-slug`, { redirect: "manual" });
    expect(old.status).toBe(404);
  });

  it("удаляет ссылку и её клики", async () => {
    const { data } = await createLink({ url: "https://example.com/delete", slug: "to-delete" });
    await SELF.fetch(`${BASE}/to-delete`);
    const deleted = await SELF.fetch(`${BASE}/api/links/${data.id}`, {
      method: "DELETE",
      headers: { Authorization: "Bearer test-admin-key" },
    });
    expect(deleted.status).toBe(204);
    const missing = await SELF.fetch(`${BASE}/to-delete`);
    expect(missing.status).toBe(404);
    const clicks = await testEnv.DB.prepare("SELECT COUNT(*) AS c FROM clicks").first<{ c: number }>();
    expect(clicks?.c).toBe(0);
  });

  it("отдаёт QR-код в SVG", async () => {
    const { data } = await createLink({ url: "https://example.com/qr", slug: "qr-test" });
    const response = await SELF.fetch(`${BASE}/api/links/${data.id}/qr.svg`, {
      headers: { Authorization: "Bearer test-admin-key" },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("image/svg+xml");
    expect(await response.text()).toContain("<svg");
  });
});

async function setAuth(
  body: Record<string, unknown>,
  token = "test-admin-key",
) {
  return jsonRequest("/api/settings/auth", {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function login(password: string) {
  return jsonRequest("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
}

describe("режимы доступа в админку", () => {
  it("по умолчанию требует ключ", async () => {
    const { response, data } = await jsonRequest("/api/auth/status");
    expect(response.status).toBe(200);
    expect(data).toEqual({ mode: "key", hasPassword: false });
  });

  it("включает вход по паролю и принимает сессионный токен", async () => {
    const changed = await setAuth({ mode: "password", password: "super-secret" });
    expect(changed.response.status).toBe(200);
    expect(changed.data.mode).toBe("password");
    expect(changed.data.hasPassword).toBe(true);
    expect(typeof changed.data.token).toBe("string");

    const token = changed.data.token as string;
    const status = await jsonRequest("/api/auth/status");
    expect(status.data).toEqual({ mode: "password", hasPassword: true });

    const noAuth = await jsonRequest("/api/links");
    expect(noAuth.response.status).toBe(401);

    const withToken = await jsonRequest("/api/links", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(withToken.response.status).toBe(200);

    const withKey = await jsonRequest("/api/links", {
      headers: { Authorization: "Bearer test-admin-key" },
    });
    expect(withKey.response.status).toBe(200);

    const settings = await jsonRequest("/api/settings/auth", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(settings.response.status).toBe(200);
    expect(settings.data.passwordHash).toBeUndefined();
    expect(settings.data.hasPassword).toBe(true);
  });

  it("проверяет пароль при входе", async () => {
    await setAuth({ mode: "password", password: "super-secret" });

    const wrong = await login("wrong-password");
    expect(wrong.response.status).toBe(401);

    const right = await login("super-secret");
    expect(right.response.status).toBe(200);
    expect(right.data.mode).toBe("password");
    expect(typeof right.data.token).toBe("string");
  });

  it("смена пароля инвалидирует старые токены", async () => {
    const first = await setAuth({ mode: "password", password: "first-secret" });
    const firstToken = first.data.token as string;

    const changed = await setAuth({ mode: "password", password: "second-secret" }, firstToken);
    expect(changed.response.status).toBe(200);
    const secondToken = changed.data.token as string;
    expect(secondToken).not.toBe(firstToken);

    const oldToken = await jsonRequest("/api/links", {
      headers: { Authorization: `Bearer ${firstToken}` },
    });
    expect(oldToken.response.status).toBe(401);

    const newToken = await jsonRequest("/api/links", {
      headers: { Authorization: `Bearer ${secondToken}` },
    });
    expect(newToken.response.status).toBe(200);

    expect((await login("first-secret")).response.status).toBe(401);
    expect((await login("second-secret")).response.status).toBe(200);
  });

  it("открытый доступ разрешает работу без авторизации", async () => {
    const opened = await setAuth({ mode: "open" });
    expect(opened.response.status).toBe(200);
    expect(opened.data.mode).toBe("open");
    expect(opened.data.token).toBeNull();

    const status = await jsonRequest("/api/auth/status");
    expect(status.data.mode).toBe("open");

    const list = await jsonRequest("/api/links");
    expect(list.response.status).toBe(200);

    const created = await jsonRequest("/api/links", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://example.com/open", slug: "open-link" }),
    });
    expect(created.response.status).toBe(201);

    const locked = await jsonRequest("/api/settings/auth", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "key" }),
    });
    expect(locked.response.status).toBe(200);

    const noAuth = await jsonRequest("/api/links");
    expect(noAuth.response.status).toBe(401);

    const withKey = await jsonRequest("/api/links", {
      headers: { Authorization: "Bearer test-admin-key" },
    });
    expect(withKey.response.status).toBe(200);
  });

  it("не даёт включить пароль без пароля и слишком короткий пароль", async () => {
    const noPassword = await setAuth({ mode: "password" });
    expect(noPassword.response.status).toBe(400);

    const short = await setAuth({ mode: "password", password: "short" });
    expect(short.response.status).toBe(400);
  });

  it("резервный ключ работает в режиме пароля и открытого доступа", async () => {
    await setAuth({ mode: "password", password: "super-secret" });
    const keyList = await jsonRequest("/api/links", {
      headers: { Authorization: "Bearer test-admin-key" },
    });
    expect(keyList.response.status).toBe(200);

    await setAuth({ mode: "open" });
    const keySettings = await jsonRequest("/api/settings/auth", {
      headers: { Authorization: "Bearer test-admin-key" },
    });
    expect(keySettings.response.status).toBe(200);
  });
});

const PUBLIC = "https://s.qmbox.ru";
const ADMIN = "https://r3.qmbox.ru";

async function publicCreate(body: Record<string, unknown>) {
  return fetchJson(PUBLIC + "/api/public/links", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("публичный сократитель", () => {
  it("публичная страница доступна, админка на публичном хосте — редирект", async () => {
    const page = await SELF.fetch(PUBLIC + "/");
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("Сократить ссылку");
    expect(html).not.toContain("Вход в админку");

    const admin = await SELF.fetch(PUBLIC + "/admin", { redirect: "manual" });
    expect(admin.status).toBe(302);
    expect(admin.headers.get("location")).toBe(ADMIN + "/");

    const api = await SELF.fetch(PUBLIC + "/api/links", {
      headers: { Authorization: "Bearer test-admin-key" },
    });
    expect(api.status).toBe(404);
  });

  it("создаёт публичную ссылку и редиректит", async () => {
    const { response, data } = await publicCreate({ url: "https://example.com/public" });
    expect(response.status).toBe(201);
    expect(data.slug).toMatch(/^[a-z0-9]{7}$/);
    expect(data.shortUrl).toBe(`${BASE}/${data.slug}`);
    expect(data.expiresAt).toBeTruthy();

    const redirect = await SELF.fetch(`${BASE}/${data.slug}`, { redirect: "manual" });
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe("https://example.com/public");

    const qr = await SELF.fetch(`${PUBLIC}/api/public/links/${data.slug}/qr.svg`);
    expect(qr.status).toBe(200);
    expect(await qr.text()).toContain("<svg");
  });

  it("игнорирует пользовательский слаг и помечает источник", async () => {
    const { data } = await publicCreate({ url: "https://example.com/x", slug: "custom" });
    expect(data.slug).not.toBe("custom");
    expect(data.slug).toHaveLength(7);

    const { data: list } = await jsonRequest("/api/links", {
      headers: { Authorization: "Bearer test-admin-key" },
    });
    const item = (list.items as any[]).find((x) => x.slug === data.slug);
    expect(item.source).toBe("public");
  });

  it("ставит срок 30 дней по умолчанию", async () => {
    const { data } = await publicCreate({ url: "https://example.com/ttl" });
    const row = await testEnv.DB.prepare(
      "SELECT expires_at, source FROM links WHERE slug = ?",
    )
      .bind(data.slug)
      .first<{ expires_at: number; source: string }>();
    expect(row?.source).toBe("public");
    const days = ((row?.expires_at ?? 0) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
  });

  it("honeypot и лимит создания работают", async () => {
    const honeypot = await publicCreate({
      url: "https://example.com/bot",
      company: "bot",
    });
    expect(honeypot.response.status).toBe(400);

    const first = await publicCreate({ url: "https://example.com/1" });
    const second = await publicCreate({ url: "https://example.com/2" });
    expect(first.response.status).toBe(201);
    expect(second.response.status).toBe(201);

    const third = await publicCreate({ url: "https://example.com/3" });
    expect(third.response.status).toBe(429);
  });

  it("админский хост отдаёт админку и не отдаёт публичный API", async () => {
    const root = await SELF.fetch(ADMIN + "/");
    expect(root.status).toBe(200);
    expect(await root.text()).toContain("Вход в админку");

    const adminPath = await SELF.fetch(ADMIN + "/admin", { redirect: "manual" });
    expect(adminPath.status).toBe(301);
    expect(adminPath.headers.get("location")).toBe("/");

    const publicApi = await SELF.fetch(ADMIN + "/api/public/links", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://example.com/admin-host" }),
    });
    expect(publicApi.status).toBe(404);

    const adminApi = await SELF.fetch(ADMIN + "/api/links", {
      headers: { Authorization: "Bearer test-admin-key" },
    });
    expect(adminApi.status).toBe(200);

    const slug = await SELF.fetch(ADMIN + "/reload23", { redirect: "manual" });
    expect(slug.status).toBe(404);
  });
});
