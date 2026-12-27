"use client";

import { Select, SuggestInput } from "./Select";
import { BLOCKED_MODEL_PATTERNS, type Debater, MODEL_ID_SHAPE, PRICES, PROVIDER_IDS, PROVIDERS, type ProviderId, type Slot } from "@/lib/config";

export interface PriceText {
  input: string;
  output: string;
}

export function modelProblem(model: string): string | null {
  if (!model.trim()) return "Enter a model ID.";
  if (!MODEL_ID_SHAPE.test(model.trim())) return "Model IDs use letters, digits and . _ - : / @ only.";
  if (BLOCKED_MODEL_PATTERNS.some((re) => re.test(model.trim()))) return "Web-search variants are not allowed (no browsing).";
  return null;
}

export function parsePrice(p: PriceText): Debater["price"] {
  const i = Number(p.input);
  const o = Number(p.output);
  if (p.input.trim() === "" || p.output.trim() === "" || !Number.isFinite(i) || !Number.isFinite(o) || i < 0 || o < 0) return null;
  return { input: i, output: o };
}

const KNOWN_MODELS: Partial<Record<ProviderId, string[]>> = {
  anthropic: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  openai: ["gpt-6.2-astra", "gpt-6-astra", "gpt-5.5"],
};

export default function DebaterCard(props: {
  slot: Slot;
  title: string;
  subtitle: string;
  debater: Debater;
  apiKey: string;
  price: PriceText;
  disabled: boolean;
  onProvider: (p: ProviderId) => void;
  onModel: (m: string) => void;
  onKey: (k: string) => void;
  onPrice: (p: PriceText) => void;
}) {
  const { slot, debater, price } = props;
  const info = PROVIDERS[debater.provider];
  const known = PRICES[debater.model.trim()];
  const problem = modelProblem(debater.model);
  return (
    <fieldset className={`debater slot-${slot}`} data-testid={`debater-${slot}`} disabled={props.disabled}>
      <legend>
        <strong>{props.title}</strong> <span className="hint">{props.subtitle}</span>
      </legend>
      <div className="field">
        <span>Provider</span>
        <Select
          label={`Debater ${slot.toUpperCase()} provider`}
          value={debater.provider}
          disabled={props.disabled}
          onChange={(p) => props.onProvider(p)}
          options={PROVIDER_IDS.map((p) => {
            const m = PROVIDERS[p].label.match(/^(.*?)(?: \((.*)\))?$/)!;
            return { value: p, label: m[1], hint: m[2] };
          })}
        />
      </div>
      {/* A div, not a label: a label would forward clicks on the suggestion menu back to the input and reopen it. */}
      <div className="field">
        <span>
          Model ID ·{" "}
          <a href={info.modelsUrl} target="_blank" rel="noreferrer">
            find model IDs
          </a>
        </span>
        <SuggestInput
          label={`Debater ${slot.toUpperCase()} model ID`}
          value={debater.model}
          suggestions={KNOWN_MODELS[debater.provider] ?? []}
          placeholder={debater.provider === "openrouter" ? "vendor/model-name" : "model ID from the provider's docs"}
          onChange={props.onModel}
        />
      </div>
      {problem && debater.model && <p className="error small">{problem}</p>}
      <label className="field">
        <span>{info.label.replace(/ \(.*\)$/, "")} API key</span>
        <input
          aria-label={`Debater ${slot.toUpperCase()} API key`}
          type="password"
          autoComplete="off"
          spellCheck={false}
          data-1p-ignore
          data-lpignore="true"
          placeholder={info.keyPlaceholder}
          value={props.apiKey}
          onChange={(e) => props.onKey(e.target.value)}
        />
      </label>
      <div className="priceRow">
        <span className="hint">Price per 1M tokens</span>
        <label>
          in $
          <input
            aria-label={`Debater ${slot.toUpperCase()} input price`}
            inputMode="decimal"
            placeholder={known ? String(known.input) : "?"}
            value={price.input}
            onChange={(e) => props.onPrice({ ...price, input: e.target.value })}
          />
        </label>
        <label>
          out $
          <input
            aria-label={`Debater ${slot.toUpperCase()} output price`}
            inputMode="decimal"
            placeholder={known ? String(known.output) : "?"}
            value={price.output}
            onChange={(e) => props.onPrice({ ...price, output: e.target.value })}
          />
        </label>
      </div>
      {!known && !parsePrice(price) && !problem && (
        <p className="hint small">No built-in price for this model. Enter its prices to include it in the cost estimate.</p>
      )}
    </fieldset>
  );
}
