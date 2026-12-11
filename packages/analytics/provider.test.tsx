import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POSTHOG_INGEST_PATH } from "./posthog-ingest-proxy";

const {
  providerConfig,
  mockBundledExtensions,
  mockGoogleAnalytics,
  mockIsValidGaMeasurementId,
  mockPostHogPageView,
  mockPostHogPersistenceGuard,
  mockPostHogProvider,
  mockSharedSessionGuard,
  mockUrlRedactionGuard,
  mockVercelAnalytics,
} = vi.hoisted(() => ({
  providerConfig: {
    NEXT_PUBLIC_GA_MEASUREMENT_ID: undefined as string | undefined,
    NEXT_PUBLIC_POSTHOG_KEY: undefined as string | undefined,
    NEXT_PUBLIC_VERCEL_ANALYTICS_ENABLED: undefined as string | undefined,
  },
  mockBundledExtensions: vi.fn(() => null),
  mockGoogleAnalytics: vi.fn(
    (_props: { gaId: string; nonce?: string }) => null
  ),
  mockIsValidGaMeasurementId: vi.fn(
    (value: string | undefined) => value === "G-ABC123"
  ),
  mockPostHogPageView: vi.fn(() => null),
  mockPostHogPersistenceGuard: vi.fn(() => null),
  mockPostHogProvider: vi.fn(
    ({ children }: { children: React.ReactNode }) => children
  ),
  mockSharedSessionGuard: vi.fn((_props: { token: string }) => null),
  mockUrlRedactionGuard: vi.fn(() => null),
  mockVercelAnalytics: vi.fn(() => null),
}));

vi.mock("@next/third-parties/google", () => ({
  GoogleAnalytics: mockGoogleAnalytics,
}));

vi.mock("@posthog/next", () => ({
  PostHogProvider: mockPostHogProvider,
  usePostHog: () => null,
}));

vi.mock("./posthog-url-redaction-guard", () => ({
  PostHogUrlRedactionGuard: mockUrlRedactionGuard,
}));

vi.mock("./page-view", () => ({
  PostHogPageView: mockPostHogPageView,
}));

vi.mock("./posthog-persistence-guard", () => ({
  PostHogPersistenceGuard: mockPostHogPersistenceGuard,
}));

vi.mock("./posthog-shared-session-guard", () => ({
  PostHogSharedSessionGuard: mockSharedSessionGuard,
}));

vi.mock("./posthog-bundled-extensions", () => ({
  PostHogBundledExtensions: mockBundledExtensions,
}));

vi.mock("@vercel/analytics/react", () => ({
  Analytics: mockVercelAnalytics,
}));

vi.mock("./keys", () => ({
  isValidGaMeasurementId: mockIsValidGaMeasurementId,
  keys: () => providerConfig,
}));

beforeEach(() => {
  vi.clearAllMocks();
  providerConfig.NEXT_PUBLIC_GA_MEASUREMENT_ID = undefined;
  providerConfig.NEXT_PUBLIC_POSTHOG_KEY = undefined;
  providerConfig.NEXT_PUBLIC_VERCEL_ANALYTICS_ENABLED = undefined;
});

afterEach(() => {
  cleanup();
});

