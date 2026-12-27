export type PresetId = "review" | "brainstorm" | "decide";

export const PRESETS: Record<
  PresetId,
  { label: string; placeholder: string; goal: string; deliverable: string }
> = {
  review: {
    label: "Review a document",
    placeholder: "Paste the document (or the part you want reviewed) and say who it is for…",
    goal: "Review the document below and find its most important problems: errors, unclear reasoning, gaps, and anything the intended reader would push back on.",
    deliverable:
      "A prioritized list of issues, each with a concrete suggested fix, followed by a one-paragraph overall verdict.",
  },
  brainstorm: {
    label: "Brainstorm",
    placeholder: "Describe what you need ideas for, plus any constraints (budget, audience, timeline)…",
    goal: "Generate strong, varied ideas for the request below, then pressure-test them against the stated constraints.",
    deliverable:
      "The 5 best ideas, each with one line on why it works and its main risk, ranked best first.",
  },
  decide: {
    label: "Decide between options",
    placeholder: "List the options you are choosing between and what matters most to you…",
    goal: "Help decide between the options below. Weigh them against the criteria that matter to the user, and surface trade-offs and hidden assumptions.",
    deliverable:
      "A clear recommendation, the 3 deciding factors, and what would change the recommendation.",
  },
};

const CONSTRAINTS =
  "## Constraints\n- Work only from the information given here (no browsing, no files).\n- Be concrete, and say when something is an assumption.";

/** Builds the editable task brief entirely client-side: no model call, no clarifying round. */
export function buildBrief(task: string, preset: PresetId | null): string {
  const t = task.trim();
  if (!preset) {
    return `## Task\n${t}\n\n## Deliverable\nA direct, well-reasoned answer to the task.\n\n${CONSTRAINTS}`;
  }
  const p = PRESETS[preset];
  return `## Goal\n${p.goal}\n\n## Input from the user\n${t}\n\n## Deliverable\n${p.deliverable}\n\n${CONSTRAINTS}`;
}
