import { PUBLIC_STORYBOOK_FRAME_ORIGINS } from "@repo/api/src/types/storybook-origins";
import { buildContentSecurityPolicyHeaders } from "@repo/auth/local-trusted-csp";
import type { ClerkMiddlewareAuth } from "@repo/auth/server";
import type { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

const SELF = "self";
const CLERK_IMG = "https://img.clerk.com";
const IMG_EXTRA = "https://img-extra.example";
const CONNECT_EXTRA = "https://connect-extra.example";
const REPORT_URI =
  "https://csp-report.browser-intake-datadoghq.com/api/v2/logs";
const API_URL = "http://api.test";
const STRIPE_OR_MAPS_HOST = /stripe\.com|maps\.googleapis\.com/;
const TURNSTILE = "https://challenges.cloudflare.com";
const CLERK_PROTECT = "https://*.protect.clerk.com";
const POLICY_HEADER = /^content-security-policy/;
const WHITESPACE = /\s+/;
const NONCE = "bm9uY2U=";

type AuthMiddlewareOptions = {
  contentSecurityPolicy?: {
    strict?: boolean;
    reportOnly?: boolean;
    reportTo?: string;
    directives?: Record<string, string[]>;
  };
};

type CspRequest = { headers: Headers };
type AuthMiddlewareOptionsCallback = (
  request: CspRequest
) => AuthMiddlewareOptions;

const captured = vi.hoisted(() => ({
  resolveOptions: undefined as AuthMiddlewareOptionsCallback | undefined,
  rewritePolicy: undefined as ((policy: string) => string) | undefined,
}));

vi.mock("@repo/auth/proxy", () => ({
  authMiddleware: (
    callback: (auth: ClerkMiddlewareAuth, request: NextRequest) => unknown,
    options: AuthMiddlewareOptionsCallback,
    rewritePolicy: (policy: string) => string
  ) => {
    captured.resolveOptions = options;
    captured.rewritePolicy = rewritePolicy;
    return callback;
  },
}));

vi.mock("@repo/analytics/proxy", () => ({
  analyticsMiddleware: () => () => Promise.resolve(new Response()),
}));

vi.mock("@/lib/content-security-policy", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/content-security-policy")>();
  return {
    ...actual,
    shouldEnableContentSecurityPolicy: () => true,
  };
});

vi.mock("@repo/shared-platform/gateway-probe", () => ({
  getPossibleGatewayHostnames: () => [],
}));

vi.mock("@/env", () => ({
  env: {
    CSP_ENABLED: "true",
    VERCEL_ENV: "production",
    NEXT_PUBLIC_API_URL: "http://api.test",
    NEXT_PUBLIC_GA_MEASUREMENT_ID: undefined,
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_Y2xlcmsuZXhhbXBsZS50ZXN0JA",
    CSP_REPORT_URI:
      "https://csp-report.browser-intake-datadoghq.com/api/v2/logs",
    CSP_EXTRA_IMG_SRC: ["https://img-extra.example"],
    CSP_EXTRA_CONNECT_SRC: ["https://connect-extra.example"],
  },
}));

import "@/proxy";

describe("proxy script-src wiring (ISS-13490)", () => {
  it("hands Clerk's policy to a rewrite that drops 'strict-dynamic' and names Clerk's frontend API", () => {
    const rewritten = captured.rewritePolicy?.(
      "connect-src 'self'; script-src 'self' https://js.stripe.com 'strict-dynamic' 'nonce-abc'"
    );

    expect(rewritten).toBe(
      "connect-src 'self'; script-src 'self' 'nonce-abc' https://clerk.example.test https://challenges.cloudflare.com"
    );
  });
});

