// @vitest-environment node

import { NextRequest, type NextResponse } from "next/server";
import { describe, expect, it, vi } from "vitest";
import {
  AUTH_BOUNCE_CEILING,
  AUTH_BOUNCE_COOKIE,
  AUTH_RETURN_PARAM,
} from "@/lib/auth-bounce-guard";
import proxy from "@/proxy";

vi.mock("@repo/auth/proxy", () => ({
  authMiddleware: (handler: ProxyHandler) => handler,
}));

vi.mock("@repo/security/proxy", () => ({
  noseconeOptions: {},
  securityMiddleware: () => () => Promise.resolve(new Response(null)),
}));

vi.mock("@repo/analytics/proxy", () => ({
  analyticsMiddleware: (response: NextResponse) => () =>
    Promise.resolve(response),
}));

type ProxyHandler = (
  auth: () => Promise<{ userId: string | null; orgSlug?: string | null }>,
  request: NextRequest
) => Promise<NextResponse>;

const runProxy = proxy as unknown as ProxyHandler;

const PROTECTED_URL =
  "https://app.closedloop.ai/closedloop-ai/issues/ISS-10754";
const SIGN_UP_URL = `https://app.closedloop.ai/sign-up?${AUTH_RETURN_PARAM}=${encodeURIComponent(PROTECTED_URL)}`;
const STALE_SESSION_COOKIE = "__session_prod";
const HTTP_TEMPORARY_REDIRECT = 302;

const signedOut = () => Promise.resolve({ orgSlug: null, userId: null });
const signedIn = () =>
  Promise.resolve({ orgSlug: "closedloop-ai", userId: "user_1" });

function signUpRequest(bounceCount?: number): NextRequest {
  const cookies = [
    `${STALE_SESSION_COOKIE}=stale`,
    "__client_uat_prod=1700000000",
  ];
  if (bounceCount !== undefined) {
    cookies.push(`${AUTH_BOUNCE_COOKIE}=${bounceCount}`);
  }
  return new NextRequest(SIGN_UP_URL, {
    headers: { cookie: cookies.join("; "), host: "app.closedloop.ai" },
  });
}

describe("proxy — the /sign-up self-redirect loop is bounded", () => {
  it("breaks the loop past the ceiling instead of serving another bounce", async () => {
    const response = await runProxy(
      signedOut,
      signUpRequest(AUTH_BOUNCE_CEILING)
    );

    expect(response.status).toBe(HTTP_TEMPORARY_REDIRECT);
    const location = response.headers.get("location");
    expect(location).not.toBeNull();

    const target = new URL(location as string);
    expect(target.pathname).toBe("/sign-up");
    expect(target.searchParams.has(AUTH_RETURN_PARAM)).toBe(false);
  });

  it("clears the refused session cookies at the scope prod actually sets them", async () => {
    const response = await runProxy(
      signedOut,
      signUpRequest(AUTH_BOUNCE_CEILING)
    );

    const setCookies = response.headers.getSetCookie();

    for (const name of [STALE_SESSION_COOKIE, "__client_uat_prod"]) {
      const deletions = setCookies.filter((value) =>
        value.startsWith(`${name}=;`)
      );
      expect(deletions).toHaveLength(2);
      expect(
        deletions.some((value) => value.includes("Domain=.closedloop.ai"))
      ).toBe(true);
      expect(deletions.some((value) => !value.includes("Domain="))).toBe(true);
      expect(deletions.every((value) => value.includes("Path=/"))).toBe(true);
      expect(deletions.every((value) => value.includes("Max-Age=0"))).toBe(
        true
      );
    }
  });

  it("leaves the counter standing so a failed break escalates instead of resetting", async () => {
    const response = await runProxy(
      signedOut,
      signUpRequest(AUTH_BOUNCE_CEILING)
    );

    expect(
      response.cookies.getAll().some((c) => c.name === AUTH_BOUNCE_COOKIE)
    ).toBe(false);
  });

  it("never breaks for an ordinary signed-out browser carrying __client_uat=0", async () => {
    const response = await runProxy(
      signedOut,
      new NextRequest(SIGN_UP_URL, {
        headers: {
          cookie: "__client_uat_prod=0; __clerk_db_jwt=dev",
          host: "app.closedloop.ai",
        },
      })
    );

    expect(response.status).not.toBe(HTTP_TEMPORARY_REDIRECT);
    expect(response.cookies.get(AUTH_BOUNCE_COOKIE)).toBeUndefined();
  });

  it("records a bounce under the ceiling without short-circuiting the request", async () => {
    const response = await runProxy(signedOut, signUpRequest());

    expect(response.status).not.toBe(HTTP_TEMPORARY_REDIRECT);
    const stamped = response.cookies.get(AUTH_BOUNCE_COOKIE);
    expect(stamped?.value).toBe("1");
    expect(stamped?.httpOnly).toBe(true);
    expect(stamped?.secure).toBe(true);
  });

  it("increments an existing count rather than restarting it", async () => {
    const response = await runProxy(signedOut, signUpRequest(1));
    expect(response.cookies.get(AUTH_BOUNCE_COOKIE)?.value).toBe("2");
  });

  it("does not mark a plain-HTTP bounce cookie Secure", async () => {
    const response = await runProxy(
      signedOut,
      new NextRequest(
        `http://localhost:3000/sign-up?${AUTH_RETURN_PARAM}=${encodeURIComponent("http://localhost:3000/acme/my-artifacts")}`,
        {
          headers: {
            cookie: `${STALE_SESSION_COOKIE}=stale; __client_uat=1700000000`,
            host: "localhost:3000",
          },
        }
      )
    );
    expect(response.cookies.get(AUTH_BOUNCE_COOKIE)?.secure).toBe(false);
  });
});

describe("proxy — the guard stays out of the way otherwise", () => {
  it("leaves a signed-in caller's sign-up request untouched", async () => {
    const response = await runProxy(
      signedIn,
      signUpRequest(AUTH_BOUNCE_CEILING)
    );

    expect(response.status).not.toBe(HTTP_TEMPORARY_REDIRECT);
    expect(response.cookies.get(AUTH_BOUNCE_COOKIE)).toBeUndefined();
  });

  it("leaves a sign-up visit that presents no Clerk session untouched", async () => {
    const response = await runProxy(
      signedOut,
      new NextRequest(SIGN_UP_URL, {
        headers: { cookie: "sidebar:state=true", host: "app.closedloop.ai" },
      })
    );

    expect(response.status).not.toBe(HTTP_TEMPORARY_REDIRECT);
    expect(response.cookies.get(AUTH_BOUNCE_COOKIE)).toBeUndefined();
  });

  it("stamps nothing on an ordinary authenticated route", async () => {
    const response = await runProxy(
      signedIn,
      new NextRequest("https://app.closedloop.ai/closedloop-ai/dashboard", {
        headers: {
          cookie: `${STALE_SESSION_COOKIE}=live`,
          host: "app.closedloop.ai",
        },
      })
    );

    expect(response.cookies.get(AUTH_BOUNCE_COOKIE)).toBeUndefined();
  });
});
