// Single source of truth for providers, models, prices and hard caps.
// The server enforces every cap here; the client only mirrors them for display.

export type ProviderId =
  | "anthropic"
  | "openai"
  | "gemini"
  | "xai"
  | "mistral"
  | "groq"
  | "deepseek"
  | "openrouter"
  | "together"
  | "fireworks";

/** Which wire protocol a provider speaks. */
export type ApiKind = "anthropic" | "openai-responses" | "openai-chat";
export type TurnKind = "debate" | "synthesis";
export type Slot = "a" | "b";

export interface ProviderInfo {
  label: string;
  api: ApiKind;
  baseURL: string;
  keyPlaceholder: string;
  modelsUrl: string; // where users find model IDs
  defaultModel?: string;
  /** Ask for token usage at the end of an OpenAI-compatible stream. */
  streamUsage?: boolean;
}

// The proxy can reach these hosts and nothing else. Providers with built-in web search
// (for example Perplexity) are left out on purpose: the app promises "no browsing".
// Self-hosters can add an OpenAI-compatible provider by adding an entry here.
export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  anthropic: {
    label: "Anthropic",
    api: "anthropic",
    baseURL: "https://api.anthropic.com",
    keyPlaceholder: "sk-ant-…",
    modelsUrl: "https://platform.claude.com/docs/en/about-claude/models/overview",
    defaultModel: "claude-opus-5-5",
  },
  openai: {
    label: "OpenAI",
    api: "openai-responses",
    baseURL: "https://api.openai.com/v1",
    keyPlaceholder: "sk-…",
    modelsUrl: "https://developers.openai.com/api/docs/models",
    defaultModel: "gpt-6.2-astra",
  },
  gemini: {
    label: "Google Gemini",
    api: "openai-chat",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    keyPlaceholder: "AIza…",
    modelsUrl: "https://ai.google.dev/gemini-api/docs/models",
    streamUsage: true,
  },
  xai: {
    label: "xAI",
    api: "openai-chat",
    baseURL: "https://api.x.ai/v1",
    keyPlaceholder: "xai-…",
    modelsUrl: "https://docs.x.ai/docs/models",
    streamUsage: true,
  },
  mistral: {
    label: "Mistral",
    api: "openai-chat",
    baseURL: "https://api.mistral.ai/v1",
    keyPlaceholder: "Mistral API key",
    modelsUrl: "https://docs.mistral.ai/getting-started/models/",
    streamUsage: false, // Mistral sends usage in the last chunk without being asked
  },
  groq: {
    label: "Groq",
    api: "openai-chat",
    baseURL: "https://api.groq.com/openai/v1",
    keyPlaceholder: "gsk_…",
    modelsUrl: "https://console.groq.com/docs/models",
    streamUsage: true,
  },
  deepseek: {
    label: "DeepSeek",
    api: "openai-chat",
    baseURL: "https://api.deepseek.com/v1",
    keyPlaceholder: "sk-…",
    modelsUrl: "https://api-docs.deepseek.com/quick_start/pricing",
    streamUsage: true,
  },
  openrouter: {
    label: "OpenRouter (many models)",
    api: "openai-chat",
    baseURL: "https://openrouter.ai/api/v1",
    keyPlaceholder: "sk-or-…",
    modelsUrl: "https://openrouter.ai/models",
    streamUsage: true,
  },
  together: {
    label: "Together AI",
    api: "openai-chat",
    baseURL: "https://api.together.xyz/v1",
    keyPlaceholder: "Together API key",
    modelsUrl: "https://docs.together.ai/docs/serverless-models",
    streamUsage: true,
  },
  fireworks: {
    label: "Fireworks AI",
    api: "openai-chat",
    baseURL: "https://api.fireworks.ai/inference/v1",
    keyPlaceholder: "fw_…",
    modelsUrl: "https://fireworks.ai/models",
    streamUsage: true,
  },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];

/** Exact origins the proxy may reach, derived from the provider list. */
export const ALLOWED_ORIGINS: readonly string[] = [...new Set(PROVIDER_IDS.map((p) => new URL(PROVIDERS[p].baseURL).origin))];

/** Model IDs: letters, digits and . _ - : / @ (OpenRouter uses "vendor/model:variant"). */
export const MODEL_ID_SHAPE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,119}$/;
/** OpenRouter's ":online" variants add web search, which this app does not allow. */
export const BLOCKED_MODEL_PATTERNS = [/:online$/i];

export interface Debater {
  provider: ProviderId;
  model: string;
  /** USD per 1M tokens, used only for the cost estimate. */
  price?: { input: number; output: number } | null;
}

export const DEFAULT_DEBATERS: Record<Slot, Debater> = {
  a: { provider: "anthropic", model: "claude-opus-5-5" },
  b: { provider: "openai", model: "gpt-6.2-astra" },
};

// USD per 1M tokens, checked against the providers' published pricing on 2026-12-05.
// Other models are priced from what the user enters; if they enter nothing, the turn is
// shown as unpriced rather than guessed.
export const PRICES: Record<string, { input: number; output: number }> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-opus-5": { input: 5, output: 25 },
  "claude-opus-4-8": { input: 5, output: 25 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "gpt-6.2-astra": { input: 8, output: 40 },
  "gpt-6-astra": { input: 10, output: 50 },
  "gpt-5.5": { input: 5, output: 30 },
};

export const CAPS = {
  debateMessages: 4, // exactly 4 debate messages ...
  synthesisMessages: 1, // ... plus 1 synthesis. Never more.
  briefMaxChars: 12_000, // editable brief (about 3k tokens)
  systemMaxChars: 2_000,
  promptMaxChars: 40_000, // brief + transcript sent per call: the context cap (about 10k tokens)
  maxOutputTokens: { debate: 1_500, synthesis: 2_500 } as Record<TurnKind, number>,
  requestBodyMaxBytes: 64_000,
};

export const RATE_LIMIT = {
  windowMs: 60_000,
  maxRequests: 12, // one debate = 5 calls, so about 2 debates per minute per IP
};

export const CONTACT_FORM_URL = "https://formspree.io/f/xvkrgogn";

export function providerLabel(d: Debater): string {
  return `${d.model} (${PROVIDERS[d.provider].label.replace(/ \(.*\)$/, "")})`;
}
