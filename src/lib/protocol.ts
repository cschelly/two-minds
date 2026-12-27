import type { ProviderId, TurnKind } from "./config";

/** Body of POST /api/turn. The key travels only in the `x-provider-key` header, never in the body. */
export interface TurnRequest {
  provider: ProviderId;
  model: string;
  kind: TurnKind;
  system: string;
  prompt: string;
}

/** One line of the NDJSON stream the proxy returns. */
export type TurnEvent =
  | { type: "start"; model: string }
  | { type: "delta"; text: string }
  | {
      type: "usage";
      inputTokens: number;
      outputTokens: number;
      /** Per-attempt usage when a provider-side fallback ran more than one model. */
      parts?: { model: string; inputTokens: number; outputTokens: number }[];
    }
  | { type: "done"; stopReason: string | null }
  | { type: "error"; message: string };

export const KEY_HEADER = "x-provider-key";