describe("AnalyticsProvider", () => {
  it("renders children directly when every analytics integration is disabled", async () => {
    providerConfig.NEXT_PUBLIC_GA_MEASUREMENT_ID = "G-placeholder-GAID";
    const { AnalyticsProvider } = await importProvider();

    render(
      <AnalyticsProvider trackPageViews>
        <div>Application</div>
      </AnalyticsProvider>
    );

    expect(screen.getByText("Application")).toBeTruthy();
    expect(mockPostHogProvider).not.toHaveBeenCalled();
    expect(mockUrlRedactionGuard).not.toHaveBeenCalled();
    expect(mockPostHogPageView).not.toHaveBeenCalled();
    expect(mockPostHogPersistenceGuard).not.toHaveBeenCalled();
    expect(mockSharedSessionGuard).not.toHaveBeenCalled();
    expect(mockVercelAnalytics).not.toHaveBeenCalled();
    expect(mockGoogleAnalytics).not.toHaveBeenCalled();
  });

  it("configures PostHog defaults, page views, Vercel, and Google Analytics", async () => {
    providerConfig.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
    providerConfig.NEXT_PUBLIC_VERCEL_ANALYTICS_ENABLED = "true";
    providerConfig.NEXT_PUBLIC_GA_MEASUREMENT_ID = "G-ABC123";
    const { AnalyticsProvider } = await importProvider();

    render(
      <AnalyticsProvider
        bootstrapFeatureFlags
        nonce="test-nonce"
        trackPageViews
      >
        <div>Application</div>
      </AnalyticsProvider>
    );

    expect(screen.getByText("Application")).toBeTruthy();
    expect(mockPostHogProvider.mock.calls[0]?.[0]).toMatchObject({
      bootstrapFlags: true,
      clientOptions: {
        disable_session_recording: true,
        enable_recording_console_log: true,
        session_recording: {
          maskAllInputs: true,
          blockSelector: "[data-replay-block]",
        },
      },
    });
    expect(mockUrlRedactionGuard).toHaveBeenCalledOnce();
    expect(mockPostHogPageView).toHaveBeenCalledOnce();
    expect(mockVercelAnalytics).toHaveBeenCalledOnce();
    expect(mockGoogleAnalytics.mock.calls[0]?.[0]).toMatchObject({
      gaId: "G-ABC123",
      nonce: "test-nonce",
    });
  });

  it("forwards a suppressed bootstrap, so the server pre-resolves nothing", async () => {
    providerConfig.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
    const { AnalyticsProvider } = await importProvider();

    render(
      <AnalyticsProvider bootstrapFeatureFlags={false}>
        <div>Application</div>
      </AnalyticsProvider>
    );

    expect(mockPostHogProvider.mock.calls[0]?.[0]).toMatchObject({
      bootstrapFlags: false,
    });
  });

  it("ignores a bootstrap request with no PostHog key, keeping the containerized lane on the fixture alone", async () => {
    const { AnalyticsProvider } = await importProvider();

    render(
      <AnalyticsProvider bootstrapFeatureFlags trackPageViews>
        <div>Application</div>
      </AnalyticsProvider>
    );

    expect(screen.getByText("Application")).toBeTruthy();
    expect(mockPostHogProvider).not.toHaveBeenCalled();
  });

  it("keeps PostHog mounted without rendering page-view tracking when disabled by props", async () => {
    providerConfig.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
    const { AnalyticsProvider } = await importProvider();

    render(
      <AnalyticsProvider trackPageViews={false}>
        <div>Application</div>
      </AnalyticsProvider>
    );

    expect(mockPostHogProvider).toHaveBeenCalledOnce();
    expect(mockUrlRedactionGuard).toHaveBeenCalledOnce();
    expect(mockPostHogPageView).not.toHaveBeenCalled();
    expect(mockPostHogPersistenceGuard).toHaveBeenCalledOnce();
  });
});

describe("AnalyticsProvider shared-session wiring (ISS-12559)", () => {
  it("renders the session guard with the project token before the PostHog provider", async () => {
    providerConfig.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
    const { AnalyticsProvider } = await importProvider();

    render(
      <AnalyticsProvider>
        <div>Application</div>
      </AnalyticsProvider>
    );

    expect(mockSharedSessionGuard).toHaveBeenCalledOnce();
    expect(mockSharedSessionGuard.mock.calls[0]?.[0]).toEqual({
      token: "phc_test",
    });
    expect(mockSharedSessionGuard.mock.invocationCallOrder[0]).toBeLessThan(
      mockPostHogProvider.mock.invocationCallOrder[0] ?? 0
    );
  });
});

describe("AnalyticsProvider runtime script loading (ISS-13487)", () => {
  it("turns posthog-js runtime script loading off, with or without an API origin", async () => {
    providerConfig.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
    const { AnalyticsProvider } = await importProvider();

    render(
      <>
        <AnalyticsProvider>
          <div>Application</div>
        </AnalyticsProvider>
        <AnalyticsProvider apiOrigin="https://api.example.test">
          <div>Application</div>
        </AnalyticsProvider>
      </>
    );

    expect(mockPostHogProvider.mock.calls.map(([props]) => props)).toEqual([
      expect.objectContaining({
        clientOptions: expect.objectContaining({
          disable_external_dependency_loading: true,
        }),
      }),
      expect.objectContaining({
        clientOptions: expect.objectContaining({
          disable_external_dependency_loading: true,
          __add_tracing_headers: ["api.example.test"],
        }),
      }),
    ]);
  });

  it("sends to the supplied apiHost, and to PostHog's default when none is supplied", async () => {
    providerConfig.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
    const { AnalyticsProvider } = await importProvider();

    render(
      <>
        <AnalyticsProvider apiHost={POSTHOG_INGEST_PATH}>
          <div>Application</div>
        </AnalyticsProvider>
        <AnalyticsProvider>
          <div>Application</div>
        </AnalyticsProvider>
      </>
    );

    expect(mockPostHogProvider.mock.calls.map(([props]) => props)).toEqual([
      expect.objectContaining({
        clientOptions: expect.objectContaining({
          api_host: POSTHOG_INGEST_PATH,
        }),
      }),
      expect.objectContaining({
        clientOptions: expect.not.objectContaining({
          api_host: expect.anything(),
        }),
      }),
    ]);
  });

  it("mounts the bundled extensions before the PostHog provider", async () => {
    providerConfig.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
    const { AnalyticsProvider } = await importProvider();

    render(
      <AnalyticsProvider>
        <div>Application</div>
      </AnalyticsProvider>
    );

    expect(mockBundledExtensions).toHaveBeenCalledOnce();
    expect(mockBundledExtensions.mock.invocationCallOrder[0]).toBeLessThan(
      mockPostHogProvider.mock.invocationCallOrder[0] ?? 0
    );
  });
});

function importProvider() {
  vi.resetModules();
  return import("./provider");
}
