-- Публичные ссылки: источник и лимиты создания
ALTER TABLE links ADD COLUMN source TEXT NOT NULL DEFAULT 'admin';

CREATE TABLE IF NOT EXISTS public_rate (
  ip_hash TEXT NOT NULL,
  ts INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_public_rate_ip_ts ON public_rate (ip_hash, ts);
CREATE INDEX IF NOT EXISTS idx_public_rate_ts ON public_rate (ts);
