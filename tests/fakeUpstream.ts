// Fake provider endpoints that speak the real SSE wire formats, so the real SDKs run end to end.

const sse = (events: { event: string; data: unknown }[]) =>
  events.map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`).join("");

function streamBody(text: string, delayMs = 0): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const chunks = text.split(/(?<=\n\n)/);
  return new ReadableStream({
    async pull(c) {
      const next = chunks.shift();
      if (next === undefined) return c.close();
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      c.enqueue(enc.encode(next));
    },
  });
}

export function anthropicSSE(text: string, model = "claude-opus-5-5") {
  const words = text.match(/\S+\s*/g) ?? [];
  return sse([
    {
      event: "message_start",
      data: {
        type: "message_start",
        message: {
          id: "msg_1", type: "message", role: "assistant", model, content: [],
          stop_reason: null, stop_sequence: null,
          usage: { input_tokens: 321, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        },
      },
    },
    { event: "content_block_start", data: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } },
    ...words.map((w) => ({
      event: "content_block_delta",
      data: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: w } },
    })),
    { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
    {
      event: "message_delta",
      data: { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 555 } },
    },
    { event: "message_stop", data: { type: "message_stop" } },
  ]);
}

export function openaiSSE(text: string, model = "gpt-6.2-astra") {
  const words = text.match(/\S+\s*/g) ?? [];
  const resp = (status: string, extra: object = {}) => ({
    id: "resp_1", object: "response", model, status, output: [], ...extra,
  });
  let seq = 0;
  return sse([
    { event: "response.created", data: { type: "response.created", sequence_number: seq++, response: resp("in_progress") } },
    ...words.map((w) => ({
      event: "response.output_text.delta",
      data: { type: "response.output_text.delta", sequence_number: seq++, item_id: "m1", output_index: 0, content_index: 0, delta: w },
    })),
    {
      event: "response.completed",
      data: {
        type: "response.completed",
        sequence_number: seq++,
        response: resp("completed", {
          usage: { input_tokens: 654, output_tokens: 777, total_tokens: 1431, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 300 } },
        }),
      },
    },
  ]);
}

export function chatSSE(text: string, model: string, withUsage = true) {
  const words = text.match(/\S+\s*/g) ?? [];
  const chunk = (delta: object, finish: string | null = null, usage: object | null = null) =>
    `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model, choices: usage ? [] : [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`;
  return (
    chunk({ role: "assistant", content: "" }) +
    words.map((w) => chunk({ content: w })).join("") +
    chunk({}, "stop") +
    (withUsage ? chunk({}, null, { prompt_tokens: 111, completion_tokens: 222, total_tokens: 333 }) : "") +
    "data: [DONE]\n\n"
  );
}

export interface Captured {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** A fetch replacement that records outbound calls and answers like the providers would. */
export function fakeProviderFetch(opts: { status?: number; delayMs?: number; texts?: string[]; chatUsage?: boolean } = {}) {
  const calls: Captured[] = [];
  let n = 0;
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    calls.push({ url, headers, body: typeof init?.body === "string" ? init.body : "" });
    if (opts.status && opts.status !== 200) {
      const kind = url.includes("anthropic") ? { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } } : { error: { message: `Incorrect API key provided: ${headers["authorization"]}`, type: "invalid_request_error" } };
      return new Response(JSON.stringify(kind), { status: opts.status, headers: { "content-type": "application/json" } });
    }
    const text = opts.texts?.[n++ % opts.texts.length] ?? `Reply number ${n} with **some** content.`;
    const sentModel = typeof init?.body === "string" ? (JSON.parse(init.body).model as string) : "m";
    const body = url.includes("api.anthropic.com")
      ? anthropicSSE(text, sentModel)
      : url.endsWith("/responses")
        ? openaiSSE(text, sentModel)
        : chatSSE(text, sentModel, opts.chatUsage ?? true);
    const signal = init?.signal;
    const stream = streamBody(body, opts.delayMs);
    signal?.addEventListener("abort", () => stream.cancel().catch(() => {}));
    return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  return { impl, calls };
}
