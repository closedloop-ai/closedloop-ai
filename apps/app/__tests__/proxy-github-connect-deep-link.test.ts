// @vitest-environment node

import { NextRequest, type NextResponse } from "next/server";
import { describe, expect, it, vi } from "vitest";
import {
  GITHUB_CONNECT_PATHNAME,
  GITHUB_CONNECT_REDIRECT_PARAM,
} from "@/lib/github-connect-redirect";
import proxy from "@/proxy";

vi.mock("@repo/auth/proxy", () => ({
  authMiddleware: (handler: ProxyHandler) => handler,
}));

type AuthState = { userId: string | null; orgSlug?: string | null };

type ProxyHandler = (
  auth: () => Promise<AuthState>,
  request: NextRequest
) => Promise<NextResponse>;

const APP_ORIGIN = "https://app.closedloop.ai";
const DESKTOP_AUTHORIZE_PATH = "/settings/integrations/desktop/authorize";

const AUTHORIZE_SEARCH =
  "?code_challenge=abc123&code_challenge_method=S256&state=xyz789" +
  "&redirect_uri=http%3A%2F%2F127.0.0.1%3A51789%2Fcallback" +
  "&gateway_public_key=LS0tLS1CRUdJTg";

const runProxy = proxy as unknown as ProxyHandler;

const signedOut = () => Promise.resolve({ userId: null, orgSlug: null });
const signedIn = () =>
  Promise.resolve({ userId: "user_123", orgSlug: "closedloop-ai" });

function appRequest(pathname: string, search = ""): NextRequest {
  return new NextRequest(`${APP_ORIGIN}${pathname}${search}`);
}

describe("apps/app/proxy.ts — GitHub connect deep link stays wired (PLN-1526)", () => {
  it("sends a signed-out desktop authorize request to the connect entry", async () => {
    const response = await runProxy(
      signedOut,
      appRequest(DESKTOP_AUTHORIZE_PATH, AUTHORIZE_SEARCH)
    );

    expect(response.status).toBe(302);

    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe(GITHUB_CONNECT_PATHNAME);
    expect(location.searchParams.get(GITHUB_CONNECT_REDIRECT_PARAM)).toBe(
      `${DESKTOP_AUTHORIZE_PATH}${AUTHORIZE_SEARCH}`
    );
  });

  it("leaves a signed-in desktop authorize request on the org-scoped redirect", async () => {
    const response = await runProxy(
      signedIn,
      appRequest(DESKTOP_AUTHORIZE_PATH, AUTHORIZE_SEARCH)
    );

    expect(response.status).toBe(302);

    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe(`/closedloop-ai${DESKTOP_AUTHORIZE_PATH}`);
    expect(location.searchParams.get("state")).toBe("xyz789");
  });

  it("does not intercept a signed-out request for a sibling settings route", async () => {
    const response = await runProxy(
      signedOut,
      appRequest("/settings/integrations/desktop/connect")
    );

    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});
