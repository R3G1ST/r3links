import type { Env } from "./types";

export type AdminMode = "key" | "password" | "open";

export interface AuthSettings {
  mode: AdminMode;
  passwordHash: string | null;
  version: number;
  passwordUpdatedAt: number | null;
}

const KEYS = [
  "admin_mode",
  "admin_password_hash",
  "admin_auth_version",
  "admin_password_updated_at",
] as const;

function modeFrom(value: string | undefined): AdminMode {
  return value === "password" || value === "open" ? value : "key";
}

export async function getAuthSettings(db: D1Database): Promise<AuthSettings> {
  const rows = await db
    .prepare(`SELECT key, value FROM settings WHERE key IN (${KEYS.map(() => "?").join(",")})`)
    .bind(...KEYS)
    .all<{ key: string; value: string }>();

  const values = new Map((rows.results ?? []).map((row) => [row.key, row.value]));
  const version = Number(values.get("admin_auth_version") ?? "1");
  const updatedAt = Number(values.get("admin_password_updated_at") ?? "0");

  return {
    mode: modeFrom(values.get("admin_mode")),
    passwordHash: values.get("admin_password_hash") || null,
    version: Number.isFinite(version) && version > 0 ? Math.trunc(version) : 1,
    passwordUpdatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : null,
  };
}

function settingStatement(
  db: D1Database,
  key: string,
  value: string,
  now: number,
): D1PreparedStatement {
  return db
    .prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(key, value, now);
}

export interface AuthUpdate {
  mode: AdminMode;
  passwordHash?: string | null;
  passwordUpdatedAt?: number | null;
}

/**
 * Сохраняет режим доступа и/или новый пароль.
 * Версия увеличивается всегда: старые сессионные токены перестают работать.
 */
export async function updateAuthSettings(db: D1Database, update: AuthUpdate): Promise<AuthSettings> {
  const current = await getAuthSettings(db);
  const now = Date.now();
  const version = current.version + 1;
  const passwordHash = update.passwordHash !== undefined ? update.passwordHash : current.passwordHash;
  const passwordUpdatedAt =
    update.passwordUpdatedAt !== undefined ? update.passwordUpdatedAt : current.passwordUpdatedAt;

  await db.batch([
    settingStatement(db, "admin_mode", update.mode, now),
    settingStatement(db, "admin_auth_version", String(version), now),
    settingStatement(db, "admin_password_hash", passwordHash ?? "", now),
    settingStatement(
      db,
      "admin_password_updated_at",
      passwordUpdatedAt !== null ? String(passwordUpdatedAt) : "",
      now,
    ),
  ]);

  return { mode: update.mode, passwordHash, version, passwordUpdatedAt };
}
