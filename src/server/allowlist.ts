import { ALLOWED_ORIGINS } from "@/lib/config";

export class BlockedHostError extends Error {
  constructor() {
    super("Outbound request blocked: host is not on the provider allowlist");
  }
}

function urlOf(input: RequestInfo | URL): URL {
  if (input instanceof URL) return input;
  if (typeof input === "string") return new URL(input);
  return new URL(input.url);
}

/**
 * Wraps fetch so the proxy can only ever reach the two provider APIs.
 * Redirects are refused too, so an allowed host cannot bounce a key elsewhere.
 */
export function makeGuardedFetch(base: typeof fetch = fetch): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input);
    if (url.protocol !== "https:" || !(ALLOWED_ORIGINS as readonly string[]).includes(url.origin)) {
      throw new BlockedHostError();
    }
    return base(input, { ...init, redirect: "error" });
  }) as typeof fetch;
}
