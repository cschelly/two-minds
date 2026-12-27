import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { type ApiKind, CAPS, PROVIDERS } from "@/lib/config";
import type { TurnEvent, TurnRequest } from "@/lib/protocol";

type Emit = (e: TurnEvent) => void;
type Streamer = (key: string, req: TurnRequest, signal: AbortSignal, emit: Emit, fetchImpl: typeof fetch) => Promise<void>;

// Every client is built per request from the caller's key and dropped when the request ends.
// Base URLs and auth are set explicitly so no server environment variable
// (ANTHROPIC_BASE_URL, ANTHROPIC_AUTH_TOKEN, OPENAI_BASE_URL, OPENAI_ORG_ID, …) can redirect or add credentials.
// SDK logging is forced off. Retries are off: a retry would bill the user twice without them seeing it.

const COMMON = { maxRetries: 0, timeout: 180_000, logLevel: "off" as const };

// Models we have tuned request settings for. Any other model ID gets a plain request,
// because these extra parameters are rejected by many older or third-party models.
const ANTHROPIC_TUNED = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);
const OPENAI_REASONING_TUNED = new Set(["gpt-6.2-astra", "gpt-6-astra"]);

const effortFor = (kind: TurnRequest["kind"]) => (kind === "synthesis" ? "medium" : "low");

const streamAnthropic: Streamer = async (key, req, signal, emit, fetchImpl) => {
  const client = new Anthropic({ apiKey: key, authToken: null, baseURL: PROVIDERS.anthropic.baseURL, fetch: fetchImpl, ...COMMON });
  const tuned = ANTHROPIC_TUNED.has(req.model);
  const stream = client.beta.messages.stream(
    {
      model: req.model,
      max_tokens: CAPS.maxOutputTokens[req.kind],
      system: req.system,
      messages: [{ role: "user", content: req.prompt }],
      ...(tuned
        ? {
            // Thinking stays adaptive (these models don't allow turning it off); effort keeps it short.
            output_config: { effort: effortFor(req.kind) },
            // If a safety classifier declines, let the API retry on its recommended fallback model.
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default" as const,
          }
        : {}),
    },
    { signal },
  );
  for await (const ev of stream) {
    if (ev.type === "message_start") emit({ type: "start", model: ev.message.model });
    else if (ev.type === "content_block_start" && (ev.content_block.type as string) === "fallback")
      emit({ type: "delta", text: "\n\n[The provider switched this reply to its fallback model.]\n\n" });
    else if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") emit({ type: "delta", text: ev.delta.text });
  }
  const final = await stream.finalMessage();
  const iterations = (final.usage.iterations ?? []) as Array<{
    model?: string | null;
    input_tokens?: number;
    output_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
  }>;
  const parts = iterations
    .filter((i) => i.model)
    .map((i) => ({
      model: i.model as string,
      inputTokens: (i.input_tokens ?? 0) + (i.cache_creation_input_tokens ?? 0) + (i.cache_read_input_tokens ?? 0),
      outputTokens: i.output_tokens ?? 0,
    }));
  emit({
    type: "usage",
    inputTokens: final.usage.input_tokens + (final.usage.cache_creation_input_tokens ?? 0) + (final.usage.cache_read_input_tokens ?? 0),
    outputTokens: final.usage.output_tokens,
    ...(parts.length > 1 ? { parts } : {}),
  });
  emit({ type: "done", stopReason: final.stop_reason });
};

function openaiClient(key: string, baseURL: string, fetchImpl: typeof fetch) {
  return new OpenAI({ apiKey: key, organization: null, project: null, baseURL, fetch: fetchImpl, ...COMMON });
}

/** OpenAI itself, via the Responses API. */
const streamOpenAIResponses: Streamer = async (key, req, signal, emit, fetchImpl) => {
  const client = openaiClient(key, PROVIDERS[req.provider].baseURL, fetchImpl);
  const stream = await client.responses.create(
    {
      model: req.model,
      instructions: req.system,
      input: req.prompt,
      max_output_tokens: CAPS.maxOutputTokens[req.kind],
      ...(OPENAI_REASONING_TUNED.has(req.model) ? { reasoning: { effort: effortFor(req.kind) } } : {}),
      store: false, // the Responses API stores responses by default; opt out
      stream: true,
    },
    { signal },
  );
  for await (const ev of stream) {
    switch (ev.type) {
      case "response.created":
        emit({ type: "start", model: ev.response.model });
        break;
      case "response.output_text.delta":
        emit({ type: "delta", text: ev.delta });
        break;
      case "response.completed":
      case "response.incomplete": {
        const u = ev.response.usage;
        if (u) emit({ type: "usage", inputTokens: u.input_tokens, outputTokens: u.output_tokens });
        emit({
          type: "done",
          stopReason: ev.type === "response.completed" ? "end_turn" : (ev.response.incomplete_details?.reason ?? "incomplete"),
        });
        break;
      }
      case "response.failed":
      case "error":
        throw new Error("provider_failed");
    }
  }
};

/** Any OpenAI-compatible Chat Completions API on the allowlist (Gemini, xAI, Mistral, Groq, …). */
const streamOpenAIChat: Streamer = async (key, req, signal, emit, fetchImpl) => {
  const info = PROVIDERS[req.provider];
  const client = openaiClient(key, info.baseURL, fetchImpl);
  const stream = await client.chat.completions.create(
    {
      model: req.model,
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: req.prompt },
      ],
      max_tokens: CAPS.maxOutputTokens[req.kind],
      stream: true,
      ...(info.streamUsage ? { stream_options: { include_usage: true } } : {}),
    },
    { signal },
  );
  let started = false;
  let finish: string | null = null;
  for await (const chunk of stream) {
    if (!started) {
      emit({ type: "start", model: chunk.model || req.model });
      started = true;
    }
    const choice = chunk.choices?.[0];
    const text = choice?.delta?.content;
    if (text) emit({ type: "delta", text });
    if (choice?.finish_reason) finish = choice.finish_reason;
    if (chunk.usage) emit({ type: "usage", inputTokens: chunk.usage.prompt_tokens ?? 0, outputTokens: chunk.usage.completion_tokens ?? 0 });
  }
  if (!started) emit({ type: "start", model: req.model });
  emit({ type: "done", stopReason: finish === "stop" ? "end_turn" : finish });
};

export const STREAMERS: Record<ApiKind, Streamer> = {
  anthropic: streamAnthropic,
  "openai-responses": streamOpenAIResponses,
  "openai-chat": streamOpenAIChat,
};
