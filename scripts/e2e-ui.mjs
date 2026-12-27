// Browser test of the UI against a running build. Provider calls are mocked at the
// browser's network layer (the /api/turn proxy is intercepted), so no key ever leaves.
// Usage: BASE_URL=http://127.0.0.1:3123 CHROME=/usr/bin/google-chrome node scripts/e2e-ui.mjs
import { chromium } from "playwright-core";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const OUT = process.env.SHOT_DIR ?? "/tmp";
const assert = (c, m) => { if (!c) { console.error("FAIL:", m); process.exit(1); } console.log("ok -", m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 1100, height: 1400 } });
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
const page = await context.newPage();
const requests = [];
page.on("request", (r) => requests.push(r.url()));
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

// ---------- 1. No-key demo ----------
await page.goto(BASE);
requests.length = 0;
await page.getByRole("button", { name: /prerecorded demo/ }).click();
await page.getByTestId("synthesis").waitFor({ timeout: 30000 });
await page.waitForFunction(() => [...document.querySelectorAll(".turn .status")].every((s) => s.textContent === "Done"), null, { timeout: 30000 });
const demoReqs = requests.filter((u) => u.includes("/api/") || !u.startsWith(BASE));
assert(demoReqs.length === 0, `demo played with zero API/network calls (saw: ${JSON.stringify(demoReqs)})`);
assert((await page.getByTestId("transcript").locator(":scope > li").count()) === 5, "demo transcript has 4 debate messages + synthesis");
await page.screenshot({ path: `${OUT}/demo.png`, fullPage: true });

// ---------- 1b. Copy as Markdown ----------
await page.getByTestId("copy-md").click();
await page.getByRole("button", { name: "Copied ✓" }).waitFor({ timeout: 5000 });
const md = await page.evaluate(() => navigator.clipboard.readText());
assert(md.startsWith("# Two Minds debate result (prerecorded demo)"), "copied Markdown has a title");
assert(md.indexOf("## Synthesized answer") < md.indexOf("## Full transcript") && md.includes("### 5. Synthesis") && md.includes("## Task brief"), "copied Markdown has synthesis, brief and full transcript in order");

// ---------- 1c. Contact form ----------
await page.getByRole("button", { name: "✉ Contact" }).click();
const dialog = page.locator("dialog.contact[open]");
await dialog.waitFor({ timeout: 3000 });
const form = await dialog.locator("form").evaluate((f) => ({ action: f.action, method: f.method, target: f.target, fields: [...f.elements].map((e) => e.name).filter(Boolean), required: [...f.querySelectorAll("[required]")].map((e) => e.name) }));
assert(form.action === "https://formspree.io/f/xvkrgogn" && form.method === "post" && form.target === "_blank", `contact form posts to Formspree in a new tab (${form.action})`);
assert(["email", "message", "_gotcha"].every((n) => form.fields.includes(n)) && form.required.join() === "email,message", "contact form has email + message (required) and a spam honeypot");
await page.screenshot({ path: `${OUT}/contact.png` });
await dialog.getByRole("button", { name: "Cancel" }).click();
assert((await page.locator("dialog.contact[open]").count()) === 0, "contact dialog closes");
const cspRes = await page.request.get(BASE);
assert((cspRes.headers()["content-security-policy"] ?? "").includes("form-action 'self' https://formspree.io"), "CSP allows form posts only to self and Formspree");

// ---------- 2. Live run with mocked proxy ----------
let turnCalls = 0;
const seenKeys = [];
const seenModels = [];
await page.route("**/api/turn", async (route) => {
  turnCalls++;
  const req = route.request();
  seenKeys.push(req.headers()["x-provider-key"]);
  const body = JSON.parse(req.postData());
  seenModels.push(`${body.provider}/${body.model}`);
  await sleep(body.prompt.includes("__SLOW__") && turnCalls >= 2 ? 4000 : 300);
  const model = body.model;
  const lines = [
    { type: "start", model },
    { type: "delta", text: `**${body.kind === "synthesis" ? "Final synthesized answer" : "Point"} ${turnCalls}.** ` },
    { type: "delta", text: "Some reasoning here. ".repeat(20) },
    { type: "usage", inputTokens: 900 + turnCalls * 400, outputTokens: 450 },
    { type: "done", stopReason: "end_turn" },
  ];
  await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: lines.map((l) => JSON.stringify(l)).join("\n") + "\n" }).catch(() => {});
});

