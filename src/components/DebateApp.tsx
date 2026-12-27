"use client";

import { type ReactNode, useRef, useState } from "react";
import { buildBrief, PRESETS, type PresetId } from "@/lib/brief";
import { CAPS, DEFAULT_DEBATERS, type Debater, providerLabel, PROVIDERS, type ProviderId, type Slot } from "@/lib/config";
import { costUSD, formatUSD, resolvePrice } from "@/lib/cost";
import { planDebate } from "@/lib/debate";
import { DEMO, demoCallTurn } from "@/lib/demo";
import { resultToMarkdown } from "@/lib/exportMarkdown";
import { initialTurns, runDebate, totalCost, type TurnState } from "@/lib/runDebate";
import ContactDialog from "./ContactDialog";
import DebaterCard, { modelProblem, parsePrice, type PriceText } from "./DebaterCard";
import { Markdown } from "./Markdown";

type Mode = "idle" | "live" | "demo";

// Public source repo, used for the one-click deploy button. Set at build time.
const REPO_URL = process.env.NEXT_PUBLIC_REPO_URL ?? "";

/** Worst case if every turn used its full context and output caps; null if a model has no price. */
function maxPossibleCost(debaters: Record<Slot, Debater>): number | null {
  let total = 0;
  for (const t of planDebate()) {
    const d = debaters[t.slot];
    const price = resolvePrice(d.model, d.price);
    if (!price) return null;
    total += costUSD(price, Math.ceil((CAPS.promptMaxChars + CAPS.systemMaxChars) / 4), CAPS.maxOutputTokens[t.kind]);
  }
  return total;
}

const STATUS_LABEL: Record<TurnState["status"], string> = {
  pending: "Waiting",
  running: "Writing…",
  done: "Done",
  stopped: "Stopped",
  error: "Error",
};

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for browsers that block the async clipboard API.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

const EMPTY_PRICE: PriceText = { input: "", output: "" };

