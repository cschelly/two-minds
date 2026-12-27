import type { Metadata } from "next";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, siteUrl } from "@/lib/seo";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: siteUrl ?? null,
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  robots: { index: Boolean(siteUrl), follow: true },
  alternates: siteUrl ? { canonical: "/" } : undefined,
  openGraph: { title: SITE_TITLE, description: SITE_DESCRIPTION, url: siteUrl ? "/" : undefined, siteName: SITE_NAME, locale: "en_US", type: "website" },
  twitter: { card: "summary_large_image", title: SITE_TITLE, description: SITE_DESCRIPTION },
  referrer: "no-referrer",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