describe("proxy CSP directive wiring (ISS-7475)", () => {
  it("lands each CSP_EXTRA_* env list in its own directive, alongside the static allowlist", () => {
    const csp = captured.resolveOptions?.({
      headers: new Headers({ host: "app.test" }),
    })?.contentSecurityPolicy;
    expect(csp).toBeDefined();
    expect(csp?.strict).toBe(true);
    expect(csp?.reportOnly).toBe(true);
    expect(csp?.reportTo).toBe(REPORT_URI);

    const imgSrc = csp?.directives?.["img-src"] ?? [];
    const connectSrc = csp?.directives?.["connect-src"] ?? [];

    expect(imgSrc).toEqual(
      expect.arrayContaining([
        "data:",
        "https://avatars.githubusercontent.com",
        "https://img.shields.io",
        IMG_EXTRA,
      ])
    );
    expect(connectSrc).toEqual(
      expect.arrayContaining([API_URL, CONNECT_EXTRA])
    );

    expect(imgSrc).not.toContain(CONNECT_EXTRA);
    expect(connectSrc).not.toContain(IMG_EXTRA);
  });

  it("states Clerk's img-src defaults in the directive array apps/app hands Clerk", () => {
    const imgSrc =
      captured.resolveOptions?.({
        headers: new Headers({ host: "app.test" }),
      })?.contentSecurityPolicy?.directives?.["img-src"] ?? [];

    expect(imgSrc).toContain(SELF);
    expect(imgSrc).toContain(CLERK_IMG);
  });
});

describe("served policy hosts (ISS-13490 AC1)", () => {
  it("Clerk's policy names Stripe or Maps in connect-src, frame-src and script-src before the rewrite", () => {
    expect(
      new Set(stripeOrMapsSources(clerkPolicy()).map(([name]) => name))
    ).toEqual(new Set(["connect-src", "frame-src", "script-src"]));
  });

  it("no directive of the served policy names a Stripe or Google Maps host", () => {
    expect(stripeOrMapsSources(servedPolicy())).toEqual([]);
  });

  it("keeps Turnstile and Clerk bot protection", () => {
    const directives = directivesOf(servedPolicy());

    expect(directives.get("frame-src")).toEqual(
      expect.arrayContaining([TURNSTILE, CLERK_PROTECT])
    );
    expect(directives.get("script-src")).toEqual(
      expect.arrayContaining([TURNSTILE, CLERK_PROTECT])
    );
    expect(directives.get("connect-src")).toContain(`${CLERK_PROTECT}:*`);
  });
});

describe("served frame-src (ISS-14805)", () => {
  it("admits the public Storybook origins beside Clerk's own frames", () => {
    expect(directivesOf(servedPolicy()).get("frame-src")).toEqual(
      expect.arrayContaining([
        ...PUBLIC_STORYBOOK_FRAME_ORIGINS,
        TURNSTILE,
        CLERK_PROTECT,
      ])
    );
  });

  it("admits no other Storybook or preview host", () => {
    const frameSources = directivesOf(servedPolicy()).get("frame-src") ?? [];
    expect(
      frameSources.filter((source) => source.includes("stage.example"))
    ).toEqual([...PUBLIC_STORYBOOK_FRAME_ORIGINS]);
  });
});

function clerkPolicy(): string {
  const options =
    captured.resolveOptions?.({ headers: new Headers({ host: "app.test" }) })
      ?.contentSecurityPolicy ?? {};
  const header = buildContentSecurityPolicyHeaders(options, NONCE).find(
    ([name]) => POLICY_HEADER.test(name)
  );
  return header?.[1] ?? "";
}

function servedPolicy(): string {
  return captured.rewritePolicy?.(clerkPolicy()) ?? "";
}

function directivesOf(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(";").map((directive) => {
      const [name = "", ...sources] = directive.trim().split(WHITESPACE);
      return [name, sources];
    })
  );
}

function stripeOrMapsSources(policy: string): [string, string][] {
  return [...directivesOf(policy)].flatMap(([name, sources]) =>
    sources
      .filter((source) => STRIPE_OR_MAPS_HOST.test(source))
      .map((source): [string, string] => [name, source])
  );
}
