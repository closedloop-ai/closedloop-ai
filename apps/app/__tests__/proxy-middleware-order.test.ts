// @vitest-environment node

import type { ClerkMiddlewareAuth } from "@repo/auth/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsIntegrationCallbackParam } from "@/app/(authenticated)/[orgSlug]/settings/settings-tabs";
import {
  RedirectStatus,
  type RetiredRouteSearchParamOverlay,
} from "@/lib/app-route-redirects";

const callOrder: string[] = [];

const STAGE_SECURITY = "security";
const STAGE_ROUTE_REDIRECT = "routeRedirect";
const STAGE_ANALYTICS = "analytics";

const SECURITY_HEADER_NAME = "x-security-marker";
const SECURITY_HEADER_VALUE = "applied";
const MIDDLEWARE_HEADER_NAME = "x-middleware-internal";

const ANALYTICS_HEADER_NAME = "x-analytics-marker";
const ANALYTICS_HEADER_VALUE = "ran";

const SLACKBOT_USER_AGENT = "Slackbot 1.0";

const captured: {
  analyticsRequest: NextRequest | null;
  legacyUnfurlOrgSlug: string | null;
  legacyUnfurlPathname: string | null;
  legacyUnfurlUserAgent: string | null;
  redirectPathname: string | null;
  redirectOrgSlug: string | null;
  redirectSearchParams: URLSearchParams | null;
  successorSearchParamsPathname: string | null;
  successorSearchParamsOrgSlug: string | null;
} = {
  analyticsRequest: null,
  legacyUnfurlOrgSlug: null,
  legacyUnfurlPathname: null,
  legacyUnfurlUserAgent: null,
  redirectPathname: null,
  redirectOrgSlug: null,
  redirectSearchParams: null,
  successorSearchParamsPathname: null,
  successorSearchParamsOrgSlug: null,
};

const stageBehavior: {
  redirectPathname: string | null;
  redirectStatus: RedirectStatus;
  successorSearchParams: RetiredRouteSearchParamOverlay | null;
  requiresOrgSlug: boolean;
  rewriteLegacyIssueUnfurl: boolean;
} = {
  redirectPathname: null,
  redirectStatus: RedirectStatus.Temporary,
  successorSearchParams: null,
  requiresOrgSlug: false,
  rewriteLegacyIssueUnfurl: false,
};

vi.mock("@repo/security/proxy", () => ({
  noseconeOptions: {},
  securityMiddleware: () => () => {
    callOrder.push(STAGE_SECURITY);
    const headers = new Headers();
    headers.set(SECURITY_HEADER_NAME, SECURITY_HEADER_VALUE);
    headers.set(MIDDLEWARE_HEADER_NAME, "should-be-stripped");
    return Promise.resolve(new Response(null, { headers }));
  },
}));

vi.mock("@repo/analytics/proxy", () => ({
  analyticsMiddleware: () => (request: NextRequest) => {
    callOrder.push(STAGE_ANALYTICS);
    captured.analyticsRequest = request;
    const analyticsResponse = NextResponse.next();
    analyticsResponse.headers.set(
      ANALYTICS_HEADER_NAME,
      ANALYTICS_HEADER_VALUE
    );
    return Promise.resolve(analyticsResponse);
  },
}));

vi.mock("@repo/auth/proxy", () => ({
  authMiddleware: (
    callback: (auth: ClerkMiddlewareAuth, request: NextRequest) => unknown
  ) => callback,
}));

