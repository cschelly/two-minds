import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../next.config";
import worker, { refuseRedirects } from "../worker/index";

const env = (success = true) => ({
  ASSETS: { fetch: vi.fn(async () => new Response("page")) },
  TURN_LIMIT: { limit: vi.fn(async () => ({ success })) },
});
const post = (headers: Record<string, string> = {}) =>
  new Request("https://twominds.example/api/turn", { method: "POST", headers: { host: "twominds.example", "cf-connecting-ip": "203.0.113.7", ...headers }, body: "{}" });

afterEach(() => vi.unstubAllGlobals());

describe("cloudflare worker", () => {
  it("serves pages from static assets without using the limiter", async () => {
    const e = env();
    expect(await (await worker.fetch(new Request("https://twominds.example/"), e)).text()).toBe("page");
    expect(e.TURN_LIMIT.limit).not.toHaveBeenCalled();
  });
  it("limits by the address Cloudflare reports, not a header the caller can set", async () => {
    const e = env(false);
    const res = await worker.fetch(post({ "x-forwarded-for": "198.51.100.1" }), e);
    expect(res.status).toBe(429);
    expect(e.TURN_LIMIT.limit).toHaveBeenCalledWith({ key: "203.0.113.7" });
  });
  it("only accepts POST, refuses other origins and validates input", async () => {
    expect((await worker.fetch(new Request("https://twominds.example/api/turn"), env())).status).toBe(405);
    expect((await worker.fetch(post({ origin: "https://other.example" }), env())).status).toBe(403);
    expect((await worker.fetch(post(), env())).status).toBe(400);
  });
  it("refuses provider redirects", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://evil.example" } })));
    await expect(refuseRedirects("https://api.openai.com/v1/responses")).rejects.toThrow(/Redirect/);
  });
  it("sends the same security headers as the Node build", async () => {
    const file = readFileSync("public/_headers", "utf8");
    const rules = await nextConfig.headers!();
    for (const { key, value } of rules[0].headers) expect(file).toContain(`${key}: ${value}`);
  });
});
