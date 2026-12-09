import { render } from "@testing-library/react";
import posthog from "posthog-js-shipped";
import { afterAll, describe, expect, it, vi } from "vitest";
import { IN_PROCESS_POSTHOG_OPTIONS } from "./posthog-test-harness";
import { startWebSessionReplay } from "./session-replay";

const TOKEN = "phc_iss13487_bundled_extensions";
const REMOTE_CONFIG_PATH = `/array/${TOKEN}/config`;

const { mockPostHogProvider } = vi.hoisted(() => ({
  mockPostHogProvider: vi.fn(
    ({
      children,
    }: {
      children: React.ReactNode;
      clientOptions?: Record<string, unknown>;
    }) => children
  ),
}));

vi.mock("@next/third-parties/google", () => ({ GoogleAnalytics: () => null }));
vi.mock("@vercel/analytics/react", () => ({ Analytics: () => null }));
vi.mock("@posthog/next", () => ({
  usePostHog: () => null,
  PostHogProvider: mockPostHogProvider,
}));
vi.mock("./keys", () => ({
  isValidGaMeasurementId: () => false,
  keys: () => ({ NEXT_PUBLIC_POSTHOG_KEY: TOKEN }),
}));

vi.hoisted(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) =>
      Promise.resolve(
        Response.json(
          new URL(url).pathname === REMOTE_CONFIG_PATH
            ? { hasFeatureFlags: false, sessionRecording: { endpoint: "/s/" } }
            : { status: 1 }
        )
      )
    )
  );
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("bundled PostHog extensions", () => {
  it("start session replay and dead-click capture without adding a script", async () => {
    const { AnalyticsProvider } = await import("./provider");
    render(
      <AnalyticsProvider apiOrigin="https://api.example.test">
        <div>Application</div>
      </AnalyticsProvider>
    );
    const clientOptions =
      mockPostHogProvider.mock.calls.at(-1)?.[0]?.clientOptions;
    if (!clientOptions) {
      throw new Error("AnalyticsProvider rendered no clientOptions");
    }

    const client = posthog.init(
      TOKEN,
      {
        ...IN_PROCESS_POSTHOG_OPTIONS,
        disable_external_dependency_loading: undefined,
        advanced_disable_flags: undefined,
        ...clientOptions,
      },
      "iss13487"
    );
    if (!client) {
      throw new Error("posthog-js did not initialize");
    }
    expect(
      Reflect.get(Reflect.get(window, "__PosthogExtensions__"), "rrweb")
    ).toBeUndefined();

    startWebSessionReplay(client);

    await vi.waitUntil(() => client.sessionRecordingStarted(), {
      timeout: 1000,
    });
    expect(
      client.deadClicksAutocapture?.lazyLoadedDeadClicksAutocapture
    ).toBeDefined();
    expect(document.querySelectorAll("script")).toHaveLength(0);
  });
});
