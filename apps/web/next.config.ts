import languine from "@repo/internationalization/languine.json" with {
  type: "json",
};
import { config, withAnalyzer } from "@repo/next-config";
import { withLogging } from "@repo/observability/next-config";
import { createMDX } from "fumadocs-mdx/next";
import type { NextConfig } from "next";
import { env } from "@/env";
import { buildDocsRedirects } from "@/lib/docs-redirects";
import { withTrustedLabels } from "../../scripts/analytics/trusted-label-next-config.mjs";

const withMDX = createMDX();

let nextConfig: NextConfig = withTrustedLabels(withMDX(withLogging(config)));

nextConfig.rewrites = () =>
  Promise.resolve({
    beforeFiles: [
      {
        source: "/ib-claude-training",
        destination: "/ib-claude-training.html",
      },
    ],
  });

if (process.env.NODE_ENV === "production") {
  const redirects: NextConfig["redirects"] = async () => [
    {
      source: "/legal",
      destination: "/legal/privacy",
      statusCode: 301,
    },
    ...buildDocsRedirects([languine.locale.source, ...languine.locale.targets]),
  ];

  nextConfig.redirects = redirects;
}

if (env.ANALYZE === "true") {
  nextConfig = withAnalyzer(nextConfig);
}

export default nextConfig;
