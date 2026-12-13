import { env } from "cloudflare:test";
import type { Env } from "../src/types";

export const testEnv = env as unknown as Env & {
  TEST_MIGRATIONS: { name: string; queries: string[] }[];
};
