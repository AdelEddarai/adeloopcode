import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cache Components intentionally OFF: pages/routes render per-request the
  // classic way (session headers, DB reads, `dynamic = "force-dynamic"` on
  // the pairing claim), which Cache Components forbids. Revisit only as a
  // full migration (Suspense holes + connection()), not as a drive-by.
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