await page.reload();
const KA = "sk-ant-test-" + "x".repeat(30), KO = "sk-proj-test-" + "y".repeat(30);
await page.getByLabel("Debater A API key").fill(KA);
await page.getByLabel("Debater B API key").fill(KO);
await page.getByRole("button", { name: "Decide between options" }).click();
await page.getByLabel("Task", { exact: true }).fill("Option A: Postgres. Option B: SQLite. Two devs, 8-week MVP.");
await page.getByRole("button", { name: "Build brief" }).click();
const brief = await page.getByLabel("Task brief").inputValue();
assert(brief.includes("Postgres") && brief.includes("recommendation"), "brief built client-side from preset + task");
await page.getByLabel("Task brief").fill(brief + "\n- Extra constraint added by the user.");
const storage = await page.evaluate(() => ({ ls: JSON.stringify(localStorage), ss: JSON.stringify(sessionStorage), c: document.cookie }));
assert(!JSON.stringify(storage).includes("sk-"), "keys are not in localStorage, sessionStorage or cookies");

const costs = [];
await page.getByRole("button", { name: "Run debate" }).click();
for (let i = 0; i < 40; i++) {
  costs.push(await page.getByTestId("cost").textContent());
  if (await page.getByTestId("synthesis").isVisible().catch(() => false)) {
    const allDone = await page.evaluate(() => [...document.querySelectorAll(".turn .status")].every((s) => s.textContent === "Done"));
    if (allDone) break;
  }
  await sleep(50);
}
costs.push(await page.getByTestId("cost").textContent());
assert(turnCalls === 5, `full debate made exactly 5 proxy calls (made ${turnCalls})`);
assert(new Set(costs).size >= 3, `cost display updated live (${[...new Set(costs)].join(" → ")})`);
assert((await page.getByTestId("synthesis").textContent()).includes("Final synthesized answer"), "synthesis rendered");
assert(seenKeys.filter((k, i) => k === (i % 2 === 0 ? KA : KO)).length === 5, "each call carried only its own provider's key, in a header");
assert(seenModels.join() === "anthropic/claude-opus-5-5,openai/gpt-6.2-astra,anthropic/claude-opus-5-5,openai/gpt-6.2-astra,anthropic/claude-opus-5-5", "default debaters: Claude Opus 5.5 vs GPT-6.2 Astra");
await page.screenshot({ path: `${OUT}/live-mocked.png`, fullPage: true });

// ---------- 3. Stop halts new turns ----------
turnCalls = 0;
await page.getByLabel("Task brief").fill(brief + "\n__SLOW__");
await page.getByRole("button", { name: "Run debate" }).click();
await page.waitForFunction(() => document.querySelectorAll(".turn.running").length === 1 && document.querySelectorAll(".turn.done").length === 1, null, { timeout: 10000 });
await page.getByRole("button", { name: "■ Stop" }).click();
await sleep(5000);
const statuses = await page.evaluate(() => [...document.querySelectorAll(".turn .status")].map((s) => s.textContent));
assert(turnCalls === 2, `stop: no new turns after Stop (calls: ${turnCalls})`);
assert(JSON.stringify(statuses) === JSON.stringify(["Done", "Stopped", "Stopped", "Stopped", "Stopped"]), `turn statuses after stop: ${statuses}`);
assert(await page.getByText("Stopped. No further turns were started.").isVisible(), "stopped notice shown");
assert(await page.getByText(/still billed by the provider/).isVisible(), "UI states already-generated tokens are still billed");
await page.screenshot({ path: `${OUT}/stopped.png`, fullPage: true });

