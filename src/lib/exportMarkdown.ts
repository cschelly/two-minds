import { providerLabel } from "./config";
import { formatUSD } from "./cost";
import { totalCost, type TurnState } from "./runDebate";

/** The whole result as one Markdown document: synthesis first, then brief and full transcript. */
export function resultToMarkdown(brief: string, turns: TurnState[], opts: { demo?: boolean; date?: Date } = {}): string {
  const date = (opts.date ?? new Date()).toISOString().slice(0, 10);
  const synthesis = turns.find((t) => t.spec.kind === "synthesis");
  const debate = turns.filter((t) => t.spec.kind === "debate");
  const a = turns.find((t) => t.spec.slot === "a")?.debater;
  const b = turns.find((t) => t.spec.slot === "b")?.debater;
  const allPriced = turns.every((t) => t.priced || t.status === "pending" || t.status === "stopped");

  const lines: string[] = [];
  lines.push(`# Two Minds debate result${opts.demo ? " (prerecorded demo)" : ""}`);
  lines.push("");
  lines.push(`- Date: ${date}`);
  if (a && b) lines.push(`- Debaters: ${providerLabel(a)} vs ${providerLabel(b)}`);
  lines.push(`- Estimated cost: ${formatUSD(totalCost(turns))}${allPriced ? "" : " (some turns unpriced)"}`);
  lines.push("");

  lines.push("## Synthesized answer");
  lines.push("");
  if (synthesis && synthesis.status === "done" && synthesis.text.trim()) {
    lines.push(`_By ${synthesis.model}_`, "", synthesis.text.trim());
  } else {
    lines.push("_No synthesis: the debate was stopped or failed before the final step._");
  }
  lines.push("");

  lines.push("## Task brief", "", brief.trim(), "");

  lines.push("## Full transcript", "");
  for (const t of [...debate, ...(synthesis ? [synthesis] : [])]) {
    lines.push(`### ${t.spec.index + 1}. ${t.spec.role} (${t.model})`);
    lines.push("");
    if (t.text.trim()) lines.push(t.text.trim());
    if (t.status !== "done") lines.push(`_${t.status === "stopped" ? "Stopped" : t.status === "error" ? `Error: ${t.error ?? "failed"}` : "Not run"}._`);
    lines.push("");
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}
