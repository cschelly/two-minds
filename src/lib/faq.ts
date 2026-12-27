import { DEFAULT_DEBATERS, PROVIDER_IDS, PROVIDERS, providerLabel } from "./config";

const providers = PROVIDER_IDS.map((id) => PROVIDERS[id].label.replace(/ \(.*\)$/, ""));
const providerList = `${providers.slice(0, -1).join(", ")} and ${providers.at(-1)}`;

// Shown on the page, and reused word for word in its structured data and llms.txt.
export const FAQ: readonly { question: string; answer: string }[] = [
  {
    question: "What is Two Minds?",
    answer:
      "Two Minds is a web app that has two AI models debate a task you describe. They critique each other's work for a fixed number of messages, then one of them writes a single synthesized answer. You get that answer and the full transcript.",
  },
  {
    question: "How does an AI model debate work?",
    answer:
      "Model A writes an opening answer, model B critiques it, model A rebuts and revises, and model B gives a final critique. Model A then writes the synthesis. That is four debate messages plus one synthesis, and it always stops there.",
  },
  {
    question: "Which AI models can I use?",
    answer: `By default, ${providerLabel(DEFAULT_DEBATERS.a)} debates ${providerLabel(DEFAULT_DEBATERS.b)}. You can choose another provider for either side and type any of its model IDs. Supported providers are ${providerList}.`,
  },
  {
    question: "Are my API keys stored?",
    answer:
      "No. Keys stay in the browser tab's memory and disappear when you reload or close it. Each request passes your key through a stateless proxy to the provider you picked. The proxy keeps nothing and does not log request headers or bodies.",
  },
  {
    question: "How much does a debate cost?",
    answer:
      "You pay your AI providers directly for the tokens used. The page shows a running estimate, plus the most a debate can cost when both models have a price set. You can stop a debate at any time, but tokens already generated are still billed.",
  },
  {
    question: "Can I try it without an API key?",
    answer: "Yes. The prerecorded demo replays a full debate in your browser with no keys and no API calls.",
  },
  {
    question: "What can't Two Minds do?",
    answer: "The models cannot browse the web, use tools or read uploaded files. There are no accounts and no saved history, so copy the result as Markdown if you want to keep it.",
  },
];
