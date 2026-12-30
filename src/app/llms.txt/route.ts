import { FAQ } from "@/lib/faq";
import { absoluteUrl, SITE_DESCRIPTION, SITE_NAME } from "@/lib/seo";

export const dynamic = "force-static";

export function GET() {
  const content = `# ${SITE_NAME}

> ${SITE_DESCRIPTION}

- [Open the app](${absoluteUrl("/")}): run a debate with your own API keys, or watch the prerecorded demo.
- [Self-hosting](${absoluteUrl("/#self-host")}): run your own copy.

## Questions and answers

${FAQ.map((item) => `### ${item.question}\n\n${item.answer}`).join("\n\n")}
`;
  return new Response(content, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
