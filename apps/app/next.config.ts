import path from "node:path";
import { config, withAnalyzer } from "@repo/next-config";
import { withLogging } from "@repo/observability/next-config";
import type { NextConfig } from "next";
import { env } from "@/env";
import { resolveDatadogRumBuildVersion } from "@/lib/datadog-rum/build-version";
import { DOCS_CORPUS_TRACE_GLOB } from "@/lib/docs-help/docs-corpus-trace-glob";
import { withTrustedLabels } from "../../scripts/analytics/trusted-label-next-config.mjs";
import { shouldEmitBrowserSourceMaps } from "./lib/datadog-rum/source-maps";

let nextConfig: NextConfig = withTrustedLabels(withLogging(config));

nextConfig.typescript = { ignoreBuildErrors: true };

nextConfig.experimental = {
  ...nextConfig.experimental,
  optimisticRouting: false,
};

// Not with the bundle analyzer: it reports only from a webpack build (under
// Turbopack it writes nothing and says to pass `--webpack`), and Next's config
// `ANALYZE=true pnpm --filter app build --webpack` while loading this file.
if (env.ANALYZE === "true") {
  nextConfig = withAnalyzer(nextConfig);
} else {
  nextConfig.experimental = {
    ...nextConfig.experimental,
    turbopackRustReactCompiler: true,
  };
}

if (process.env.E2E_STANDALONE_BUILD === "1") {
  nextConfig.output = "standalone";
}

nextConfig.outputFileTracingRoot = path.join(import.meta.dirname, "..", "..");

nextConfig.outputFileTracingIncludes = {
  ...nextConfig.outputFileTracingIncludes,
  "/api/docs-help": [DOCS_CORPUS_TRACE_GLOB],
  "/api/docs-help/page": [DOCS_CORPUS_TRACE_GLOB],
  "/api/docs-help/search": [DOCS_CORPUS_TRACE_GLOB],
};

nextConfig.productionBrowserSourceMaps = shouldEmitBrowserSourceMaps(
  process.env
);

// ISS-14664: a path `proxy.ts`'s matcher skips for its file extension, with no
// file behind it, would otherwise fall through to `[orgSlug]`, whose layouts
// call Clerk `auth()` without the middleware having run, and that throws (500).
// The array form is `afterFiles`: `public/` files and static routes are served
// before it, dynamic routes are matched after it. The source is the matcher's
// extension skip minus the `/api`, `/trpc` and `/ingest` paths the matcher
// always runs; it has to be its own literal because Next reads the matcher
// statically. `__tests__/missing-static-file-404.test.ts` pins the two to the
// same paths. Next 16.4.5 compiles rewrites case-insensitively unless
// `caseSensitiveRoutes` is set, and the matcher is case-sensitive, so without
// it the rewrite would also 404 an uppercase-extension path the proxy did run.
nextConfig.experimental = {
  ...nextConfig.experimental,
  caseSensitiveRoutes: true,
};
nextConfig.rewrites = () =>
  Promise.resolve([
    {
      source:
        "/:path((?!api|trpc|ingest(?:/|$))[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest).*)",
      destination: "/_missing-static-file",
    },
    ...standaloneOnlyMissingNextStaticRewrites(nextConfig.output),
  ]);

nextConfig.env = {
  ...nextConfig.env,
  NEXT_PUBLIC_DATADOG_RUM_BUILD_VERSION: resolveDatadogRumBuildVersion(
    process.env
  ),
  NEXT_PUBLIC_VERCEL_ENV: process.env.VERCEL_ENV ?? "",
};

export default nextConfig;

function standaloneOnlyMissingNextStaticRewrites(output: NextConfig["output"]) {
  return output === "standalone"
    ? [
        {
          source: "/_next/static/:path*",
          destination: "/_missing-static-file",
        },
      ]
    : [];
}