vi.mock("@/lib/app-route-redirects", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/app-route-redirects")>();
  return {
    RedirectStatus: actual.RedirectStatus,
    requiresOrgSlugResolution: () => stageBehavior.requiresOrgSlug,
    resolveRedirect: (
      pathname: string,
      orgSlug: string | null,
      searchParams?: URLSearchParams
    ) => {
      captured.redirectPathname = pathname;
      captured.redirectOrgSlug = orgSlug;
      captured.redirectSearchParams = searchParams ?? null;
      return stageBehavior.redirectPathname
        ? {
            pathname: stageBehavior.redirectPathname,
            status: stageBehavior.redirectStatus,
          }
        : null;
    },
    resolveRedirectSearchParams: (pathname: string, orgSlug: string | null) => {
      captured.successorSearchParamsPathname = pathname;
      captured.successorSearchParamsOrgSlug = orgSlug;
      return stageBehavior.successorSearchParams;
    },
    shouldRewriteLegacyIssueUnfurl: (
      pathname: string,
      orgSlug: string | null,
      userAgent: string | null
    ) => {
      callOrder.push(STAGE_ROUTE_REDIRECT);
      captured.legacyUnfurlPathname = pathname;
      captured.legacyUnfurlOrgSlug = orgSlug;
      captured.legacyUnfurlUserAgent = userAgent;
      return stageBehavior.rewriteLegacyIssueUnfurl;
    },
  };
});

vi.mock("@/lib/content-security-policy", () => ({
  shouldEnableContentSecurityPolicy: () => false,
}));

vi.mock("@repo/shared-platform/gateway-probe", () => ({
  getPossibleGatewayHostnames: () => [],
}));

vi.mock("@/env", () => ({
  env: {
    CSP_ENABLED: undefined,
    VERCEL_ENV: undefined,
    NEXT_PUBLIC_API_URL: "http://api.test",
    NEXT_PUBLIC_GA_MEASUREMENT_ID: undefined,
    CSP_REPORT_URI: undefined,
  },
}));

import proxyMiddleware, { config as proxyConfig } from "@/proxy";

type ProxyCallback = (
  auth: ClerkMiddlewareAuth,
  request: NextRequest
) => Promise<NextResponse>;

const runProxy = proxyMiddleware as unknown as ProxyCallback;

const RESOLVED_ORG_SLUG = "acme";

function makeRequest(
  pathname: string,
  host = "localhost:3000",
  userAgent?: string
): NextRequest {
  const url = new URL(pathname, `http://${host}`);
  const nextUrl = {
    pathname: url.pathname,
    searchParams: url.searchParams,
    toString: () => url.toString(),
    clone: () => new URL(url),
  };
  const headers = new Headers();
  headers.set("host", host);
  if (userAgent) {
    headers.set("user-agent", userAgent);
  }
  return {
    nextUrl,
    headers,
    cookies: NO_COOKIES,
  } as unknown as NextRequest;
}

const NO_COOKIES = { get: () => undefined };

const noopAuth = (() =>
  Promise.resolve({
    userId: null,
    orgSlug: null,
    getToken: () => Promise.resolve(null),
  })) as unknown as ClerkMiddlewareAuth;

const orgResolvingAuth = (() =>
  Promise.resolve({
    userId: "user_1",
    orgSlug: RESOLVED_ORG_SLUG,
    getToken: () => Promise.resolve(null),
  })) as unknown as ClerkMiddlewareAuth;

