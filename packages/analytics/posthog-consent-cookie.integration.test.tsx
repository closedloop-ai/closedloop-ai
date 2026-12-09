// @vitest-environment-options {"url":"https://www.closedloop.ai/"}
import { Surface } from "@repo/api/src/types/surface-analytics";
import { render } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppEnvironment } from "./environment";
import {
  probeEvents,
  SHARED_COOKIE_DOMAIN,
  SHARED_SESSION_TOKEN,
} from "./posthog-shared-session-harness";

vi.mock("@next/third-parties/google", () => ({ GoogleAnalytics: () => null }));
vi.mock("@vercel/analytics/react", () => ({ Analytics: () => null }));
vi.mock("next/navigation", async () =>
  (
    await import("./posthog-shared-session-harness")
  ).providerDependencyMocks.navigation()
);
vi.mock("./keys", async () =>
  (
    await import("./posthog-shared-session-harness")
  ).providerDependencyMocks.keys()
);
vi.mock("@posthog/next", async () => {
  const shipped = await (
    await import("./posthog-shared-session-harness")
  ).shippedPostHogNext();
  const { NEXTJS_CLIENT_DEFAULTS } = await import(
    "./node_modules/@posthog/next/dist/shared/config.js"
  );
  const ShippedProvider = shipped.PostHogProvider as (props: {
    clientOptions?: Record<string, unknown>;
    children: ReactNode;
  }) => ReactNode;
  return {
    ...shipped,
    PostHogProvider: ({
      clientOptions,
      children,
    }: {
      clientOptions?: Record<string, unknown>;
      children: ReactNode;
    }) =>
      createElement(ShippedProvider, {
        clientOptions: { ...NEXTJS_CLIENT_DEFAULTS, ...clientOptions },
        children,
      }),
  };
});

const CONSENT_KEY = `__ph_opt_in_out_${SHARED_SESSION_TOKEN}`;

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response("{}", { status: 200 })))
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("consent stored in the cookie", () => {
  it("honours an opt-out cookie written before the page loaded, then writes a new choice to the cookie", async () => {
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API, and posthog-js reads `document.cookie`.
    globalThis.document.cookie = `${CONSENT_KEY}=0; path=/; domain=${SHARED_COOKIE_DOMAIN}`;
    expect(globalThis.document.readyState).toBe("complete");

    const { AnalyticsProvider } = await import("./provider");
    const { default: posthog } = await import("posthog-js");
    render(
      <AnalyticsProvider
        context={{
          surface: Surface.Marketing,
          environment: AppEnvironment.Production,
        }}
      >
        <div>Page</div>
      </AnalyticsProvider>
    );
    posthog.capture("iss12560_opted_out_probe");

    expect(posthog.__loaded).toBe(true);
    expect(posthog.get_explicit_consent_status()).toBe("denied");
    expect(probeEvents.map((event) => event.event)).not.toContain(
      "iss12560_opted_out_probe"
    );

    posthog.opt_in_capturing();
    posthog.capture("iss12560_opted_in_probe");

    expect(globalThis.document.cookie).toContain(`${CONSENT_KEY}=1`);
    expect(globalThis.localStorage.getItem(CONSENT_KEY)).toBeNull();
    expect(probeEvents.map((event) => event.event)).toContain(
      "iss12560_opted_in_probe"
    );
  });
});
