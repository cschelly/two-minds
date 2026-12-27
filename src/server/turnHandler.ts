import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { BLOCKED_MODEL_PATTERNS, CAPS, MODEL_ID_SHAPE, PROVIDER_IDS, PROVIDERS, type ProviderId, type TurnKind } from "@/lib/config";
import { KEY_HEADER, type TurnEvent, type TurnRequest } from "@/lib/protocol";
import { BlockedHostError, makeGuardedFetch } from "./allowlist";
import { STREAMERS } from "./providers";
import { clientIp, createRateLimiter } from "./rateLimit";

/*
 * Stateless proxy for one debate turn.
 *
 * - The key arrives in a request header, is handed to the provider SDK for this one
 *   request, and goes out of scope when the request ends. It is never written to disk,
 *   a database, a cache, a log line or an error message.
 * - Nothing in this file logs: no console calls, no request or header capture.
 * - Outbound traffic can only reach the provider hosts listed in src/lib/config.ts.
 */

const NO_STORE_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

function json(status: number, error: string, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "content-type": "application/json", ...NO_STORE_HEADERS, ...extra },
  });
}

const KINDS: TurnKind[] = ["debate", "synthesis"];
const KEY_SHAPE = /^[\x21-\x7e]{20,300}$/; // printable ASCII, no spaces

function validate(body: unknown): TurnRequest | string {
  if (!body || typeof body !== "object") return "Invalid request body";
  const b = body as Record<string, unknown>;
  if (!PROVIDER_IDS.includes(b.provider as ProviderId)) return "Unknown provider";
  if (typeof b.model !== "string" || !MODEL_ID_SHAPE.test(b.model)) return "Invalid model ID";
  if (BLOCKED_MODEL_PATTERNS.some((re) => re.test(b.model as string))) return "This model variant uses web search, which this app does not allow";
  if (!KINDS.includes(b.kind as TurnKind)) return "Unknown turn kind";
  if (typeof b.system !== "string" || b.system.length > CAPS.systemMaxChars) return "System prompt too long";
  if (typeof b.prompt !== "string" || b.prompt.length === 0) return "Empty prompt";
  if (b.prompt.length > CAPS.promptMaxChars) return "Prompt exceeds the context cap";
  return { provider: b.provider as ProviderId, model: b.model, kind: b.kind as TurnKind, system: b.system, prompt: b.prompt };
}

/** Maps any failure to a fixed, key-free message. Raw provider errors are never passed through. */
export function safeErrorMessage(err: unknown): string {
  if (err instanceof BlockedHostError) return "Blocked: outbound host not allowed";
  const status =
    err instanceof Anthropic.APIError || err instanceof OpenAI.APIError ? (err as { status?: number }).status : undefined;
  switch (status) {
    case 401:
    case 403:
      return "The provider rejected this API key (check the key and its permissions).";
    case 429:
      return "The provider says this key hit a rate limit or ran out of credit.";
    case 400:
    case 404:
    case 422:
      return "The provider rejected the request (check the model ID and that your key can use it).";
    case 529:
    case 503:
    case 500:
      return "The provider is overloaded or unavailable. Try again shortly.";
  }
  return "The request to the provider failed.";
}

export interface HandlerDeps {
  fetchImpl?: typeof fetch;
  rateLimiter?: ReturnType<typeof createRateLimiter>;
}

export function createTurnHandler(deps: HandlerDeps = {}) {
  const guardedFetch = makeGuardedFetch(deps.fetchImpl ?? fetch);
  const limiter = deps.rateLimiter ?? createRateLimiter();

  return async function handle(req: Request): Promise<Response> {
    // Same-origin only: other sites cannot use this deployment as a relay.
    const origin = req.headers.get("origin");
    if (origin) {
      const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
      try {
        if (new URL(origin).host !== host) return json(403, "Cross-origin requests are not allowed");
      } catch {
        return json(403, "Cross-origin requests are not allowed");
      }
    }

    const rl = limiter.check(clientIp(req));
    if (!rl.ok) return json(429, "Too many requests from your IP. Wait a minute.", { "retry-after": String(rl.retryAfterSec) });

    const declared = Number(req.headers.get("content-length") ?? "0");
    if (declared > CAPS.requestBodyMaxBytes) return json(413, "Request too large");
    const raw = await req.text();
    if (raw.length > CAPS.requestBodyMaxBytes) return json(413, "Request too large");
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return json(400, "Invalid JSON");
    }
    const turn = validate(parsed);
    if (typeof turn === "string") return json(400, turn);

    const key = req.headers.get(KEY_HEADER) ?? "";
    if (!KEY_SHAPE.test(key)) return json(400, "Missing or malformed API key");

    const upstream = new AbortController();
    const onAbort = () => upstream.abort();
    req.signal.addEventListener("abort", onAbort);

    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        const emit = (e: TurnEvent) => {
          try {
            controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
          } catch {
            upstream.abort(); // client went away
          }
        };
        try {
          const run = STREAMERS[PROVIDERS[turn.provider].api];
          await run(key, turn, upstream.signal, emit, guardedFetch);
        } catch (err) {
          if (!upstream.signal.aborted) emit({ type: "error", message: safeErrorMessage(err) });
        } finally {
          req.signal.removeEventListener("abort", onAbort);
          try {
            controller.close();
          } catch {}
        }
      },
      cancel() {
        upstream.abort(); // user pressed Stop: stop generating upstream immediately
      },
    });

    return new Response(body, {
      status: 200,
      headers: { "content-type": "application/x-ndjson; charset=utf-8", ...NO_STORE_HEADERS },
    });
  };
}
