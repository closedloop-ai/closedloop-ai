// @vitest-environment node

import { MY_ARTIFACTS_NAV_PATH } from "@repo/app/shared/lib/my-artifacts-nav";
import type { ClerkMiddlewareAuth } from "@repo/auth/server";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/security/proxy", () => ({
  noseconeOptions: {},
  securityMiddleware: () => () => Promise.resolve(new Response(null)),
}));

vi.mock("@repo/analytics/proxy", () => ({
  analyticsMiddleware: () => () => Promise.resolve(NextResponse.next()),
}));

vi.mock("@repo/auth/proxy", () => ({
  authMiddleware: (
    callback: (auth: ClerkMiddlewareAuth, request: NextRequest) => unknown
  ) => callback,
}));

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

import { RedirectStatus } from "@/lib/app-route-redirects";
import proxyMiddleware from "@/proxy";

type ProxyCallback = (
  auth: ClerkMiddlewareAuth,
  request: NextRequest
) => Promise<NextResponse>;

const runProxy = proxyMiddleware as unknown as ProxyCallback;

const ORG = "acme";
const ORIGIN = "http://localhost:3000";

function makeRequest(url: string): NextRequest {
  const parsed = new URL(url, ORIGIN);
  return {
    nextUrl: {
      pathname: parsed.pathname,
      searchParams: parsed.searchParams,
      toString: () => parsed.toString(),
      clone: () => new URL(parsed),
    },
    headers: new Headers({ host: "localhost:3000" }),
    cookies: { get: () => undefined },
  } as unknown as NextRequest;
}

function makeAuth(orgSlug: string | null): ClerkMiddlewareAuth {
  return (() =>
    Promise.resolve({
      userId: orgSlug ? "user_1" : null,
      orgSlug,
      getToken: () => Promise.resolve(null),
    })) as unknown as ClerkMiddlewareAuth;
}

async function redirectOf(url: string, orgSlug: string | null = ORG) {
  const response = await runProxy(makeAuth(orgSlug), makeRequest(url));
  return {
    status: response.status,
    location: new URL(response.headers.get("location") ?? "", ORIGIN),
  };
}

describe("ISS-4570 — the /features alias redirects permanently", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("emits 308 for an org-scoped legacy detail route, straight to /documents (ISS-12855)", async () => {
    const { status, location } = await redirectOf("/acme/features/ISS-6");

    expect(status).toBe(RedirectStatus.Permanent);
    expect(location.pathname).toBe("/acme/documents/ISS-6");
  });

  it("preserves the deep-link query the compat window exists for", async () => {
    const { status, location } = await redirectOf(
      "/acme/features/ISS-6?version=3"
    );

    expect(status).toBe(RedirectStatus.Permanent);
    expect(location.pathname).toBe("/acme/documents/ISS-6");
    expect(location.searchParams.get("version")).toBe("3");
  });

  it("emits 308 for the legacy list route, which has no page of its own", async () => {
    const { status, location } = await redirectOf("/acme/features");

    expect(status).toBe(RedirectStatus.Permanent);
    expect(location.pathname).toBe("/acme/issues");
  });

  it("still renames inside an org whose slug is literally 'features'", async () => {
    const { status, location } = await redirectOf(
      "/features/features/ISS-6",
      "features"
    );

    expect(status).toBe(RedirectStatus.Permanent);
    expect(location.pathname).toBe("/features/documents/ISS-6");
  });
});

describe("ISS-12855 — legacy document detail prefixes redirect to /documents", () => {
  const deepLinkQuery = "?tab=details&version=3&thread=th_1";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ["/acme/prds/PRD-1", "/acme/documents/PRD-1"],
    ["/acme/implementation-plans/PLN-1", "/acme/documents/PLN-1"],
    ["/acme/issues/ISS-6", "/acme/documents/ISS-6"],
  ])("emits 302 for %s", async (source, target) => {
    const { status, location } = await redirectOf(source);

    expect(status).toBe(RedirectStatus.Temporary);
    expect(location.pathname).toBe(target);
  });

  it.each([
    ["/acme/prds/PRD-1", "/acme/documents/PRD-1"],
    ["/acme/implementation-plans/PLN-1", "/acme/documents/PLN-1"],
    ["/acme/issues/ISS-6", "/acme/documents/ISS-6"],
    ["/acme/features/ISS-6", "/acme/documents/ISS-6"],
    ["/prds/PRD-1", "/acme/documents/PRD-1"],
    ["/features/ISS-6", "/acme/documents/ISS-6"],
  ])(
    "keeps every query parameter of %s byte-for-byte",
    async (source, target) => {
      const { location } = await redirectOf(`${source}${deepLinkQuery}`);

      expect(location.pathname).toBe(target);
      expect(location.search).toBe(deepLinkQuery);
    }
  );
});

describe("ISS-4570 — every caller-dependent redirect stays temporary", () => {
  it("emits 302 when the rename also injects the caller's org prefix", async () => {
    const { status, location } = await redirectOf("/features/ISS-6");

    expect(status).toBe(RedirectStatus.Temporary);
    expect(location.pathname).toBe("/acme/documents/ISS-6");
  });

  it("emits 302 for that same URL with no active org", async () => {
    const { status, location } = await redirectOf("/features/ISS-6", null);

    expect(status).toBe(RedirectStatus.Temporary);
    expect(location.pathname).toBe("/documents/ISS-6");
  });

  it("emits 302 for a plain missing-org-prefix redirect", async () => {
    const { status, location } = await redirectOf("/settings");

    expect(status).toBe(RedirectStatus.Temporary);
    expect(location.pathname).toBe("/acme/settings");
  });

  it("emits 302 for a retired-route forward (ISS-5011 /organization)", async () => {
    const { status, location } = await redirectOf("/acme/organization");

    expect(status).toBe(RedirectStatus.Temporary);
    expect(location.pathname).toBe("/acme/settings");
  });

  it("emits 302 for the empty-search forward", async () => {
    const { status, location } = await redirectOf("/acme/search");

    expect(status).toBe(RedirectStatus.Temporary);
    expect(location.pathname).toBe(`/acme${MY_ARTIFACTS_NAV_PATH}`);
  });
});

describe("ISS-14869 — /my-tasks forwards to /my-artifacts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("emits a 302 to the org-scoped My Artifacts route", async () => {
    const { status, location } = await redirectOf("/acme/my-tasks");

    expect(status).toBe(302);
    expect(location.pathname).toBe(`/acme${MY_ARTIFACTS_NAV_PATH}`);
  });

  it("adds the org prefix to a bare /my-tasks in the same hop", async () => {
    const { status, location } = await redirectOf("/my-tasks");

    expect(status).toBe(302);
    expect(location.pathname).toBe(`/acme${MY_ARTIFACTS_NAV_PATH}`);
  });

  it("keeps the query string", async () => {
    const { status, location } = await redirectOf(
      "/acme/my-tasks?view=board&page=2"
    );

    expect(status).toBe(302);
    expect(location.pathname).toBe(`/acme${MY_ARTIFACTS_NAV_PATH}`);
    expect(location.searchParams.get("view")).toBe("board");
    expect(location.searchParams.get("page")).toBe("2");
  });
});
