import { describe, expect, it } from "vitest";
import { createTurnHandler } from "@/server/turnHandler";
import { KEY_HEADER, type TurnEvent } from "@/lib/protocol";
import { buildBrief } from "@/lib/brief";
import { formatUSD } from "@/lib/cost";
import { runDebate, totalCost, type CallTurn } from "@/lib/runDebate";
import { installLeakGuard } from "./leakGuard";

// Live end-to-end check against the real providers, through the real proxy code.
// Skipped unless both throwaway keys are set:
//   LIVE_ANTHROPIC_KEY=... LIVE_OPENAI_KEY=... npm run test:live
const A = process.env.LIVE_ANTHROPIC_KEY ?? "";
const O = process.env.LIVE_OPENAI_KEY ?? "";
const { captured, fsWrites } = installLeakGuard();

describe.skipIf(!A || !O)("live debate (real providers)", () => {
  it("runs a full debate, renders transcript + synthesis, and never logs or stores the keys", async () => {
    const handle = createTurnHandler();
    const call: CallTurn = async (req, key, signal, onEvent) => {
      const res = await handle(
        new Request("http://localhost/api/turn", {
          method: "POST",
          headers: { "content-type": "application/json", host: "localhost", [KEY_HEADER]: key },
          body: JSON.stringify(req),
          signal,
        }),
      );
      const raw = await res.text();
      expect(raw).not.toContain(key);
      for (const l of raw.split("\n").filter(Boolean)) onEvent(JSON.parse(l) as TurnEvent);
    };
    const brief = buildBrief(
      "Options: (A) a weekly team retro, (B) a monthly retro plus an async feedback form. Team of 6 engineers, remote, retros currently feel repetitive.",
      "decide",
    );
    const turns = await runDebate({ brief, keys: { a: A, b: O }, signal: new AbortController().signal, callTurn: call, onUpdate: () => {} });

    const report = turns
      .map((t) => `### ${t.spec.index + 1}. ${t.spec.role} [${t.model}] ${t.status} · ${t.inputTokens} in / ${t.outputTokens} out · ${formatUSD(t.costUSD)}${t.error ? `\nERROR: ${t.error}` : ""}\n${t.text}`)
      .join("\n\n");
    const leaks = [...captured, ...fsWrites].join("\n");
    expect(leaks.includes(A) || leaks.includes(O)).toBe(false);
    expect(fsWrites).toEqual([]);
    expect(turns.map((t) => t.status)).toEqual(["done", "done", "done", "done", "done"]);
    expect(turns.every((t) => t.usageIsActual && t.text.length > 50)).toBe(true);
    // The console is mocked by the leak guard, so print the report through the real stderr.
    process.stderr.write(`${report}\n\nTOTAL ${formatUSD(totalCost(turns))}\n`);
  }, 600_000);
});
