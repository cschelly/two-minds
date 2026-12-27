import DebateApp from "@/components/DebateApp";
import Faq from "@/components/Faq";
import { FAQ } from "@/lib/faq";
import { absoluteUrl, SITE_DESCRIPTION, SITE_NAME } from "@/lib/seo";

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", "@id": absoluteUrl("/#website"), name: SITE_NAME, url: absoluteUrl("/"), inLanguage: "en" },
    {
      "@type": "WebApplication",
      "@id": absoluteUrl("/#app"),
      name: SITE_NAME,
      url: absoluteUrl("/"),
      description: SITE_DESCRIPTION,
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Any",
      browserRequirements: "Requires JavaScript",
      isPartOf: { "@id": absoluteUrl("/#website") },
      featureList: [
        "Debate between two AI models, capped at four messages plus one synthesis",
        "Bring your own API keys, with no key storage",
        "Live cost estimate and a stop button",
        "Copy the answer and transcript as Markdown",
        "Prerecorded demo that needs no API key",
      ],
    },
    {
      "@type": "FAQPage",
      "@id": absoluteUrl("/#faq"),
      mainEntity: FAQ.map((item) => ({
        "@type": "Question",
        name: item.question,
        acceptedAnswer: { "@type": "Answer", text: item.answer },
      })),
    },
  ],
};

export default function Page() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, "\\u003c") }} />
      <DebateApp>
        <Faq />
      </DebateApp>
    </>
  );
}
