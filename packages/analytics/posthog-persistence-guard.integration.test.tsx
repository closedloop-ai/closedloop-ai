import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANALYTICS_PERSISTENCE_REPAIRED_EVENT,
  PersistedPersonInfoKey,
} from "./posthog-persistence-repair";

const TOKEN = "phc_iss8660_integration";
const STORAGE_KEY = `ph_${TOKEN}_posthog`;
const SESSION_ID = "0198c0de-0000-7000-8000-0000000000ff";
const HEALTHY_REFERRER = "https://www.google.com/search?q=closedloop";

vi.mock("@next/third-parties/google", () => ({ GoogleAnalytics: () => null }));
vi.mock("@vercel/analytics/react", () => ({ Analytics: () => null }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/acme/sessions",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./keys", () => ({
  isValidGaMeasurementId: () => false,
  keys: () => ({
    NEXT_PUBLIC_GA_MEASUREMENT_ID: undefined,
    NEXT_PUBLIC_POSTHOG_KEY: TOKEN,
    NEXT_PUBLIC_VERCEL_ANALYTICS_ENABLED: undefined,
  }),
}));

vi.mock("@posthog/next", async () => {
  const { createElement } = await import("react");
  const shipped = await import(
    "./node_modules/@posthog/next/dist/client/ClientPostHogProvider.js"
  );
  const { usePostHog } = await import("posthog-js/react");
  type ShippedOptions = Parameters<
    typeof shipped.ClientPostHogProvider
  >[0]["options"];

  return {
    usePostHog,
    PostHogProvider: ({
      clientOptions,
      children,
    }: {
      clientOptions?: ShippedOptions;
      children: React.ReactNode;
    }) =>
      createElement(shipped.ClientPostHogProvider, {
        apiKey: TOKEN,
        options: { ...clientOptions, ...TRANSPORT_PLUMBING },
        children,
      }),
  };
});

const capturedEvents: string[] = [];

const TRANSPORT_PLUMBING = {
  before_send: <TEvent extends { event: string } | null>(event: TEvent) => {
    if (event) {
      capturedEvents.push(event.event);
    }
    return event;
  },
  capture_pageview: false,
  persistence: "localStorage+cookie",
  request_batching: false,
  disable_compression: true,
  disable_surveys: true,
  disable_external_dependency_loading: true,
  advanced_disable_flags: true,
  advanced_disable_decide: true,
  autocapture: false,
  capture_pageleave: false,
  capture_performance: false,
} as const;

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response("{}", { status: 200 })))
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the guard against the @posthog/next that ships", () => {
  it("sweeps before the first capture the real provider tree produces", async () => {
    const now = Date.now();
    globalThis.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        distinct_id: "user-1",
        $user_state: "identified",
        $sesid: [now, SESSION_ID, now],
        [PersistedPersonInfoKey.ClientSessionProps]: {
          sessionId: SESSION_ID,
          props: { r: HEALTHY_REFERRER, u: 12_345 },
        },
      })
    );
    const { AnalyticsProvider } = await import("./provider");
    render(
      <AnalyticsProvider trackPageViews>
        <div>Application</div>
      </AnalyticsProvider>
    );

    expect(capturedEvents).toContain("$pageview");
    expect(capturedEvents).toContain(ANALYTICS_PERSISTENCE_REPAIRED_EVENT);
    expect(
      JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY) ?? "{}")[
        PersistedPersonInfoKey.ClientSessionProps
      ]
    ).toEqual({ sessionId: SESSION_ID, props: { r: HEALTHY_REFERRER } });
  });
});
