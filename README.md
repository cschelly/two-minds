# Two Minds

Describe a task. Two AI models (by default a Claude model and an OpenAI model) critique each other
for a fixed, short debate, then one of them writes a single synthesized answer. You get that answer plus the full
transcript. It runs on **your own API keys**, which are **transiently processed, never stored**.

- **Models:** Claude Opus 5.5 (`claude-opus-5-5`) vs GPT-6.2 Astra (`gpt-6.2-astra`) by default.
  Users can pick another provider for either debater, type any model ID, and bring that provider's key
  (see [Custom models and providers](#custom-models-and-providers)).
- **Shape of a run:** opening answer (A), critique (B), rebuttal and revision (A), final critique (B),
  then a synthesis (A). That's 4 debate messages + 1 synthesis, hard-capped.
- **Copy as Markdown:** one click copies the synthesis, the brief and the full transcript.
- **Contact:** a small Contact button opens a form that posts to Formspree.
- **No-key demo:** "Watch a prerecorded demo" replays a recorded debate in the browser with zero
  network calls.

## What it does, and what it doesn't

| In scope | Out of scope (on purpose) |
| --- | --- |
| Task box + 3 presets: review a document, brainstorm, decide between options | Browsing, tools, file uploads |
| Editable task brief, built client-side (no extra model call, no clarifying round) | Accounts, saved history, databases |
| Hard caps: 4 debate messages + 1 synthesis, per-message output caps, per-call context cap | More turns, "continue" buttons |
| Live estimated cost + worst-case cost, and a Stop button | Server-side storage of anything |

## Custom models and providers

Each debater picks a provider from a fixed list, types any model ID, and supplies that provider's key.
Prices for the cost estimate are built in for the default models; for anything else the user can enter
input/output prices per 1M tokens, and turns without a price are shown as "unpriced" rather than guessed.

| Provider | API used | Host the proxy may reach |
| --- | --- | --- |
| Anthropic | Messages | `api.anthropic.com` |
| OpenAI | Responses (`store: false`) | `api.openai.com` |
| Google Gemini | OpenAI-compatible Chat Completions | `generativelanguage.googleapis.com` |
| xAI | OpenAI-compatible | `api.x.ai` |
| Mistral | OpenAI-compatible | `api.mistral.ai` |
| Groq | OpenAI-compatible | `api.groq.com` |
| DeepSeek | OpenAI-compatible | `api.deepseek.com` |
| OpenRouter (hundreds of models) | OpenAI-compatible | `openrouter.ai` |
| Together AI | OpenAI-compatible | `api.together.xyz` |
| Fireworks AI | OpenAI-compatible | `api.fireworks.ai` |

Arbitrary URLs are deliberately not accepted: a public proxy that forwards to any URL is an open relay
and an SSRF risk. Providers whose models browse the web (such as Perplexity) and OpenRouter's
`:online` variants are excluded to keep the "no browsing" promise. Self-hosters can add any other
OpenAI-compatible provider with one entry in `PROVIDERS` in [`src/lib/config.ts`](src/lib/config.ts);
the allowlist is derived from that list.

Model-specific tuning (effort, reasoning effort, Anthropic's refusal fallback) is only sent for the default
models; any other model ID gets a plain request, because older and third-party models reject those
parameters. Switching a debater's provider clears that debater's key, so a key is never sent to the
wrong provider.

## How keys are handled

1. You paste keys into the page. They live in React state only: not localStorage, cookies, the URL,
   or any server. Reloading or closing the tab forgets them.
2. Each turn is one `POST /api/turn`. The key travels in the `x-provider-key` header, never in a body
   or query string.
3. The proxy ([`src/server/turnHandler.ts`](src/server/turnHandler.ts)) builds a provider SDK
   client for that one request, streams the reply back, and drops it. It has no database, no cache,
   no files, and no log statements.

Hardening in place:

- **Allowlist:** outbound requests can reach only the provider hosts in the table above; anything
  else, plain HTTP, or a redirect is refused ([`src/server/allowlist.ts`](src/server/allowlist.ts)).
  Model IDs are validated against a strict character set.
- **No body/header capture:** Next.js `logging: false`, SDK `logLevel: "off"` (so `ANTHROPIC_LOG` /
  `OPENAI_LOG` can't turn request logging on), no analytics or error-reporting SDKs, and provider
  errors are mapped to fixed messages (OpenAI's 401 text echoes part of the key, so raw errors are
  never forwarded).
- **No server credentials leak in:** base URLs and auth are set explicitly, so env vars like
  `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` or `OPENAI_ORG_ID` can't redirect traffic or add
  credentials.
- **Nothing stored at the provider by us:** OpenAI calls send `store: false`.
- **Rate limit by IP:** 12 requests/minute (about two debates), in memory, or with Cloudflare's rate limiter
  on the Cloudflare build. On other serverless hosts each instance counts separately, so add your host's
  firewall rule for a hard limit.
- **Same-origin only**, a strict CSP (`connect-src 'self'`; `form-action` allows only this site and
  Formspree, for the Contact form), `Referrer-Policy: no-referrer`,
  `Cache-Control: no-store` on the API.
- **No retries:** SDK retries are off so you're never billed twice without seeing it.

> If you add logging, analytics or an error reporter to your fork, make sure it never records
> request headers or bodies for `/api/turn`.

## Cost display

- **Live estimate:** streamed text is counted (about 4 characters per token) as it arrives; when each
  message finishes, the number switches to the provider-reported usage, which includes hidden
  reasoning tokens.
- **Worst case:** the most a debate can cost if every context and output cap is hit (about $0.52 for
  the default models). It's hidden until both models have a price.
- **Stop** aborts the in-flight request (the proxy cancels the upstream call too) and starts no new
  turn. Tokens already generated, including a partial message, are still billed by the provider.
  The UI says so.

Prices live in `src/lib/config.ts` (checked 2026-12-05). Your provider bill is the final word.

## Self-host

The app needs no database or secrets, and runs without any environment variables.

**Vercel (one click):** push this repo to GitHub, then use
`https://vercel.com/new/clone?repository-url=<your-repo-url>`.
Set `NEXT_PUBLIC_REPO_URL=<your-repo-url>` in the project to show a Deploy button on the page itself.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=REPLACE_WITH_REPO_URL)

**Cloudflare Workers:** pages are static and [`worker/index.ts`](worker/index.ts) runs the proxy. Change the
domain in `wrangler.jsonc` and `src/lib/seo.ts`, connect the repo in Cloudflare with build command
`npm run build` and deploy command `npx wrangler deploy`. To try that build locally: `npm run preview`.
Request logging is off in `wrangler.jsonc`; keep it off, because the key travels in a header.

**Docker:**

```bash
docker build -t two-minds .
docker run -p 3000:3000 two-minds
```

**Node:**

```bash
npm ci && npm run build
node .next/standalone/server.js   # after copying .next/static and public into .next/standalone (see Dockerfile)
```

## Search and AI discovery

Set `SITE_URL` to your public HTTPS origin (no path) when you build the production site. Leave it unset
for previews and private copies: pages are then noindex, `robots.txt` blocks crawling and the sitemap is empty.
With Docker, pass `--build-arg SITE_URL=https://your-domain.com`.

- **SEO:** title, description, canonical URL, social card, `/robots.txt` and `/sitemap.xml`.
- **Answer engines:** a visible Q&A section with matching FAQPage JSON-LD, plus WebSite and WebApplication JSON-LD.
- **Generative engines:** `/llms.txt`, an optional summary for AI tools. Google Search ignores it.

Edit the questions in `src/lib/faq.ts`; the page, the JSON-LD and `llms.txt` all read from it. Page titles and
descriptions are in `src/lib/seo.ts`. None of this guarantees indexing or rankings.

## Develop and test

```bash
npm install
npm run dev            # http://localhost:3000
npm test               # unit + proxy integration tests (mocked providers, key-leak checks)
npm run test:e2e       # browser test against a running build (BASE_URL=..., CHROME=path-to-chrome)
LIVE_ANTHROPIC_KEY=... LIVE_OPENAI_KEY=... npm run test:live   # real debate with throwaway keys
```

What the tests cover:

- **Proxy, with the real SDKs against fake provider streams:** streaming for Anthropic, OpenAI and
  every OpenAI-compatible provider (each must hit its own host), plain requests for custom model IDs, the
  exact outbound host and auth header, `store: false`, caps, the allowlist, rate limiting, input
  validation, and upstream cancellation on Stop.
- **No key persistence:** sentinel keys are pushed through success and error paths while every
  console method, stdout, stderr and every filesystem write is captured. The tests fail if a key
  shows up anywhere (verified by planting a `console.log(key)` and a raw-error passthrough, and
  watching the tests fail).
- **Debate engine:** exactly 4+1 turns, context cap, live cost updates, Stop halts new turns, a failed
  turn ends the run.
- **Demo:** plays end to end with `fetch`, `XMLHttpRequest`, `WebSocket` and `EventSource` stubbed,
  and asserts none were called.
- **Browser (Playwright, `scripts/e2e-ui.mjs`):** demo makes zero API calls; Copy as Markdown puts
  the right document on the clipboard; the Contact form posts to Formspree (not submitted in tests);
  full run renders the transcript and synthesis; the cost ticks up live; Stop leaves turns 2 to 5
  stopped with no new calls; a custom provider/model is sent with only its own key and priced from
  the entered prices; keys never reach storage; reload forgets them.
