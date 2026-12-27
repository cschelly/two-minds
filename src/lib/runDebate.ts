import { DEFAULT_DEBATERS, type Debater, providerLabel, type Slot } from "./config";
import { costUSD, estimateTokens, resolvePrice } from "./cost";
import { buildPrompt, planDebate, systemPrompt, type TranscriptEntry, type TurnSpec } from "./debate";
import { KEY_HEADER, type TurnEvent, type TurnRequest } from "./protocol";

export type TurnStatus = "pending" | "running" | "done" | "stopped" | "error";

export interface TurnState {
  spec: TurnSpec;
  debater: Debater;
  status: TurnStatus;
  model: string; // the model that actually answered (may differ after a provider-side fallback)
  text: string;
  inputTokens: number;
  outputTokens: number;
  usageIsActual: boolean; // false while we are still estimating from characters
  costUSD: number;
  priced: boolean; // false when we have no price for this model
  stopReason?: string | null;
  error?: string;
}

export type CallTurn = (
  req: TurnRequest,
  key: string,
  signal: AbortSignal,
  onEvent: (e: TurnEvent) => void,
) => Promise<void>;

/** Default transport: POST to our own stateless proxy and read its NDJSON stream. */
export const fetchTurn: CallTurn = async (req, key, signal, onEvent) => {
  const res = await fetch("/api/turn", {
    method: "POST",
    headers: { "content-type": "application/json", [KEY_HEADER]: key },
    body: JSON.stringify(req),
    signal,
    cache: "no-store",
  });
  if (!res.ok || !res.body) {
    let msg = `Proxy error (${res.status})`;
    try {
      const j = await res.json();
      if (j?.error) msg = j.error;
    } catch {}
    throw new Error(msg);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) onEvent(JSON.parse(line) as TurnEvent);
    }
  }
  if (buf.trim()) onEvent(JSON.parse(buf) as TurnEvent);
};

export interface RunOptions {
  brief: string;
  debaters?: Record<Slot, Debater>;
  keys: Record<Slot, string>;
  signal: AbortSignal;
  onUpdate: (turns: TurnState[]) => void;
  callTurn?: CallTurn;
}

export function initialTurns(debaters: Record<Slot, Debater> = DEFAULT_DEBATERS): TurnState[] {
  return planDebate().map((spec) => {
    const d = debaters[spec.slot];
    return {
      spec,
      debater: d,
      status: "pending",
      model: d.model,
      text: "",
      inputTokens: 0,
      outputTokens: 0,
      usageIsActual: false,
      costUSD: 0,
      priced: resolvePrice(d.model, d.price) !== null,
    };
  });
}

export function totalCost(turns: TurnState[]): number {
  return turns.reduce((s, t) => s + t.costUSD, 0);
}

/**
 * Runs the fixed 4+1 debate. Stopping aborts the in-flight request and starts no new turn.
 * Returns the final turn states.
 */
export async function runDebate(opts: RunOptions): Promise<TurnState[]> {
  const call = opts.callTurn ?? fetchTurn;
  const debaters = opts.debaters ?? DEFAULT_DEBATERS;
  const turns = initialTurns(debaters);
  const emit = () => opts.onUpdate(turns.map((t) => ({ ...t })));
  const transcript: TranscriptEntry[] = [];
  emit();

  for (const turn of turns) {
    if (opts.signal.aborted) {
      turn.status = "stopped";
      continue;
    }
    const d = turn.debater;
    const system = systemPrompt(turn.spec, d);
    const prompt = buildPrompt(opts.brief, transcript, turn.spec);
    turn.status = "running";
    turn.inputTokens = estimateTokens(system + prompt);
    let parts: { model: string; inputTokens: number; outputTokens: number }[] | undefined;
    const reprice = () => {
      // A user-entered price applies to the model they chose; a provider-side fallback
      // model is priced from the built-in table.
      const priceOf = (m: string) => resolvePrice(m, m === d.model ? d.price : null);
      if (parts?.length) {
        turn.priced = parts.every((p) => priceOf(p.model) !== null);
        turn.costUSD = parts.reduce((s, p) => s + costUSD(priceOf(p.model), p.inputTokens, p.outputTokens), 0);
      } else {
        const price = priceOf(turn.model) ?? priceOf(d.model);
        turn.priced = price !== null;
        turn.costUSD = costUSD(price, turn.inputTokens, turn.outputTokens);
      }
    };
    reprice();
    emit();

    try {
      await call(
        { provider: d.provider, model: d.model, kind: turn.spec.kind, system, prompt },
        opts.keys[turn.spec.slot],
        opts.signal,
        (e) => {
          switch (e.type) {
            case "start":
              turn.model = e.model || d.model;
              break;
            case "delta":
              turn.text += e.text;
              // Visible text only; hidden reasoning tokens arrive with the real usage numbers.
              if (!turn.usageIsActual) turn.outputTokens = estimateTokens(turn.text);
              break;
            case "usage":
              turn.inputTokens = e.inputTokens;
              turn.outputTokens = e.outputTokens;
              turn.usageIsActual = true;
              parts = e.parts;
              break;
            case "done":
              turn.stopReason = e.stopReason;
              break;
            case "error":
              throw new Error(e.message);
          }
          reprice();
          emit();
        },
      );
      turn.status = opts.signal.aborted ? "stopped" : "done";
      if (turn.stopReason === "refusal") {
        turn.status = "error";
        turn.error = "The model declined this request.";
      }
    } catch (err) {
      if (opts.signal.aborted) {
        turn.status = "stopped";
      } else {
        turn.status = "error";
        turn.error = err instanceof Error ? err.message : String(err);
      }
    }
    emit();
    if (turn.status !== "done") {
      // A failed or stopped turn ends the debate: no further calls are made.
      for (const rest of turns) if (rest.status === "pending") rest.status = "stopped";
      emit();
      break;
    }
    transcript.push({ speaker: providerLabel(d), role: turn.spec.role, text: turn.text });
  }
  return turns.map((t) => ({ ...t }));
}
