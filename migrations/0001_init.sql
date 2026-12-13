-- R3 Links: начальная схема
CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  url TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  password_hash TEXT,
  expires_at INTEGER,
  max_clicks INTEGER,
  clicks INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_links_created_at ON links (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_links_slug ON links (slug);

CREATE TABLE IF NOT EXISTS clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  country TEXT,
  referer TEXT,
  ua TEXT,
  ip_hash TEXT,
  FOREIGN KEY (link_id) REFERENCES links (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_clicks_link_ts ON clicks (link_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_clicks_ts ON clicks (ts DESC);
