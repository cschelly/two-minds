import { RATE_LIMIT } from "@/lib/config";

/**
 * Fixed-window, in-memory rate limiter keyed by client IP.
 * It holds only an IP and a counter for one window; nothing is written anywhere.
 * On serverless hosts each instance counts separately, so treat it as a speed bump,
 * and use the host's firewall rules for a hard limit.
 */
export function createRateLimiter(opts = RATE_LIMIT, now: () => number = Date.now) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return {
    check(ip: string): { ok: boolean; retryAfterSec: number } {
      const t = now();
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k);
      let entry = hits.get(ip);
      if (!entry || entry.resetAt <= t) {
        entry = { count: 0, resetAt: t + opts.windowMs };
        hits.set(ip, entry);
      }
      entry.count++;
      return { ok: entry.count <= opts.maxRequests, retryAfterSec: Math.ceil((entry.resetAt - t) / 1000) };
    },
  };
}

export function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}
