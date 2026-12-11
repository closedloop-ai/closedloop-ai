// @vitest-environment node

import type { ClerkMiddlewareAuth } from "@repo/auth/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest, type NextResponse } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/security/proxy", () => ({
  noseconeOptions: {},
  securityMiddleware: () => () => Promise.resolve(new Response(null)),
}));

vi.mock("@repo/auth/proxy", () => ({
  authMiddleware: (
    callback: (auth: ClerkMiddlewareAuth, request: NextRequest) => unknown
  ) => callback,
}));

import proxyMiddleware, { config } from "@/proxy";

type ProxyCallback = (
  auth: ClerkMiddlewareAuth,
  request: NextRequest
) => Promise<NextResponse>;

const runProxy = proxyMiddleware as unknown as ProxyCallback;
const ORIGIN = "https://app.example.test";
const SIGNED_OUT = (() =>
  Promise.resolve({
    orgSlug: null,
    userId: null,
  })) as unknown as ClerkMiddlewareAuth;

describe("/ingest on apps/app", () => {
  it("forwards /ingest/e/ without the cookie header", async () => {
    const response = await runProxy(SIGNED_OUT, ingestRequest("/ingest/e/"));

    expect(response.headers.get("x-middleware-rewrite")).toBe(
      "https://us.i.posthog.com/e/"
    );
    expect(response.headers.get("x-middleware-request-cookie")).toBeNull();
  });

  it("does not forward PostHog's scripts", async () => {
    const response = await runProxy(
      SIGNED_OUT,
      ingestRequest("/ingest/static/array.js")
    );

    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it.each([
    "/ingest",
    "/ingest/e/",
    "/ingest/static/array.js",
    "/ingest/array/phc_test/config.js",
  ])("runs the proxy for %s", (path) => {
    expect(
      unstable_doesMiddlewareMatch({
        config: { matcher: config.matcher },
        url: `${ORIGIN}${path}`,
      })
    ).toBe(true);
  });
});

function ingestRequest(path: string): NextRequest {
  return new NextRequest(`${ORIGIN}${path}`, {
    headers: { cookie: "__session=token" },
  });
}
