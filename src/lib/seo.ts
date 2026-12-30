// Set at build time to the public origin, e.g. https://two-minds.example.
// Without it (previews, local builds) pages are noindex and robots.txt blocks crawling.
// Cloudflare's build of the main branch is the live site.
const live = process.env.WORKERS_CI_BRANCH === "main" ? "https://twominds.christinamarie.dev" : undefined;
const configuredUrl = process.env.SITE_URL?.trim() || live;
export const siteUrl = configuredUrl ? new URL(configuredUrl) : undefined;
if (siteUrl && (siteUrl.protocol !== "https:" || siteUrl.pathname !== "/" || siteUrl.search || siteUrl.hash || siteUrl.username || siteUrl.password)) {
  throw new Error("SITE_URL must be an HTTPS origin, such as https://your-domain.com");
}

/** Absolute URL once SITE_URL is set; a plain path otherwise. */
export const absoluteUrl = (path: string) => (siteUrl ? new URL(path, siteUrl).href : path);

export const SITE_NAME = "Two Minds";
export const SITE_TITLE = "Two Minds: two AI models debate your task";
export const SITE_DESCRIPTION =
  "Two AI models critique each other in a short, capped debate, then one writes a single answer. Use your own API keys, never stored, or watch the no-key demo.";
