import type { Context } from "hono";
import type { Env } from "./types";

export async function readJson(
  c: Context<{ Bindings: Env }>,
): Promise<Record<string, unknown> | null> {
  try {
    const body = await c.req.json<unknown>();
    return body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function badRequest(
  c: Context<{ Bindings: Env }>,
  message: string,
  field?: string,
) {
  return c.json({ error: "validation", message, field }, 400);
}
