import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { type NextFetchEvent, NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/auth/proxy", () => ({
  authMiddleware:
    (handler: (auth: unknown, request: NextRequest) => unknown) =>
    (request: NextRequest) =>
      handler(undefined, request),
}));

import proxy, { config } from "@/proxy";

const API_ORIGIN = "https://api.example.test";
const NO_EVENT = { waitUntil: () => undefined } as unknown as NextFetchEvent;

function request(path: string): NextRequest {
  return new NextRequest(`${API_ORIGIN}${path}`, {
    headers: { cookie: "__session=token" },
  });
}

describe("/ingest on apps/api", () => {
  it("forwards to PostHog without the cookie header, keeping the CORS headers", async () => {
    const response = await proxy(request("/ingest/e/"), NO_EVENT);

    expect(response?.headers.get("x-middleware-rewrite")).toBe(
      "https://us.i.posthog.com/e/"
    );
    expect(response?.headers.get("x-middleware-request-cookie")).toBeNull();
    expect(
      response?.headers.get("access-control-allow-methods")
    ).not.toBeNull();
  });

  it.each(["/documents", "/ingest/static/array.js"])(
    "leaves %s to its route",
    async (path) => {
      const response = await proxy(request(path), NO_EVENT);

      expect(response?.headers.get("x-middleware-rewrite")).toBeNull();
      expect(response?.headers.get("x-middleware-next")).toBe("1");
    }
  );

  it("runs the proxy for /ingest", () => {
    expect(
      unstable_doesMiddlewareMatch({
        config: { matcher: config.matcher },
        url: `${API_ORIGIN}/ingest/array/phc_test/config.js`,
      })
    ).toBe(true);
  });
});
