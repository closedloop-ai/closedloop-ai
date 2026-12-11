// @vitest-environment node

import {
  DESKTOP_AUTHORIZE_RUN_COOKIE,
  DESKTOP_OAUTH_CALLBACK_TIMEOUT_MS,
  DesktopSignInMethod,
  encodeDesktopGatewayPublicKey,
} from "@repo/api/src/types/desktop-authorize-url";
import { DESKTOP_AUTHORIZE_ACCESS_DENIED } from "@repo/app/onboarding/lib/desktop-authorize-redirect";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDesktopAuthorizeRun,
  type DesktopAuthorizeRun,
  encodeDesktopAuthorizeRunCookie,
  parseDesktopAuthorizeRunCookie,
} from "@/lib/desktop-authorize-run";
import { DESKTOP_LOGIN_CANCEL_PATHNAME } from "@/lib/desktop-login-cancel";
import { GET } from "../route";

const ORIGIN = "https://app.closedloop.ai";
const NOW = Date.UTC(2026, 9, 14);
const AGE = 60_000;
const SEARCH = `?${new URLSearchParams({
  code_challenge: "challenge",
  code_challenge_method: "S256",
  state: "pending-state",
  redirect_uri: "http://127.0.0.1:49517/cb",
  gateway_id: "gateway-1",
  gateway_public_key: encodeDesktopGatewayPublicKey("public-key"),
  provider: DesktopSignInMethod.GitHub,
})}`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("browser abort of a pending Desktop login", () => {
  it.each([false, true])(
    "logout aborts a run with user binding %s",
    (bound) => {
      const run = pendingRun();
      if (bound) {
        run.userId = "user-1";
      }
      expect(observeCancellation(GET(request({ run })))).toEqual(
        expectedCancellation(run)
      );
    }
  );

  it("explicit Cancel aborts its matching run before authentication", () => {
    const run = pendingRun();
    expect(
      observeCancellation(GET(request({ run, search: `?state=${run.state}` })))
    ).toEqual(expectedCancellation(run));
  });

  it("a stale Cancel does not consume or abort a replacement run", () => {
    const response = GET(
      request({ run: pendingRun(), search: "?state=older-state" })
    );
    expect(response.headers.get("location")).toBe(`${ORIGIN}/`);
    expect(response.cookies.get(DESKTOP_AUTHORIZE_RUN_COOKIE)).toBeUndefined();
  });

  it.each([
    ["absent", undefined],
    ["malformed", "%%%"],
    ["consumed", { ...pendingRun(), consumed: true }],
    [
      "expired",
      {
        ...pendingRun(),
        issuedAt: NOW - DESKTOP_OAUTH_CALLBACK_TIMEOUT_MS - 1,
      },
    ],
    ["wrong state", { ...pendingRun(), state: "not-the-query-state" }],
    [
      "off-loopback",
      {
        ...pendingRun(),
        query: SEARCH.replace(
          encodeURIComponent("http://127.0.0.1:49517/cb"),
          encodeURIComponent("https://evil.test/cb")
        ),
      },
    ],
  ] as const)(
    "logout with an %s run keeps ordinary web navigation",
    (_label, run) => {
      const response = GET(request({ run }));
      expect(response.headers.get("location")).toBe(`${ORIGIN}/`);
      expect(
        response.cookies.get(DESKTOP_AUTHORIZE_RUN_COOKIE)
      ).toBeUndefined();
    }
  );

  it("preserves the expired-session recovery destination without accepting an open redirect", () => {
    expect(
      GET(request({ search: "?returnTo=/sign-in" })).headers.get("location")
    ).toBe(`${ORIGIN}/sign-in`);
    expect(
      GET(request({ search: "?returnTo=https://evil.test" })).headers.get(
        "location"
      )
    ).toBe(`${ORIGIN}/`);
  });

  it.each<Record<string, string>>([
    { rsc: "1" },
    { "next-router-prefetch": "1" },
    { purpose: "prefetch" },
    { "sec-fetch-dest": "empty" },
  ])(
    "leaves the run for the document navigation after a speculative request: %j",
    (headers) => {
      const run = pendingRun();
      const response = GET(request({ run, headers }));
      expect(response.status).toBe(204);
      expect(response.headers.get("location")).toBeNull();
      expect(
        response.cookies.get(DESKTOP_AUTHORIZE_RUN_COOKIE)
      ).toBeUndefined();
      expect(observeCancellation(GET(request({ run })))).toEqual(
        expectedCancellation(run)
      );
    }
  );

  it("accepts a same-site document return without a pending run", () => {
    const response = GET(
      request({ headers: { "sec-fetch-site": "same-site" } })
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/`);
  });

  it("aborts a pending run on a same-site document return", () => {
    const run = pendingRun();
    expect(
      observeCancellation(
        GET(request({ run, headers: { "sec-fetch-site": "same-site" } }))
      )
    ).toEqual(expectedCancellation(run));
  });

  it("rejects cross-site navigation without consuming the run", () => {
    const response = GET(
      request({
        run: pendingRun(),
        headers: { "sec-fetch-site": "cross-site" },
      })
    );
    expect(response.status).toBe(403);
    expect(response.cookies.get(DESKTOP_AUTHORIZE_RUN_COOKIE)).toBeUndefined();
  });

  it("rejects an empty cancellation state", () => {
    const response = GET(request({ run: pendingRun(), search: "?state=" }));
    expect(response.status).toBe(400);
    expect(response.cookies.get(DESKTOP_AUTHORIZE_RUN_COOKIE)).toBeUndefined();
  });
});

function pendingRun(): DesktopAuthorizeRun {
  const run = createDesktopAuthorizeRun(SEARCH, NOW - AGE);
  if (!run) {
    throw new Error("Invalid Desktop authorize test fixture");
  }
  return run;
}

function request({
  run,
  headers = {},
  search = "",
}: {
  run?: DesktopAuthorizeRun | string;
  headers?: Record<string, string>;
  search?: string;
}): NextRequest {
  const cookie =
    typeof run === "string" ? run : run && encodeDesktopAuthorizeRunCookie(run);
  return new NextRequest(`${ORIGIN}${DESKTOP_LOGIN_CANCEL_PATHNAME}${search}`, {
    headers: {
      "sec-fetch-site": "same-origin",
      "sec-fetch-dest": "document",
      ...(cookie
        ? { cookie: `${DESKTOP_AUTHORIZE_RUN_COOKIE}=${cookie}` }
        : {}),
      ...headers,
    },
  });
}

function observeCancellation(response: ReturnType<typeof GET>) {
  const url = new URL(response.headers.get("location") ?? "");
  const cookie = response.cookies.get(DESKTOP_AUTHORIZE_RUN_COOKIE);
  return {
    status: response.status,
    callback: url.origin + url.pathname,
    error: url.searchParams.get("error"),
    state: url.searchParams.get("state"),
    hasCode: url.searchParams.has("code"),
    run: parseDesktopAuthorizeRunCookie(cookie?.value, NOW),
    maxAge: cookie?.maxAge,
    cacheControl: response.headers.get("cache-control"),
    replayLocation: GET(request({ run: cookie?.value })).headers.get(
      "location"
    ),
  };
}

function expectedCancellation(run: DesktopAuthorizeRun) {
  return {
    status: 303,
    callback: "http://127.0.0.1:49517/cb",
    error: DESKTOP_AUTHORIZE_ACCESS_DENIED,
    state: run.state,
    hasCode: false,
    run: { ...run, consumed: true },
    maxAge: (DESKTOP_OAUTH_CALLBACK_TIMEOUT_MS - AGE) / 1000,
    cacheControl: "no-store",
    replayLocation: `${ORIGIN}/`,
  };
}