// ---------- 4. Custom provider + model ----------
// Model suggestions menu (styled, replaces <datalist>)
const modelA = page.getByLabel("Debater A model ID");
await modelA.click();
await page.getByRole("option", { name: "claude-sonnet-5-5" }).click();
assert((await modelA.inputValue()) === "claude-sonnet-5-5", "model suggestion menu fills the model ID");
await modelA.fill("claude-opus-5-5");
// Keyboard: open with ArrowDown, move, close with Escape: no change
const provA = page.getByRole("combobox", { name: "Debater A provider" });
await provA.focus();
await page.keyboard.press("ArrowDown");
assert(await page.getByRole("listbox", { name: "Debater A provider" }).isVisible(), "provider menu opens from the keyboard");
await page.keyboard.press("ArrowDown");
await page.keyboard.press("Escape");
assert((await provA.textContent()).includes("Anthropic") && (await page.getByLabel("Debater A API key").inputValue()) === KA, "Escape closes the menu without changing the provider");
await page.getByRole("combobox", { name: "Debater B provider" }).click();
await page.getByRole("option", { name: "Google Gemini" }).click();
const menuFont = await page.evaluate(() => [getComputedStyle(document.body).fontFamily, getComputedStyle(document.querySelector('[aria-label="Debater B provider"]')).fontFamily]);
assert(menuFont[0] === menuFont[1], "provider dropdown uses the site font");
assert((await page.getByLabel("Debater B API key").inputValue()) === "", "switching provider clears that slot's key");
assert((await page.getByLabel("Debater A API key").inputValue()) === KA, "the other slot's key is untouched");
await page.getByRole("combobox", { name: "Debater B model ID" }).or(page.getByLabel("Debater B model ID")).fill("model with spaces");
assert(await page.getByText("Model IDs use letters, digits").isVisible(), "invalid model ID is flagged");
assert(await page.getByRole("button", { name: "Run debate" }).isDisabled(), "cannot run with an invalid model ID");
await page.getByRole("combobox", { name: "Debater B model ID" }).or(page.getByLabel("Debater B model ID")).fill("gemini-test-pro");
const KG = "AIza-test-" + "z".repeat(30);
await page.getByLabel("Debater B API key").fill(KG);
assert((await page.getByTestId("max-cost").textContent()) === "—", "worst-case cost is withheld until the custom model has a price");
await page.getByLabel("Debater B input price").fill("1.25");
await page.getByLabel("Debater B output price").fill("10");
assert((await page.getByTestId("max-cost").textContent()) !== "—", "worst-case cost appears once prices are set");
turnCalls = 0; seenKeys.length = 0; seenModels.length = 0;
await page.getByLabel("Task brief").fill(brief);
await page.getByRole("button", { name: "Run debate" }).click();
await page.waitForFunction(() => [...document.querySelectorAll(".turn .status")].every((s) => s.textContent === "Done"), null, { timeout: 15000 });
assert(seenModels.join() === "anthropic/claude-opus-5-5,gemini/gemini-test-pro,anthropic/claude-opus-5-5,gemini/gemini-test-pro,anthropic/claude-opus-5-5", `custom provider/model sent to the proxy (${seenModels.join()})`);
assert(seenKeys.join() === [KA, KG, KA, KG, KA].join(), "custom provider's key used only for its turns");
assert((await page.locator(".turn.slot-b .tok").first().textContent()).includes("$"), "custom model turns are priced from the entered prices");
await page.screenshot({ path: `${OUT}/custom-model.png`, fullPage: true });

// ---------- 5. Reload forgets keys ----------
await page.reload();
assert((await page.getByLabel("Debater A API key").inputValue()) === "", "reload clears keys (memory only)");
assert(errors.length === 0, `no page errors (${errors.join("; ")})`);
await browser.close();
console.log("ALL UI CHECKS PASSED");
