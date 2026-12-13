import { describe, expect, it } from "vitest";
import { generateSlug, normalizeSlug, validateSlug } from "../src/slugs";
import { hashPassword, verifyPassword } from "../src/passwords";
import { constantTimeEqual } from "../src/utils";
import { parseExpiry, parseMaxClicks, resolveBase, validateTargetUrl } from "../src/links";
import { createSessionToken, verifySessionToken } from "../src/session";

describe("слаги", () => {
  it("валидирует корректные", () => {
    for (const slug of ["abc", "my-link", "a_b_c", "link2026"]) {
      expect(validateSlug(slug)).toBeNull();
    }
  });

  it("отклоняет некорректные", () => {
    for (const slug of ["ab", "-abc", "abc-", "привет", "a b c", "x".repeat(33)]) {
      expect(validateSlug(slug)).not.toBeNull();
    }
  });

  it("отклоняет зарезервированные", () => {
    expect(validateSlug("admin")).not.toBeNull();
    expect(validateSlug("api")).not.toBeNull();
    expect(validateSlug("health")).not.toBeNull();
  });

  it("генерирует 7 символов из безопасного алфавита", () => {
    const slug = generateSlug();
    expect(slug).toHaveLength(7);
    expect(slug).toMatch(/^[23456789abcdefghjkmnpqrstuvwxyz]+$/);
  });

  it("нормализует регистр", () => {
    expect(normalizeSlug("  My-Link  ")).toBe("my-link");
  });
});

describe("пароли", () => {
  it("хеширует и проверяет", async () => {
    const stored = await hashPassword("correct horse");
    expect(stored.startsWith("pbkdf2$10000$")).toBe(true);
    expect(await verifyPassword("correct horse", stored)).toBe(true);
    expect(await verifyPassword("wrong", stored)).toBe(false);
    expect(await verifyPassword("correct horse", null)).toBe(false);
  });

  it("даёт разные хеши для одинаковых паролей", async () => {
    const a = await hashPassword("same");
    const b = await hashPassword("same");
    expect(a).not.toBe(b);
  });
});

describe("утилиты", () => {
  it("сравнивает строки за постоянное время", () => {
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
  });

  it("валидирует URL", () => {
    expect(validateTargetUrl("https://reload23.ru/", "https://short.test").url).toBe(
      "https://reload23.ru/",
    );
    expect(validateTargetUrl("javascript:alert(1)", "https://short.test").error).toBeTruthy();
    expect(validateTargetUrl("", "https://short.test").error).toBeTruthy();
    expect(validateTargetUrl("https://short.test/x", "https://short.test").error).toBeTruthy();
  });

  it("разбирает дату и лимит", () => {
    expect(parseExpiry(null).expiresAt).toBeNull();
    expect(parseExpiry("2030-01-01T00:00:00Z").expiresAt).toBe(Date.parse("2030-01-01T00:00:00Z"));
    expect(parseExpiry("not a date").error).toBeTruthy();
    expect(parseMaxClicks(10).maxClicks).toBe(10);
    expect(parseMaxClicks(0).error).toBeTruthy();
    expect(parseMaxClicks(null).maxClicks).toBeNull();
  });

  it("выбирает адрес для ссылок", () => {
    expect(resolveBase("http://localhost:8787/api/links", "https://prod.test")).toBe(
      "http://localhost:8787",
    );
    expect(resolveBase("https://short.test/api/links", "https://prod.test/")).toBe(
      "https://prod.test",
    );
    expect(resolveBase("https://short.test/api/links", "")).toBe("https://short.test");
  });

  it("подписывает и проверяет сессионный токен", async () => {
    const session = await createSessionToken("test-secret", 3);
    expect(await verifySessionToken(session.token, "test-secret", 3)).toBe(true);
    expect(await verifySessionToken(session.token, "other-secret", 3)).toBe(false);
    expect(await verifySessionToken(session.token, "test-secret", 4)).toBe(false);
    expect(await verifySessionToken(session.token + "x", "test-secret", 3)).toBe(false);
    expect(await verifySessionToken(undefined, "test-secret", 3)).toBe(false);

    const expired = await createSessionToken("test-secret", 1, -1000);
    expect(await verifySessionToken(expired.token, "test-secret", 1)).toBe(false);
  });
});
