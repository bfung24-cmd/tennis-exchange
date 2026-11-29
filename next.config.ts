import type { NextConfig } from "next";

// STATIC_EXPORT=1 produces a fully static build (the exchange runs in the browser),
// e.g. for hosting the demo on any static host.
const staticExport = process.env.STATIC_EXPORT === "1";

const nextConfig: NextConfig = {
  // Partial prerendering needs a Next server, so it's switched off for static exports.
  ...(staticExport
    ? { output: "export" as const, trailingSlash: true }
    : { cacheComponents: true, partialPrefetching: true }),
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
