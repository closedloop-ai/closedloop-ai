import { type NextFetchEvent, NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AuthMode,
  E2E_LOCAL_TRUSTED_AUTH_ENABLED,
  E2E_LOCAL_TRUSTED_AUTH_ENV,
} from "../auth-mode";

const ENFORCING_HEADER = "content-security-policy";
const REPORT_ONLY_HEADER = "content-security-policy-report-only";
const CLERK_POLICY = "script-src 'self' 'strict-dynamic'";
const REWRITTEN_POLICY = "script-src 'self'";
const NO_EVENT = { waitUntil: () => undefined } as unknown as NextFetchEvent;
const ENV_KEYS = ["AUTH_MODE", E2E_LOCAL_TRUSTED_AUTH_ENV, "NODE_ENV"] as const;
const originalEnv = new Map<string, string | undefined>();

vi.mock("@clerk/nextjs/server", () => ({
  clerkMiddleware: () => () =>
    NextResponse.next({
      headers: {
        "content-security-policy": "script-src 'self' 'strict-dynamic'",
        "content-security-policy-report-only":
          "script-src 'self' 'strict-dynamic'",
      },
    }),
}));

vi.mock("next/navigation", () => ({ redirect: (url: string) => url }));

beforeEach(() => {
  for (const key of ENV_KEYS) {
    originalEnv.set(key, process.env[key]);
    Reflect.deleteProperty(process.env, key);
  }
  Reflect.set(process.env, "NODE_ENV", "test");
});

afterEach(() => {
  for (const [key, value] of originalEnv) {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      Reflect.set(process.env, key, value);
    }
  }
  originalEnv.clear();
});

describe("authMiddleware contentSecurityPolicy rewrite", () => {
  it("rewrites both policy headers Clerk set", async () => {
    Reflect.set(process.env, "AUTH_MODE", AuthMode.Clerk);
    const middleware = await build(() => REWRITTEN_POLICY);

    const response = await middleware(request(), NO_EVENT);

    expect(response?.headers.get(ENFORCING_HEADER)).toBe(REWRITTEN_POLICY);
    expect(response?.headers.get(REPORT_ONLY_HEADER)).toBe(REWRITTEN_POLICY);
  });

  it("passes the policy Clerk built to the rewrite", async () => {
    Reflect.set(process.env, "AUTH_MODE", AuthMode.Clerk);
    const rewrite = vi.fn(() => REWRITTEN_POLICY);
    const middleware = await build(rewrite);

    await middleware(request(), NO_EVENT);

    expect(rewrite).toHaveBeenCalledWith(CLERK_POLICY);
  });

  it("leaves Clerk's policy as built when no rewrite is given", async () => {
    Reflect.set(process.env, "AUTH_MODE", AuthMode.Clerk);
    const middleware = await build(undefined);

    const response = await middleware(request(), NO_EVENT);

    expect(response?.headers.get(ENFORCING_HEADER)).toBe(CLERK_POLICY);
  });

  it("rewrites the policy on the local_trusted path too", async () => {
    Reflect.set(process.env, "AUTH_MODE", AuthMode.LocalTrusted);
    Reflect.set(
      process.env,
      E2E_LOCAL_TRUSTED_AUTH_ENV,
      E2E_LOCAL_TRUSTED_AUTH_ENABLED
    );
    const middleware = await build((policy) =>
      policy.replace(" 'strict-dynamic'", "")
    );

    const response = await middleware(request(), NO_EVENT);

    expect(response?.headers.get(ENFORCING_HEADER)).toContain("script-src");
    expect(response?.headers.get(ENFORCING_HEADER)).not.toContain(
      "'strict-dynamic'"
    );
  });
});

async function build(rewrite: ((policy: string) => string) | undefined) {
  const { authMiddleware } = await import("../proxy");
  return authMiddleware(
    () => NextResponse.next(),
    () => ({ contentSecurityPolicy: { strict: true, reportOnly: false } }),
    rewrite
  );
}

function request(): NextRequest {
  return new NextRequest("http://localhost:3200/", {
    headers: { host: "localhost:3200" },
  });
}
