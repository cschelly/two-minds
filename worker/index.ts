import { createTurnHandler } from "@/server/turnHandler";

/*
 * Cloudflare entry point. Pages are static files; only /api/turn runs code, and it is the
 * same handler the Node and Docker builds use. Like that handler, nothing here logs.
 */
interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  TURN_LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

// Workers has no redirect: "error", so stop at the redirect and refuse it here instead.
export const refuseRedirects: typeof fetch = async (input, init) => {
  const response = await fetch(input, { ...init, redirect: "manual" });
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) throw new Error("Redirect refused");
  return response;
};

const handle = createTurnHandler({
  fetchImpl: refuseRedirects,
  rateLimiter: { check: () => ({ ok: true, retryAfterSec: 0 }) }, // Cloudflare's limiter below replaces it
});

const error = (status: number, message: string, headers: Record<string, string> = {}) =>
  Response.json({ error: message }, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers } });

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname !== "/api/turn") return env.ASSETS.fetch(request);
    if (request.method !== "POST") return error(405, "Use POST", { allow: "POST" });
    const { success } = await env.TURN_LIMIT.limit({ key: request.headers.get("cf-connecting-ip") ?? "unknown" });
    if (!success) return error(429, "Too many requests from your IP. Wait a minute.", { "retry-after": "60" });
    return handle(request);
  },
};
export default worker;