describe("proxy.ts middleware composition order (ISS-4530)", () => {
  beforeEach(() => {
    callOrder.length = 0;
    stageBehavior.redirectPathname = null;
    stageBehavior.redirectStatus = RedirectStatus.Temporary;
    stageBehavior.successorSearchParams = null;
    stageBehavior.requiresOrgSlug = false;
    stageBehavior.rewriteLegacyIssueUnfurl = false;
    captured.analyticsRequest = null;
    captured.legacyUnfurlOrgSlug = null;
    captured.legacyUnfurlPathname = null;
    captured.legacyUnfurlUserAgent = null;
    captured.redirectPathname = null;
    captured.redirectOrgSlug = null;
    captured.redirectSearchParams = null;
    captured.successorSearchParamsPathname = null;
    captured.successorSearchParamsOrgSlug = null;
  });

  it("runs the full happy path in order: security -> routeRedirect -> analytics", async () => {
    const response = await runProxy(noopAuth, makeRequest("/dashboard"));

    expect(callOrder).toEqual([
      STAGE_SECURITY,
      STAGE_ROUTE_REDIRECT,
      STAGE_ANALYTICS,
    ]);
    expect(response.headers.get(SECURITY_HEADER_NAME)).toBe(
      SECURITY_HEADER_VALUE
    );
    expect(response.headers.get(ANALYTICS_HEADER_NAME)).toBe(
      ANALYTICS_HEADER_VALUE
    );
    expect(response.headers.get(MIDDLEWARE_HEADER_NAME)).toBeNull();
  });

  it("forwards the inbound NextRequest into the analytics stage", async () => {
    const request = makeRequest("/ingest?ph=1");
    await runProxy(noopAuth, request);

    expect(captured.analyticsRequest).toBe(request);
  });

  it("computes security headers BEFORE routeRedirect (they front the chain)", async () => {
    await runProxy(noopAuth, makeRequest("/dashboard"));
    expect(callOrder.indexOf(STAGE_SECURITY)).toBeLessThan(
      callOrder.indexOf(STAGE_ROUTE_REDIRECT)
    );
  });

  it("forwards the pathname and lazily-resolved org slug into routeRedirect", async () => {
    stageBehavior.requiresOrgSlug = true;

    await runProxy(orgResolvingAuth, makeRequest("/settings"));

    expect(captured.redirectPathname).toBe("/settings");
    expect(captured.redirectOrgSlug).toBe(RESOLVED_ORG_SLUG);
  });

  it("forwards search params into routeRedirect", async () => {
    await runProxy(noopAuth, makeRequest("/search?q=ISS-4405"));

    expect(captured.redirectSearchParams?.get("q")).toBe("ISS-4405");
  });

  it("short-circuits at routeRedirect and never runs analytics", async () => {
    stageBehavior.redirectPathname = "/acme/issues/ISS-1";

    const response = await runProxy(noopAuth, makeRequest("/features/ISS-1"));

    expect(callOrder).toContain(STAGE_ROUTE_REDIRECT);
    expect(callOrder).not.toContain(STAGE_ANALYTICS);
    expect(response.headers.get(SECURITY_HEADER_NAME)).toBe(
      SECURITY_HEADER_VALUE
    );
    expect(response.status).toBe(RedirectStatus.Temporary);
    expect(response.headers.get("location")).toContain("/acme/issues/ISS-1");
  });

  it("forwards the resolver's redirect status verbatim", async () => {
    stageBehavior.redirectPathname = "/acme/issues/ISS-1";
    stageBehavior.redirectStatus = RedirectStatus.Permanent;

    const permanent = await runProxy(
      noopAuth,
      makeRequest("/acme/features/ISS-1")
    );
    expect(permanent.status).toBe(RedirectStatus.Permanent);

    stageBehavior.redirectStatus = RedirectStatus.Temporary;

    const temporary = await runProxy(
      noopAuth,
      makeRequest("/acme/features/ISS-1")
    );
    expect(temporary.status).toBe(RedirectStatus.Temporary);
  });

  it("overlays the retired route's successor query onto the redirect", async () => {
    stageBehavior.redirectPathname = "/acme/settings";
    stageBehavior.successorSearchParams = {
      set: { tab: "organization" },
      remove: [],
    };

    const response = await runProxy(
      noopAuth,
      makeRequest("/acme/organization?keep=1")
    );

    const location = response.headers.get("location") ?? "";
    const target = new URL(location, "http://localhost:3000");
    expect(target.pathname).toBe("/acme/settings");
    expect(target.searchParams.get("tab")).toBe("organization");
    expect(target.searchParams.get("keep")).toBe("1");
  });

  it("lets the successor query BEAT a stale same-key param on the bookmark", async () => {
    stageBehavior.redirectPathname = "/acme/settings";
    stageBehavior.successorSearchParams = {
      set: { tab: "organization" },
      remove: [],
    };

    const response = await runProxy(
      noopAuth,
      makeRequest("/acme/organization?tab=profile")
    );

    const target = new URL(
      response.headers.get("location") ?? "",
      "http://localhost:3000"
    );
    expect(target.searchParams.getAll("tab")).toEqual(["organization"]);
  });

  it("strips the keys that would outrank the successor's own query", async () => {
    stageBehavior.redirectPathname = "/acme/settings";
    stageBehavior.successorSearchParams = {
      set: { tab: "organization" },
      remove: [
        SettingsIntegrationCallbackParam.GitHub,
        SettingsIntegrationCallbackParam.Google,
      ],
    };

    const response = await runProxy(
      noopAuth,
      makeRequest("/acme/organization?github=bogus&google=bogus&version=3")
    );

    const target = new URL(
      response.headers.get("location") ?? "",
      "http://localhost:3000"
    );
    expect(
      target.searchParams.get(SettingsIntegrationCallbackParam.GitHub)
    ).toBeNull();
    expect(
      target.searchParams.get(SettingsIntegrationCallbackParam.Google)
    ).toBeNull();
    expect(target.searchParams.get("tab")).toBe("organization");
    expect(target.searchParams.get("version")).toBe("3");
  });

  it("asks for the successor query using the INBOUND pathname and org slug", async () => {
    stageBehavior.requiresOrgSlug = true;
    stageBehavior.redirectPathname = "/acme/settings";

    await runProxy(orgResolvingAuth, makeRequest("/organization"));

    expect(captured.successorSearchParamsPathname).toBe("/organization");
    expect(captured.successorSearchParamsOrgSlug).toBe(RESOLVED_ORG_SLUG);
  });

  it("leaves the redirect query untouched when the successor needs none", async () => {
    stageBehavior.redirectPathname = "/acme/sessions";
    stageBehavior.successorSearchParams = null;

    const response = await runProxy(
      noopAuth,
      makeRequest("/acme/loops?version=3")
    );

    const target = new URL(
      response.headers.get("location") ?? "",
      "http://localhost:3000"
    );
    expect(target.pathname).toBe("/acme/sessions");
    expect(target.searchParams.get("version")).toBe("3");
    expect(target.searchParams.get("tab")).toBeNull();
  });

  it("rewrites legacy issue Slackbot unfurls before normal redirects", async () => {
    stageBehavior.rewriteLegacyIssueUnfurl = true;

    const response = await runProxy(
      noopAuth,
      makeRequest(
        "/acme/features/ISS-4405",
        "localhost:3000",
        SLACKBOT_USER_AGENT
      )
    );

    expect(callOrder).toContain(STAGE_ROUTE_REDIRECT);
    expect(captured.legacyUnfurlPathname).toBe("/acme/features/ISS-4405");
    expect(captured.legacyUnfurlOrgSlug).toBeNull();
    expect(captured.legacyUnfurlUserAgent).toBe(SLACKBOT_USER_AGENT);
    expect(callOrder).not.toContain(STAGE_ANALYTICS);
    expect(response.headers.get("x-middleware-rewrite")).toContain("/sign-in");
    expect(response.headers.get("x-middleware-rewrite")).toContain(
      "redirect_url="
    );
  });

  it("reaches analytics only when routeRedirect does not short-circuit", async () => {
    await runProxy(noopAuth, makeRequest("/dashboard"));
    expect(callOrder.at(-1)).toBe(STAGE_ANALYTICS);
  });
});

describe("proxy.ts config.matcher (ISS-4530)", () => {
  const APP_URL = "http://evil.example.com/dashboard";
  const STATIC_ASSET_URL = "http://evil.example.com/logo.png";

  it("still matches a normal app route", () => {
    expect(
      unstable_doesMiddlewareMatch({
        config: { matcher: proxyConfig.matcher },
        url: APP_URL,
      })
    ).toBe(true);
  });

  it("does not match a static asset excluded by the matcher", () => {
    expect(
      unstable_doesMiddlewareMatch({
        config: { matcher: proxyConfig.matcher },
        url: STATIC_ASSET_URL,
      })
    ).toBe(false);
  });
});
