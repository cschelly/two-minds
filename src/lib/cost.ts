import { PRICES } from "./config";

export type Price = { input: number; output: number };

/** Rough token estimate used until the provider reports real usage (about 4 chars per token). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** A user-entered price wins; otherwise the built-in table; otherwise null (unpriced). */
export function resolvePrice(model: string, override?: Price | null): Price | null {
  if (override && Number.isFinite(override.input) && Number.isFinite(override.output)) return override;
  return PRICES[model] ?? null;
}

export function costUSD(price: Price | null, inputTokens: number, outputTokens: number): number {
  if (!price) return 0;
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}

export function formatUSD(v: number): string {
  if (v === 0) return "$0.00";
  if (v < 0.01) return `$${v.toFixed(4)}`;
  return `$${v.toFixed(3)}`;
}