/** `children` is server-rendered page content shown above the footer. */
export default function DebateApp({ children }: { children?: ReactNode }) {
  // Keys live only in React state: in this tab's memory, never in localStorage, cookies or the URL.
  const [keys, setKeys] = useState<Record<Slot, string>>({ a: "", b: "" });
  const [setup, setSetup] = useState<Record<Slot, { provider: ProviderId; model: string }>>({
    a: { ...DEFAULT_DEBATERS.a },
    b: { ...DEFAULT_DEBATERS.b },
  });
  const [prices, setPrices] = useState<Record<Slot, PriceText>>({ a: EMPTY_PRICE, b: EMPTY_PRICE });
  const [preset, setPreset] = useState<PresetId | null>(null);
  const [task, setTask] = useState("");
  const [brief, setBrief] = useState("");
  const [runBrief, setRunBrief] = useState("");
  const [turns, setTurns] = useState<TurnState[]>([]);
  const [mode, setMode] = useState<Mode>("idle");
  const [running, setRunning] = useState(false);
  const [stopRequested, setStopRequested] = useState(false);
  const [copied, setCopied] = useState<"idle" | "ok" | "fail">("idle");
  const abortRef = useRef<AbortController | null>(null);

  const debaters: Record<Slot, Debater> = {
    a: { provider: setup.a.provider, model: setup.a.model.trim(), price: parsePrice(prices.a) },
    b: { provider: setup.b.provider, model: setup.b.model.trim(), price: parsePrice(prices.b) },
  };
  const maxCost = maxPossibleCost(debaters);
  const spent = totalCost(turns);
  const started = turns.filter((t) => t.status === "running" || t.status === "done" || t.status === "error" || t.text.length > 0);
  const allActual = started.length > 0 && started.every((t) => t.usageIsActual);
  const anyUnpriced = started.some((t) => !t.priced);
  const synthesis = turns.find((t) => t.spec.kind === "synthesis");
  const hasKeys = keys.a.trim().length > 0 && keys.b.trim().length > 0;
  const modelsOk = !modelProblem(setup.a.model) && !modelProblem(setup.b.model);
  const briefTooLong = brief.length > CAPS.briefMaxChars;
  const canRun = hasKeys && modelsOk && brief.trim().length > 0 && !briefTooLong && !running;
  const hasResult = turns.some((t) => t.text.trim().length > 0);

  function choosePreset(id: PresetId) {
    setPreset(id === preset ? null : id);
  }

  function setProvider(slot: Slot, provider: ProviderId) {
    // Switching provider clears that slot's key, so a key is never sent to the wrong provider.
    setSetup((s) => ({ ...s, [slot]: { provider, model: PROVIDERS[provider].defaultModel ?? "" } }));
    setKeys((k) => ({ ...k, [slot]: "" }));
    setPrices((p) => ({ ...p, [slot]: EMPTY_PRICE }));
  }

  async function start(kind: "live" | "demo") {
    const ac = new AbortController();
    abortRef.current = ac;
    setMode(kind);
    setRunning(true);
    setStopRequested(false);
    setCopied("idle");
    let b = brief;
    const runWith = kind === "demo" ? DEFAULT_DEBATERS : debaters;
    if (kind === "demo") {
      b = buildBrief(DEMO.task, DEMO.preset);
      setPreset(DEMO.preset);
      setTask(DEMO.task);
      setBrief(b);
    }
    setRunBrief(b);
    setTurns(initialTurns(runWith));
    try {
      await runDebate({
        brief: b,
        debaters: runWith,
        keys: kind === "demo" ? { a: "", b: "" } : { a: keys.a.trim(), b: keys.b.trim() },
        signal: ac.signal,
        onUpdate: setTurns,
        callTurn: kind === "demo" ? demoCallTurn() : undefined,
      });
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  }

  function stop() {
    setStopRequested(true);
    abortRef.current?.abort();
  }

  async function copyMarkdown() {
    const ok = await copyText(resultToMarkdown(runBrief, turns, { demo: mode === "demo" }));
    setCopied(ok ? "ok" : "fail");
    setTimeout(() => setCopied("idle"), 2500);
  }

  return (
    <main className="wrap">
      <header className="hero">
        <div className="heroTop">
          <h1>Two Minds</h1>
          <ContactDialog />
        </div>
        <p className="lede">
          Describe a task. Two AI models critique each other for four messages, then one writes a synthesized answer.
          You get the answer and the full transcript, using your own API keys. By default it&apos;s{" "}
          {providerLabel(DEFAULT_DEBATERS.a)} vs {providerLabel(DEFAULT_DEBATERS.b)}, and you can swap in other models.
        </p>
        <p className="links">
          <button className="linklike" onClick={() => start("demo")} disabled={running}>
            ▶ Watch a prerecorded demo (no keys, no API calls)
          </button>
          <span aria-hidden> · </span>
          <a href="#self-host">Self-host it (one-click deploy)</a>
        </p>
      </header>

      <section className="card" aria-labelledby="keys-h">
        <h2 id="keys-h">1. Models and API keys</h2>
        <div className="grid2">
          {(["a", "b"] as Slot[]).map((slot) => (
            <DebaterCard
              key={slot}
              slot={slot}
              title={slot === "a" ? "Debater A" : "Debater B"}
              subtitle={slot === "a" ? "opens, revises, writes the synthesis" : "critiques"}
              debater={debaters[slot]}
              apiKey={keys[slot]}
              price={prices[slot]}
              disabled={running}
              onProvider={(p) => setProvider(slot, p)}
              onModel={(m) => setSetup((s) => ({ ...s, [slot]: { ...s[slot], model: m } }))}
              onKey={(k) => setKeys((all) => ({ ...all, [slot]: k }))}
              onPrice={(p) => setPrices((all) => ({ ...all, [slot]: p }))}
            />
          ))}
        </div>
        <p className="note">
          <strong>Transiently processed, never stored.</strong> Keys stay in this tab&apos;s memory only (not in
          localStorage, cookies or the URL) and disappear when you close or reload it. Each request passes your key
          through a stateless proxy straight to the provider you picked; the proxy can only reach a fixed list of
          provider APIs, keeps nothing, and logs no request bodies or headers.{" "}
          <button className="linklike" onClick={() => setKeys({ a: "", b: "" })}>
            Clear keys now
          </button>
        </p>
      </section>

      <section className="card" aria-labelledby="task-h">
        <h2 id="task-h">2. Your task</h2>
        <div className="presets" role="group" aria-label="Presets">
          {(Object.keys(PRESETS) as PresetId[]).map((id) => (
            <button key={id} className={preset === id ? "chip on" : "chip"} aria-pressed={preset === id} onClick={() => choosePreset(id)}>
              {PRESETS[id].label}
            </button>
          ))}
        </div>
        <textarea
          aria-label="Task"
          rows={6}
          value={task}
          placeholder={preset ? PRESETS[preset].placeholder : "Describe what you want the two models to work on…"}
          onChange={(e) => setTask(e.target.value)}
        />
        <div className="row">
          <button onClick={() => setBrief(buildBrief(task, preset))} disabled={!task.trim() || running}>
            Build brief
          </button>
          <span className="hint">Built in your browser. No model call, no clarifying questions.</span>
        </div>

        {brief && (
          <>
            <label className="field">
              <span>
                Task brief (edit freely) · {brief.length.toLocaleString()} / {CAPS.briefMaxChars.toLocaleString()} chars
              </span>
              <textarea aria-label="Task brief" rows={10} value={brief} onChange={(e) => setBrief(e.target.value)} className={briefTooLong ? "bad" : ""} />
            </label>
            {briefTooLong && <p className="error">The brief is over the {CAPS.briefMaxChars.toLocaleString()}-character cap.</p>}
          </>
        )}
      </section>

      <section className="card" aria-labelledby="run-h">
        <h2 id="run-h">3. Run the debate</h2>
        <ul className="caps">
          <li>Hard cap: 4 debate messages + 1 synthesis, then it stops.</li>
          <li>
            Each message is capped at {CAPS.maxOutputTokens.debate.toLocaleString()} output tokens (synthesis{" "}
            {CAPS.maxOutputTokens.synthesis.toLocaleString()}); context per call is capped at about{" "}
            {Math.round(CAPS.promptMaxChars / 4 / 1000)}k tokens.
          </li>
          <li>No browsing, no file uploads, no accounts.</li>
        </ul>
        <div className="row">
          <button className="primary" onClick={() => start("live")} disabled={!canRun}>
            Run debate
          </button>
          <button className="danger" onClick={stop} disabled={!running}>
            ■ Stop
          </button>
          <span className="hint">
            {!hasKeys ? "Add both keys to run a live debate." : !modelsOk ? "Check the model IDs." : !brief.trim() ? "Build a brief first." : ""}
          </span>
        </div>

        <div className="cost" aria-live="polite">
          <div>
            <span className="costLabel">{mode === "demo" ? "Example cost of this recorded run" : "Estimated cost so far"}</span>
            <span className="costValue" data-testid="cost">
              {formatUSD(spent)}
            </span>
            <span className="costSub">
              {started.length === 0
                ? ""
                : anyUnpriced
                  ? "excludes models with no price set"
                  : allActual
                    ? "from provider-reported usage"
                    : "live estimate"}
            </span>
          </div>
          <div>
            <span className="costLabel">Most a debate can cost</span>
            <span className="costValue muted" data-testid="max-cost">
              {maxCost === null ? "—" : formatUSD(maxCost)}
            </span>
            <span className="costSub">{maxCost === null ? "set prices for both models to see this" : "if every cap is hit"}</span>
          </div>
        </div>
        <p className="note">
          The estimate counts streamed text as it arrives and switches to the provider&apos;s reported token usage when
          each message finishes (that includes hidden reasoning tokens, where the provider reports them). Your provider
          bill is the final word. <strong>Stop</strong> cancels the current message and starts no new ones, but tokens
          already generated, including a partial message, are still billed by the provider.
        </p>
        {stopRequested && !running && <p className="warn">Stopped. No further turns were started.</p>}
      </section>

      {turns.length > 0 && (
        <section aria-labelledby="out-h">
          <div className="outHead">
            <h2 id="out-h" className="outH">
              Result {mode === "demo" && <span className="badge">Prerecorded demo</span>}
            </h2>
            <button onClick={copyMarkdown} disabled={!hasResult} data-testid="copy-md">
              {copied === "ok" ? "Copied ✓" : copied === "fail" ? "Copy failed" : "Copy as Markdown"}
            </button>
          </div>
          {synthesis && (synthesis.status === "done" || synthesis.status === "running") && (
            <article className="card synth" data-testid="synthesis">
              <header className="turnHead">
                <strong>Synthesized answer</strong>
                <span>{synthesis.model}</span>
              </header>
              <Markdown text={synthesis.text} />
            </article>
          )}
          <h3 className="outH3">Full transcript</h3>
          <ol className="transcript" data-testid="transcript">
            {turns.map((t) => (
              <li key={t.spec.index} className={`turn slot-${t.spec.slot} ${t.status}`}>
                <header className="turnHead">
                  <strong>
                    {t.spec.index + 1}. {t.spec.role}
                  </strong>
                  <span>{t.model}</span>
                  <span className="status">{STATUS_LABEL[t.status]}</span>
                  <span className="tok">
                    {t.inputTokens.toLocaleString()} in / {t.outputTokens.toLocaleString()} out
                    {t.usageIsActual ? "" : " (est.)"} · {t.priced ? formatUSD(t.costUSD) : "unpriced"}
                  </span>
                </header>
                {t.text && <Markdown text={t.text} />}
                {t.error && <p className="error">{t.error}</p>}
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="card" id="self-host" aria-labelledby="sh-h">
        <h2 id="sh-h">Self-host</h2>
        <p>
          Run your own copy so your keys only ever pass through a server you control. The app needs no database, no
          environment variables and no secrets.
        </p>
        <div className="row">
          {REPO_URL ? (
            <a className="deploy" href={`https://vercel.com/new/clone?repository-url=${encodeURIComponent(REPO_URL)}`} target="_blank" rel="noreferrer">
              ▲ Deploy to Vercel
            </a>
          ) : (
            <span className="hint">The one-click Deploy button appears once the source repository URL is set.</span>
          )}
        </div>
        <pre className="code">{`docker build -t two-minds . && docker run -p 3000:3000 two-minds`}</pre>
      </section>

      {children}

      <footer className="foot">
        Keys are transiently processed, never stored. Open source and self-hostable. <ContactDialog variant="link" />
      </footer>
    </main>
  );
}
