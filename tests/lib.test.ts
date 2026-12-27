import { describe, expect, it, vi } from "vitest";
import { buildBrief } from "@/lib/brief";
import { CAPS } from "@/lib/config";
import { buildPrompt, planDebate } from "@/lib/debate";
import { DEMO, demoCallTurn } from "@/lib/demo";
import { runDebate, totalCost, type CallTurn, type TurnState } from "@/lib/runDebate";
import { resultToMarkdown } from "@/lib/exportMarkdown";

describe("debate plan", () => {
  it("is exactly 4 alternating debate messages plus 1 synthesis", () => {
    const plan = planDebate();
    expect(plan).toHaveLength(5);
    expect(plan.filter((t) => t.kind === "debate").map((t) => t.slot)).toEqual(["a", "b", "a", "b"]);
    expect(plan.filter((t) => t.kind === "synthesis").map((t) => t.slot)).toEqual(["a"]);
  });

  it("keeps every prompt within the context cap", () => {
    const huge = "x".repeat(30_000);
    const transcript = [0, 1, 2, 3].map((i) => ({ speaker: i % 2 ? "B" : "A", role: "r", text: huge }));
    const p = buildPrompt("b".repeat(CAPS.briefMaxChars + 500), transcript, planDebate()[4]);
    expect(p.length).toBeLessThanOrEqual(CAPS.promptMaxChars);
    expect(p).toContain("Your job now (Synthesis)");
  });
});

describe("brief", () => {
  it("is built client-side from the task and preset", () => {
    const b = buildBrief("Pick a DB", "decide");
    expect(b).toContain("Pick a DB");
    expect(b).toContain("recommendation");
    expect(buildBrief("x", null)).toContain("## Task");
  });
});

function mockCall(delayMs = 1): { call: CallTurn; count: () => number } {
  let n = 0;
  const call: CallTurn = async (req, key, signal, onEvent) => {
    n++;
    expect(key).toMatch(/^test-key-/);
    const wait = () =>
      new Promise<void>((res, rej) => {
        if (signal.aborted) return rej(new Error("aborted"));
        const t = setTimeout(res, delayMs);
        signal.addEventListener("abort", () => { clearTimeout(t); rej(new Error("aborted")); }, { once: true });
      });
    onEvent({ type: "start", model: req.model });
    for (let i = 0; i < 10; i++) {
      await wait();
      onEvent({ type: "delta", text: `word${i} ` });
    }
    onEvent({ type: "usage", inputTokens: 1000, outputTokens: 500 });
    onEvent({ type: "done", stopReason: "end_turn" });
  };
  return { call, count: () => n };
}

const keys = { a: "test-key-a", b: "test-key-b" };

describe("runDebate", () => {
  it("runs the full debate and the cost updates live", async () => {
    const { call, count } = mockCall();
    const costs: number[] = [];
    const turns = await runDebate({ brief: "brief", keys, signal: new AbortController().signal, callTurn: call, onUpdate: (t) => costs.push(totalCost(t)) });
    expect(count()).toBe(5);
    expect(turns.every((t) => t.status === "done" && t.usageIsActual)).toBe(true);
    expect(turns[4].spec.kind).toBe("synthesis");
    expect(turns[4].text).toContain("word9");
    // many distinct increasing values = live updates, not one final number
    expect(new Set(costs).size).toBeGreaterThan(20);
    for (let i = 1; i < costs.length; i++) expect(costs[i]).toBeGreaterThanOrEqual(costs[i - 1] - 1e-9);
    // 2 Claude debate + Claude synthesis at $4/$20, 2 GPT at $8/$40
    expect(totalCost(turns)).toBeCloseTo(3 * (1000 * 4 + 500 * 20) / 1e6 + 2 * (1000 * 8 + 500 * 40) / 1e6, 6);
  });

  it("stop halts the current turn and starts no new ones", async () => {
    const { call, count } = mockCall(5);
    const ac = new AbortController();
    let last: TurnState[] = [];
    const p = runDebate({
      brief: "brief", keys, signal: ac.signal, callTurn: call,
      onUpdate: (t) => {
        last = t;
        if (t[1].status === "running" && t[1].text.includes("word3")) ac.abort();
      },
    });
    const turns = await p;
    expect(count()).toBe(2);
    expect(turns.map((t) => t.status)).toEqual(["done", "stopped", "stopped", "stopped", "stopped"]);
    expect(turns[1].costUSD).toBeGreaterThan(0); // partial output still counted
    expect(last[1].text).toContain("word3");
  });

  it("a failing turn ends the debate without further calls", async () => {
    let n = 0;
    const call: CallTurn = async (_r, _k, _s, onEvent) => {
      n++;
      if (n === 2) onEvent({ type: "error", message: "The provider rejected this API key (check the key and its permissions)." });
      onEvent({ type: "delta", text: "ok" });
    };
    const turns = await runDebate({ brief: "b", keys, signal: new AbortController().signal, callTurn: call, onUpdate: () => {} });
    expect(n).toBe(2);
    expect(turns[1].status).toBe("error");
    expect(turns[1].error).toMatch(/rejected this API key/);
  });
});

