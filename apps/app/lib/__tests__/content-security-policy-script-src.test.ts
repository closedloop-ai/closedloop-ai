import { buildContentSecurityPolicyHeaders } from "@repo/auth/local-trusted-csp";
import { describe, expect, test } from "vitest";
import {
  buildConnectSrc,
  buildScriptSources,
  narrowPolicy,
} from "../content-security-policy";

const CLERK_HOST = "clerk.example.test";
const PUBLISHABLE_KEY = `pk_test_${btoa(`${CLERK_HOST}$`)}`;
const CLERK_SOURCE = `https://${CLERK_HOST}`;
const GA_SOURCE = "https://www.googletagmanager.com";
const TURNSTILE_SOURCE = "https://challenges.cloudflare.com";
const VALID_GA_ID = "G-ABC123";
const STRICT_DYNAMIC = "'strict-dynamic'";
const STRIPE_SOURCES = ["https://js.stripe.com", "https://*.js.stripe.com"];
const MAPS_SOURCE = "https://maps.googleapis.com";
const STRIPE_OR_MAPS_HOST = /stripe\.com|maps\.googleapis\.com/;
const POSTHOG_SOURCE_PATTERN = /posthog\.com/;
const NONCE = "bm9uY2U=";
const WHITESPACE = /\s+/;

function sourcesOf(policy: string, name: string): string[] {
  const directive = policy
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name} `));
  return directive?.split(WHITESPACE).slice(1) ?? [];
}

function scriptSrcOf(policy: string): string[] {
  return sourcesOf(policy, "script-src");
}

function strictPolicy(): string {
  const headers = buildContentSecurityPolicyHeaders({ strict: true }, NONCE);
  return (
    headers.find(([name]) => name === "content-security-policy")?.[1] ?? ""
  );
}

describe("narrowPolicy (ISS-13490)", () => {
  test("the unnarrowed policy carries what the ticket removes", () => {
    const policy = strictPolicy();
    const sources = scriptSrcOf(policy);

    expect(sources).toContain(STRICT_DYNAMIC);
    expect(sources).toContain(MAPS_SOURCE);
    expect(sources).toEqual(expect.arrayContaining(STRIPE_SOURCES));
    for (const name of ["connect-src", "frame-src"]) {
      expect(
        sourcesOf(policy, name).some((source) =>
          STRIPE_OR_MAPS_HOST.test(source)
        )
      ).toBe(true);
    }
  });

  test("removes 'strict-dynamic', Stripe and Maps, keeps the nonce and self", () => {
    const sources = scriptSrcOf(narrowPolicy(strictPolicy(), [CLERK_SOURCE]));

    expect(sources).not.toContain(STRICT_DYNAMIC);
    expect(sources).not.toContain(MAPS_SOURCE);
    for (const stripe of STRIPE_SOURCES) {
      expect(sources).not.toContain(stripe);
    }
    expect(sources).toContain(`'nonce-${NONCE}'`);
    expect(sources).toContain("'self'");
    expect(sources).toContain(CLERK_SOURCE);
  });

  test("outside script-src, removes only the Stripe and Maps hosts", () => {
    const policy = strictPolicy();
    const others = (value: string) =>
      value
        .split(";")
        .map((part) => part.trim())
        .filter((part) => !part.startsWith("script-src "));
    const withoutStripeOrMaps = others(policy).map((directive) =>
      directive
        .split(WHITESPACE)
        .filter((source) => !STRIPE_OR_MAPS_HOST.test(source))
        .join(" ")
    );

    expect(others(narrowPolicy(policy, [CLERK_SOURCE]))).toEqual(
      withoutStripeOrMaps
    );
  });

  test("does not touch script-src-elem or a lookalike directive name", () => {
    const policy = `script-src-elem https://js.stripe.com ${STRICT_DYNAMIC}; script-src 'self'`;

    expect(narrowPolicy(policy, [])).toBe(
      `script-src-elem https://js.stripe.com ${STRICT_DYNAMIC}; script-src 'self'`
    );
  });
});

describe("buildScriptSources", () => {
  test("names Clerk's frontend API host from the publishable key", () => {
    expect(
      buildScriptSources({
        clerkPublishableKey: PUBLISHABLE_KEY,
        gaMeasurementId: undefined,
      })
    ).toEqual([CLERK_SOURCE, TURNSTILE_SOURCE]);
  });

  test("adds Google Tag Manager only for a measurement id GA will mount under", () => {
    const sources = (gaMeasurementId: string) =>
      buildScriptSources({
        clerkPublishableKey: PUBLISHABLE_KEY,
        gaMeasurementId,
      });

    expect(sources(VALID_GA_ID)).toContain(GA_SOURCE);
    expect(sources("G-placeholder-GAID")).not.toContain(GA_SOURCE);
  });

  test("names only Turnstile for an absent or malformed key", () => {
    for (const clerkPublishableKey of [undefined, "", "pk_test_%%%", "nope"]) {
      expect(
        buildScriptSources({ clerkPublishableKey, gaMeasurementId: undefined })
      ).toEqual([TURNSTILE_SOURCE]);
    }
  });
});

describe("connect-src (ISS-13491)", () => {
  test("no longer admits any PostHog host", () => {
    const sources = buildConnectSrc({
      apiUrl: "https://api.closedloop.test",
      environment: "prod",
      gaMeasurementId: VALID_GA_ID,
      electronHostnames: [],
    });

    expect(sources.some((source) => POSTHOG_SOURCE_PATTERN.test(source))).toBe(
      false
    );
  });
});
