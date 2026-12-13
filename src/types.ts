export interface Env {
  DB: D1Database;
  ADMIN_KEY: string;
  IP_HASH_SECRET: string;
  UNLOCK_SECRET: string;
  PUBLIC_BASE?: string;
  ENVIRONMENT?: string;
}

export interface LinkRow {
  id: string;
  slug: string;
  url: string;
  note: string;
  password_hash: string | null;
  expires_at: number | null;
  max_clicks: number | null;
  clicks: number;
  active: number;
  created_at: number;
  updated_at: number;
}

export interface ClickRow {
  id: number;
  link_id: string;
  ts: number;
  country: string | null;
  referer: string | null;
  ua: string | null;
  ip_hash: string | null;
}

export type LinkStatus = "active" | "disabled" | "expired" | "limit";

export interface LinkView {
  id: string;
  slug: string;
  url: string;
  shortUrl: string;
  note: string;
  status: LinkStatus;
  active: boolean;
  hasPassword: boolean;
  clicks: number;
  maxClicks: number | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LinkSummary {
  links: number;
  active: number;
  clicks: number;
  clicksToday: number;
  clicks7d: number;
  clicks30d: number;
}