describe("no-key demo", () => {
  it("plays the whole recording without any network call", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("XMLHttpRequest", vi.fn());
    vi.stubGlobal("WebSocket", vi.fn());
    vi.stubGlobal("EventSource", vi.fn());
    try {
      const turns = await runDebate({
        brief: buildBrief(DEMO.task, DEMO.preset),
        keys: { a: "", b: "" },
        signal: new AbortController().signal,
        callTurn: demoCallTurn(1000),
        onUpdate: () => {},
      });
      expect(turns.every((t) => t.status === "done")).toBe(true);
      expect(turns[4].text).toContain("Recommendation");
      expect(totalCost(turns)).toBeGreaterThan(0);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(XMLHttpRequest).not.toHaveBeenCalled();
      expect(WebSocket).not.toHaveBeenCalled();
      expect(EventSource).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("custom models", () => {
  it("sends each slot's provider and model, prices from user input, and marks unknown models unpriced", async () => {
    const seen: { provider: string; model: string; key: string }[] = [];
    const call: CallTurn = async (req, key, _s, onEvent) => {
      seen.push({ provider: req.provider, model: req.model, key });
      onEvent({ type: "start", model: req.model });
      onEvent({ type: "delta", text: "hello world" });
      onEvent({ type: "usage", inputTokens: 1_000_000, outputTokens: 1_000_000 });
      onEvent({ type: "done", stopReason: "end_turn" });
    };
    const turns = await runDebate({
      brief: "b",
      debaters: {
        a: { provider: "gemini", model: "gemini-x-pro", price: { input: 1, output: 2 } },
        b: { provider: "openrouter", model: "vendor/some-model", price: null },
      },
      keys: { a: "test-key-gem", b: "test-key-or" },
      signal: new AbortController().signal,
      callTurn: call,
      onUpdate: () => {},
    });
    expect(seen.map((s) => `${s.provider}/${s.model}/${s.key}`)).toEqual([
      "gemini/gemini-x-pro/test-key-gem",
      "openrouter/vendor/some-model/test-key-or",
      "gemini/gemini-x-pro/test-key-gem",
      "openrouter/vendor/some-model/test-key-or",
      "gemini/gemini-x-pro/test-key-gem",
    ]);
    expect(turns[0].priced && turns[0].costUSD).toBe(3); // 1M in at $1 + 1M out at $2
    expect(turns[1].priced).toBe(false);
    expect(turns[1].costUSD).toBe(0);
    expect(totalCost(turns)).toBe(9);
  });
});

describe("copy as Markdown", () => {
  it("puts the synthesis first, then the brief and the full transcript", async () => {
    const turns = await runDebate({
      brief: "## Goal\nPick a DB",
      keys: { a: "", b: "" },
      signal: new AbortController().signal,
      callTurn: demoCallTurn(1000),
      onUpdate: () => {},
    });
    const md = resultToMarkdown("## Goal\nPick a DB", turns, { demo: true, date: new Date("2026-12-07") });
    expect(md.startsWith("# Two Minds debate result (prerecorded demo)\n")).toBe(true);
    expect(md).toContain("- Date: 2026-12-07");
    expect(md).toContain("- Debaters: claude-opus-5-5 (Anthropic) vs gpt-6.2-astra (OpenAI)");
    const order = ["## Synthesized answer", "## Recommendation: start on managed Postgres", "## Task brief", "## Full transcript", "### 1. Opening answer", "### 4. Final critique", "### 5. Synthesis"];
    const idx = order.map((h) => md.indexOf(h));
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect([...idx].sort((x, y) => x - y)).toEqual(idx);
  });

  it("says so when there is no synthesis", () => {
    const md = resultToMarkdown("b", [], {});
    expect(md).toContain("No synthesis");
  });
});
