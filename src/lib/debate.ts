import { CAPS, type Debater, providerLabel, type Slot, type TurnKind } from "./config";

export interface TurnSpec {
  index: number; // 0-based, 0..4
  slot: Slot;
  kind: TurnKind;
  role: string; // short label shown in the transcript
  instruction: string;
}

export interface TranscriptEntry {
  speaker: string; // e.g. "claude-opus-5-5 (Anthropic)"
  role: string;
  text: string;
}

/**
 * The whole debate is fixed in advance: 4 debate messages, alternating between
 * debater A and debater B, then 1 synthesis by debater A. There is no way to add turns.
 */
export function planDebate(): TurnSpec[] {
  const a: Slot = "a";
  const b: Slot = "b";
  const turns: TurnSpec[] = [
    {
      index: 0,
      slot: a,
      kind: "debate",
      role: "Opening answer",
      instruction:
        "Write your best answer to the brief. Lead with the answer, then your key reasoning. Stay under 350 words.",
    },
    {
      index: 1,
      slot: b,
      kind: "debate",
      role: "Critique",
      instruction:
        "Critique the opening answer. Name its most important weaknesses, wrong assumptions or omissions, and propose specific improvements or a better alternative. Concede what it gets right. Stay under 300 words.",
    },
    {
      index: 2,
      slot: a,
      kind: "debate",
      role: "Rebuttal and revision",
      instruction:
        "Respond to the critique. Accept the points that are right, push back with reasons on the ones that are not, and give your revised answer. Stay under 350 words.",
    },
    {
      index: 3,
      slot: b,
      kind: "debate",
      role: "Final critique",
      instruction:
        "Give your final critique of the revised answer: what is now settled, what is still wrong or missing, and where you still disagree. Stay under 250 words.",
    },
    {
      index: 4,
      slot: a,
      kind: "synthesis",
      role: "Synthesis",
      instruction:
        "You are now a neutral editor, not a debater. Using the brief and the whole debate, write the single best final answer for the user in the deliverable format the brief asks for. Keep what survived critique, fix what was shown to be wrong, and end with a short 'Open disagreements' section listing anything the two models did not resolve (or 'None').",
    },
  ];
  if (turns.filter((t) => t.kind === "debate").length !== CAPS.debateMessages) throw new Error("plan cap");
  return turns;
}

export function systemPrompt(turn: TurnSpec, debater: Debater): string {
  if (turn.kind === "synthesis") {
    return "You write the final answer of a structured two-model debate. Be accurate, specific and concise. You have no browsing or tools.";
  }
  return `You are ${providerLabel(debater)}, one of two AI models debating how best to complete a user's task. Argue in good faith: be direct, specific and willing to change your mind. You have no browsing or tools.`;
}

const TRIM_MARK = "\n[…trimmed to fit the context cap…]\n";

function trimMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const keep = Math.max(0, max - TRIM_MARK.length);
  const head = Math.ceil(keep * 0.6);
  return text.slice(0, head) + TRIM_MARK + text.slice(text.length - (keep - head));
}

/** Builds the single user message for a turn: brief + transcript so far + this turn's job, within the context cap. */
export function buildPrompt(brief: string, transcript: TranscriptEntry[], turn: TurnSpec): string {
  const header = `# Task brief\n${brief.slice(0, CAPS.briefMaxChars)}\n\n`;
  const footer = `\n# Your job now (${turn.role})\n${turn.instruction}`;
  const render = (entries: TranscriptEntry[]) =>
    entries.length === 0
      ? ""
      : "# Debate so far\n" +
        entries
          .map((e, i) => `## Message ${i + 1}: ${e.speaker} (${e.role})\n${e.text}\n`)
          .join("\n");

  let entries = transcript.map((e) => ({ ...e }));
  let prompt = header + render(entries) + footer;
  // Context cap: shrink the oldest messages first until the prompt fits.
  for (let i = 0; prompt.length > CAPS.promptMaxChars && i < entries.length; i++) {
    const overflow = prompt.length - CAPS.promptMaxChars;
    entries[i] = { ...entries[i], text: trimMiddle(entries[i].text, Math.max(200, entries[i].text.length - overflow)) };
    prompt = header + render(entries) + footer;
  }
  if (prompt.length > CAPS.promptMaxChars) {
    entries = entries.map((e) => ({ ...e, text: trimMiddle(e.text, 200) }));
    prompt = (header + render(entries) + footer).slice(0, CAPS.promptMaxChars);
  }
  return prompt;
}
