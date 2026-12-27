import type { MetadataRoute } from "next";
import { absoluteUrl, siteUrl } from "@/lib/seo";

export default function sitemap(): MetadataRoute.Sitemap {
  return siteUrl ? [{ url: absoluteUrl("/") }] : [];
}
