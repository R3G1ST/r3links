import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrations = await readD1Migrations("./migrations");
      return {
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          compatibilityFlags: ["nodejs_compat"],
          bindings: {
            ADMIN_KEY: "test-admin-key",
            IP_HASH_SECRET: "test-ip-secret",
            UNLOCK_SECRET: "test-unlock-secret",
            PUBLIC_BASE: "https://short.test",
            ADMIN_HOST: "r3.qmbox.ru",
            PUBLIC_HOST: "s.qmbox.ru",
            TURNSTILE_SITE_KEY: "",
            TURNSTILE_SECRET: "",
            PUBLIC_RATE_PER_HOUR: "2",
            PUBLIC_RATE_PER_DAY: "10",
            PUBLIC_TTL_DAYS: "30",
            TEST_MIGRATIONS: migrations,
          },
        },
      };
    }),
  ],
  test: {
    setupFiles: ["./test/apply-migrations.ts"],
  },
});
