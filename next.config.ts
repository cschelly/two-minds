import type { NextConfig } from "next";

// Content Security Policy: the browser may only talk to this origin, so keys typed
// into the page can only ever go to our own /api/turn proxy.
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self' https://formspree.io", // the Contact form posts to Formspree
].join("; ");

// Cloudflare serves static pages and runs /api/turn from worker/index.ts, so that build
// leaves out route.node.ts. Every other build includes it.
const cloudflare = Boolean(process.env.WORKERS_CI);

const nextConfig: NextConfig = {
  pageExtensions: cloudflare ? ["tsx", "ts"] : ["node.ts", "tsx", "ts"],
  output: cloudflare ? "export" : "standalone", // standalone is for the Docker self-host option
  poweredByHeader: false,
  // No request, fetch or browser-console logging from the framework.
  logging: false,
  // A static export takes its headers from public/_headers instead.
  headers: cloudflare ? undefined : async () => {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      { source: "/api/:path*", headers: [{ key: "Cache-Control", value: "no-store" }] },
    ];
  },
};

export default nextConfig;
