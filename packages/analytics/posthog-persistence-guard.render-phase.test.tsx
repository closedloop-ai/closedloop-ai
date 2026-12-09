import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANALYTICS_PERSISTENCE_REPAIRED_EVENT,
  PersistedPersonInfoKey,
} from "./posthog-persistence-repair";

const TOKEN = "phc_iss8660_render_phase";
const STORAGE_KEY = `ph_${TOKEN}_posthog`;
const SESSION_ID = "0198c0de-0000-7000-8000-0000000000fe";
const HEALTHY_REFERRER = "https://www.google.com/search?q=closedloop";

const BOOTSTRAPPED_FLAG = "iss-8660-render-phase-probe";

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
  const { usePostHog, useFeatureFlagResult } = await import("posthog-js/react");
  type ShippedOptions = Parameters<
    typeof shipped.ClientPostHogProvider
  >[0]["options"];

  return {
    usePostHog,
    useFeatureFlag: useFeatureFlagResult,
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
  bootstrap: { featureFlags: { [BOOTSTRAPPED_FLAG]: true } },
  capture_pageview: false,
  persistence: "localStorage+cookie",
  request_batching: false,
  disable_compression: true,
  disable_surveys: true,
  disable_external_dependency_loading: true,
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

describe("a descendant that captures during its own render", () => {
  it("finds the persistence already repaired", async () => {
    const now = Date.now();
    globalThis.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        distinct_id: "user-render-phase",
        $user_state: "identified",
        $sesid: [now, SESSION_ID, now],
        [PersistedPersonInfoKey.ClientSessionProps]: {
          sessionId: SESSION_ID,
          props: { r: HEALTHY_REFERRER, u: 12_345 },
        },
      })
    );
    const { AnalyticsProvider } = await import("./provider");
    const { useFeatureFlag } = await import("@posthog/next");
    const FlagReadingDescendant = () => {
      useFeatureFlag(BOOTSTRAPPED_FLAG);
      return <div>Application</div>;
    };

    render(
      <AnalyticsProvider bootstrapFeatureFlags>
        <FlagReadingDescendant />
      </AnalyticsProvider>
    );

    expect(capturedEvents).toContain("$feature_flag_called");
    expect(capturedEvents).toContain(ANALYTICS_PERSISTENCE_REPAIRED_EVENT);
    expect(
      JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY) ?? "{}")[
        PersistedPersonInfoKey.ClientSessionProps
      ]
    ).toEqual({ sessionId: SESSION_ID, props: { r: HEALTHY_REFERRER } });
  });
});
