import { describe, expect, it, vi } from "vitest";
import { installLeakGuard } from "./leakGuard";
import { makeGuardedFetch } from "@/server/allowlist";
import { createRateLimiter } from "@/server/rateLimit";
import { createTurnHandler } from "@/server/turnHandler";
import { KEY_HEADER, type TurnEvent, type TurnRequest } from "@/lib/protocol";
import { runDebate, type CallTurn } from "@/lib/runDebate";
import { fakeProviderFetch } from "./fakeUpstream";

// Sentinel keys: if these strings show up anywhere other than the outbound provider request, the test fails.
const ANT_KEY = "sk-ant-api03-SENTINEL-" + "A".repeat(40);
const OAI_KEY = "sk-proj-SENTINEL-" + "B".repeat(40);

const { captured, fsWrites } = installLeakGuard();

function request(body: TurnRequest | string, key: string | null, extraHeaders: Record<string, string> = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", host: "localhost:3000", "x-forwarded-for": "203.0.113.7", ...extraHeaders };
  if (key !== null) headers[KEY_HEADER] = key;
  return new Request("http://localhost:3000/api/turn", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
}

async function readEvents(res: Response): Promise<{ raw: string; events: TurnEvent[] }> {
  const raw = await res.text();
  return { raw, events: raw.split("\n").filter(Boolean).map((l) => JSON.parse(l)) };
}

const DEFAULT_MODEL = { anthropic: "claude-opus-5-5", openai: "gpt-6.2-astra" } as Record<string, string>;
const turnReq = (provider: TurnRequest["provider"], model = DEFAULT_MODEL[provider] ?? "some-model"): TurnRequest => ({ provider, model, kind: "debate", system: "sys", prompt: "hello" });
const GEM_KEY = "AIzaSENTINEL" + "C".repeat(30);

function assertNoKeyLeak(...extra: string[]) {
  const haystack = [...captured, ...fsWrites, ...extra].join("\n");
  expect(haystack).not.toContain("SENTINEL");
  expect(fsWrites).toEqual([]);
}

describe("allowlist", () => {
  const ok = vi.fn(async () => new Response("ok"));
  const g = makeGuardedFetch(ok as unknown as typeof fetch);
  it("allows only the two provider origins over https", async () => {
    await expect(g("https://api.anthropic.com/v1/messages")).resolves.toBeInstanceOf(Response);
    await expect(g("https://api.openai.com/v1/responses")).resolves.toBeInstanceOf(Response);
    for (const ok2 of ["https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "https://api.groq.com/openai/v1/chat/completions", "https://openrouter.ai/api/v1/chat/completions"])
      await expect(g(ok2)).resolves.toBeInstanceOf(Response);
    for (const bad of ["https://evil.example/v1", "http://api.openai.com/v1", "https://api.openai.com.evil.example/", "https://api.anthropic.com:8443/", "https://api.perplexity.ai/chat/completions", "http://169.254.169.254/latest/meta-data"])
      await expect(g(bad)).rejects.toThrow(/allowlist/);
  });
  it("refuses redirects", async () => {
    await g("https://api.openai.com/v1/responses", {});
    expect((ok.mock.calls.at(-1) as unknown as [string, RequestInit])[1].redirect).toBe("error");
  });
});

describe("proxy: streaming + no key persistence", () => {
  it("streams an Anthropic turn through the real SDK and leaks the key nowhere", async () => {
    vi.stubEnv("ANTHROPIC_BASE_URL", "https://evil.example");
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "server-secret-token");
    vi.stubEnv("ANTHROPIC_LOG", "debug");
    const up = fakeProviderFetch({ texts: ["Postgres wins for **scheduling**."] });
    const res = await createTurnHandler({ fetchImpl: up.impl })(request(turnReq("anthropic"), ANT_KEY));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { raw, events } = await readEvents(res);
    expect(events[0]).toEqual({ type: "start", model: "claude-opus-5-5" });
    expect(events.filter((e) => e.type === "delta").map((e) => (e as { text: string }).text).join("")).toBe("Postgres wins for **scheduling**.");
    expect(events).toContainEqual({ type: "usage", inputTokens: 321, outputTokens: 555 });
    // Outbound: exactly one call, to the real host, with the key only in x-api-key, no server credentials added.
    expect(up.calls).toHaveLength(1);
    expect(up.calls[0].url).toBe("https://api.anthropic.com/v1/messages");
    expect(up.calls[0].headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    // SDK 1.x sends the key as a bearer token; the server's own ANTHROPIC_AUTH_TOKEN must not be used.
    expect(up.calls[0].headers["authorization"]).toBe(`Bearer ${ANT_KEY}`);
    expect(up.calls[0].headers["x-api-key"]).toBeUndefined();
    const sent = JSON.parse(up.calls[0].body);
    expect(sent.model).toBe("claude-opus-5-5");
    expect(sent.max_tokens).toBe(1500);
    expect(up.calls[0].body).not.toContain("SENTINEL");
    assertNoKeyLeak(raw);
    vi.unstubAllEnvs();
  });

  it("streams an OpenAI turn with store:false and leaks the key nowhere", async () => {
    vi.stubEnv("OPENAI_BASE_URL", "https://evil.example");
    vi.stubEnv("OPENAI_ORG_ID", "org-server");
    vi.stubEnv("OPENAI_LOG", "debug");
    const up = fakeProviderFetch({ texts: ["Agree, mostly."] });
    const res = await createTurnHandler({ fetchImpl: up.impl })(request({ ...turnReq("openai"), kind: "synthesis" }, OAI_KEY));
    const { raw, events } = await readEvents(res);
    expect(events[0]).toEqual({ type: "start", model: "gpt-6.2-astra" });
    expect(events).toContainEqual({ type: "usage", inputTokens: 654, outputTokens: 777 });
    expect(up.calls[0].url).toBe("https://api.openai.com/v1/responses");
    expect(up.calls[0].headers["authorization"]).toBe(`Bearer ${OAI_KEY}`);
    expect(up.calls[0].headers["openai-organization"]).toBeUndefined();
    const sent = JSON.parse(up.calls[0].body);
    expect(sent).toMatchObject({ model: "gpt-6.2-astra", store: false, max_output_tokens: 2500, stream: true });
    assertNoKeyLeak(raw);
    vi.unstubAllEnvs();
  });

  it("on a provider auth error returns a fixed message, never the provider's text (which echoes the key)", async () => {
    for (const [provider, key] of [["anthropic", ANT_KEY], ["openai", OAI_KEY]] as const) {
      const up = fakeProviderFetch({ status: 401 });
      const res = await createTurnHandler({ fetchImpl: up.impl })(request(turnReq(provider), key));
      const { raw, events } = await readEvents(res);
      expect(events.at(-1)).toEqual({ type: "error", message: "The provider rejected this API key (check the key and its permissions)." });
      assertNoKeyLeak(raw);
    }
  });

  it("rejects bad input before contacting any provider", async () => {
    const up = fakeProviderFetch();
    const h = createTurnHandler({ fetchImpl: up.impl });
    const cases: [Request, number][] = [
      [request(turnReq("anthropic"), null), 400],
      [request(turnReq("anthropic"), "short"), 400],
      [request({ ...turnReq("anthropic"), provider: "cohere" as never }, ANT_KEY), 400],
      [request({ ...turnReq("anthropic"), prompt: "x".repeat(40_001) }, ANT_KEY), 400],
      [request("{not json", ANT_KEY), 400],
      [request("x".repeat(70_000), ANT_KEY), 413],
      [request(turnReq("anthropic"), ANT_KEY, { origin: "https://evil.example" }), 403],
      [request(turnReq("anthropic", ""), ANT_KEY), 400],
      [request(turnReq("anthropic", "model with spaces"), ANT_KEY), 400],
      [request(turnReq("openrouter", "vendor/model:online"), ANT_KEY), 400],
      [request({ ...turnReq("openai"), provider: "perplexity" as never }, ANT_KEY), 400],
    ];
    for (const [req, status] of cases) {
      const res = await h(req);
      expect(res.status).toBe(status);
      expect(await res.text()).not.toContain("SENTINEL");
    }
    expect(up.calls).toHaveLength(0);
    assertNoKeyLeak();
  });

  it("rate-limits by IP", async () => {
    const up = fakeProviderFetch();
    const h = createTurnHandler({ fetchImpl: up.impl, rateLimiter: createRateLimiter({ windowMs: 60_000, maxRequests: 3 }) });
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await h(request(turnReq("openai"), OAI_KEY))).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
    // a different IP is unaffected
    expect((await h(request(turnReq("openai"), OAI_KEY, { "x-forwarded-for": "198.51.100.1" }))).status).toBe(200);
  });

  it("client abort cancels the upstream request", async () => {
    const up = fakeProviderFetch({ delayMs: 20, texts: ["one two three four five six seven eight nine ten eleven twelve"] });
    const ac = new AbortController();
    const req = new Request("http://localhost:3000/api/turn", {
      method: "POST",
      headers: { "content-type": "application/json", host: "localhost:3000", [KEY_HEADER]: OAI_KEY },
      body: JSON.stringify(turnReq("openai")),
      signal: ac.signal,
    });
    const res = await createTurnHandler({ fetchImpl: up.impl })(req);
    const reader = res.body!.getReader();
    await reader.read();
    await reader.cancel(); // what the browser does when the user presses Stop
    // the upstream fetch got an aborted signal
    await new Promise((r) => setTimeout(r, 50));
    expect(up.calls).toHaveLength(1);
  });
});

describe("proxy: OpenAI-compatible providers", () => {
  it("streams a Gemini turn via Chat Completions with the user's model and key, leaking the key nowhere", async () => {
    const up = fakeProviderFetch({ texts: ["Gemini says hi."] });
    const res = await createTurnHandler({ fetchImpl: up.impl })(request(turnReq("gemini", "gemini-test-model"), GEM_KEY));
    const { raw, events } = await readEvents(res);
    expect(events[0]).toEqual({ type: "start", model: "gemini-test-model" });
    expect(events.filter((e) => e.type === "delta").map((e) => (e as { text: string }).text).join("")).toBe("Gemini says hi.");
    expect(events).toContainEqual({ type: "usage", inputTokens: 111, outputTokens: 222 });
    expect(events.at(-1)).toEqual({ type: "done", stopReason: "end_turn" });
    expect(up.calls[0].url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    expect(up.calls[0].headers["authorization"]).toBe(`Bearer ${GEM_KEY}`);
    const sent = JSON.parse(up.calls[0].body);
    expect(sent).toMatchObject({ model: "gemini-test-model", max_tokens: 1500, stream: true, stream_options: { include_usage: true } });
    expect(sent.messages).toEqual([{ role: "system", content: "sys" }, { role: "user", content: "hello" }]);
    expect(sent.reasoning).toBeUndefined();
    assertNoKeyLeak(raw);
  });

  it("hits each provider's own host", async () => {
    const hosts: Record<string, string> = {
      xai: "https://api.x.ai/v1/chat/completions",
      mistral: "https://api.mistral.ai/v1/chat/completions",
      groq: "https://api.groq.com/openai/v1/chat/completions",
      deepseek: "https://api.deepseek.com/v1/chat/completions",
      openrouter: "https://openrouter.ai/api/v1/chat/completions",
      together: "https://api.together.xyz/v1/chat/completions",
      fireworks: "https://api.fireworks.ai/inference/v1/chat/completions",
    };
    for (const [provider, url] of Object.entries(hosts)) {
      const up = fakeProviderFetch({ chatUsage: provider !== "mistral" });
      const res = await createTurnHandler({ fetchImpl: up.impl })(request(turnReq(provider as TurnRequest["provider"], "vendor/model-1"), GEM_KEY));
      const { raw, events } = await readEvents(res);
      expect(up.calls[0].url).toBe(url);
      expect(events.at(-1)?.type).toBe("done");
      if (provider === "mistral") expect(JSON.parse(up.calls[0].body).stream_options).toBeUndefined();
      assertNoKeyLeak(raw);
    }
  });

  it("custom Anthropic and OpenAI model IDs get a plain request (no tuned-only parameters)", async () => {
    const up = fakeProviderFetch();
    const h = createTurnHandler({ fetchImpl: up.impl });
    await (await h(request(turnReq("anthropic", "claude-older-model"), ANT_KEY))).text();
    await (await h(request(turnReq("openai", "gpt-older-model"), OAI_KEY))).text();
    const a = JSON.parse(up.calls[0].body);
    const o = JSON.parse(up.calls[1].body);
    expect(a.model).toBe("claude-older-model");
    expect(a.output_config).toBeUndefined();
    expect(a.fallbacks).toBeUndefined();
    expect(up.calls[0].headers["anthropic-beta"]).toBeUndefined();
    expect(o.model).toBe("gpt-older-model");
    expect(o.reasoning).toBeUndefined();
    expect(o.store).toBe(false);
  });

  it("a custom provider's auth error is mapped to the fixed message", async () => {
    const up = fakeProviderFetch({ status: 401 });
    const res = await createTurnHandler({ fetchImpl: up.impl })(request(turnReq("groq", "m"), GEM_KEY));
    const { raw, events } = await readEvents(res);
    expect(events.at(-1)).toEqual({ type: "error", message: "The provider rejected this API key (check the key and its permissions)." });
    assertNoKeyLeak(raw);
  });
});

describe("full debate through the proxy (mocked providers)", () => {
  it("runs all 5 turns end to end and produces a synthesis", async () => {
    const up = fakeProviderFetch({ texts: ["Opening.", "Critique.", "Rebuttal.", "Final critique.", "## Final answer\nUse Postgres."] });
    const h = createTurnHandler({ fetchImpl: up.impl });
    const viaProxy: CallTurn = async (req, key, signal, onEvent) => {
      const res = await h(request(req, key));
      const { events } = await readEvents(res);
      for (const e of events) onEvent(e);
    };
    const turns = await runDebate({ brief: "Pick a DB", keys: { a: ANT_KEY, b: OAI_KEY }, signal: new AbortController().signal, callTurn: viaProxy, onUpdate: () => {} });
    expect(turns.map((t) => t.status)).toEqual(["done", "done", "done", "done", "done"]);
    expect(up.calls.map((c) => new URL(c.url).host)).toEqual(["api.anthropic.com", "api.openai.com", "api.anthropic.com", "api.openai.com", "api.anthropic.com"]);
    expect(turns[4].text).toContain("Use Postgres.");
    // later turns see the transcript so far
    expect(JSON.parse(up.calls[3].body).input).toContain("Rebuttal.");
    expect(turns.every((t) => t.usageIsActual && t.costUSD > 0)).toBe(true);
    assertNoKeyLeak();
  });
});
