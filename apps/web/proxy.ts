import { authMiddleware } from "@repo/auth/proxy";
import { internationalizationMiddleware } from "@repo/internationalization/proxy";
import { noseconeOptions, securityMiddleware } from "@repo/security/proxy";
import type { NextMiddleware as NemoMiddleware } from "@rescale/nemo";
import { createNEMO } from "@rescale/nemo";
import type { NextMiddleware as AppMiddleware } from "next/server";
import { NextResponse } from "next/server";
import { env } from "./env";

const middleware: AppMiddleware = authMiddleware(
  async (_auth, request, event) => {
    const host = request.headers.get("host")?.split(":")[0] ?? "";

    if (host === "www.closedloop.ai" || host === "closedloop.ai") {
      const { pathname } = request.nextUrl;

      if (isOldSitePath(pathname)) {
        const url = new URL(request.url);
        url.hostname = REDIRECT_HOST;
        url.port = "";

        return NextResponse.redirect(url.toString(), 302);
      }
    }

    const securityHeaderResponse = await securityHeaders();

    const middlewareResponse = await composedMiddleware(request, event);

    if (middlewareResponse) {
      applySecurityHeaders(middlewareResponse, securityHeaderResponse);
      return middlewareResponse;
    }

    return securityHeaderResponse;
  },
  {
    contentSecurityPolicy:
      env.CSP_ENABLED === "true"
        ? {
            strict: true,
            reportOnly: true,
            directives: {
              "base-uri": ["none"],
              "connect-src": [
                "https://*.posthog.com",
                "https://www.google-analytics.com/",
                "https://analytics.google.com/",
                "https://www.google.com",
              ],
            },
            reportTo: env.CSP_REPORT_URI,
          }
        : undefined,
  }
);

export default middleware;

export const config = {
  matcher: [
    "/((?!api/contact\\/?$|_next/static|_next/image|illustrations/|ib-claude-training|favicon\\.ico$|icon\\.svg$|apple-icon\\.png$|opengraph-image\\.png$|manifest\\.webmanifest$|web-app-manifest-192x192\\.png$|web-app-manifest-512x512\\.png$|robots\\.txt$|sitemap\\.xml$).*)",
  ],
};

const REDIRECT_HOST = "www.gethealthy.com";

const OLD_SITE_PREFIXES = [
  "/blog/",
  "/news/",
  "/press-release/",
  "/event/",
  "/downloadable-resources/",
  "/predict-use-cases/",
  "/career-listings/",
  "/career-type/",
  "/leadership-team/",
];

const OLD_SITE_PAGES = new Set([
  "/cms-challenge",
  "/security-and-compliance",
  "/blog",
  "/healthcare-content-library",
  "/predict-use-cases",
  "/technical-team",
  "/predict-payers",
  "/payers",
  "/closedloop-platform",
  "/business-team",
  "/predict-digital-health",
  "/predict-pharma",
  "/predict-providers",
  "/evaluate",
  "/providers-and-acos",
  "/terms-of-use-enterprise",
  "/downloadable-resources",
  "/aco-predict",
  "/privacy-policy",
  "/events",
  "/closer-culture",
  "/awards-recognition",
  "/request-a-demo",
  "/contact-us",
  "/aco-predict-more-info",
  "/aco-predict-activate",
  "/news",
  "/leadership-team",
  "/careers",
]);

const TRAILING_SLASHES = /\/+$/;

function isOldSitePath(pathname: string): boolean {
  const normalized = pathname.replace(TRAILING_SLASHES, "") || "/";

  if (OLD_SITE_PAGES.has(normalized)) {
    return true;
  }

  return OLD_SITE_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

const securityHeaders = securityMiddleware(noseconeOptions);

const runInternationalizationMiddleware: NemoMiddleware = (request) =>
  internationalizationMiddleware(
    request as unknown as Parameters<typeof internationalizationMiddleware>[0]
  ) as unknown as ReturnType<NemoMiddleware>;

const composedMiddleware = createNEMO(
  {},
  {
    before: [runInternationalizationMiddleware],
  }
);

function applySecurityHeaders(
  target: Response,
  securityHeadersResponse: Response
): void {
  securityHeadersResponse.headers.forEach((value, key) => {
    if (key.startsWith("x-middleware-")) {
      return;
    }

    target.headers.set(key, value);
  });
}
