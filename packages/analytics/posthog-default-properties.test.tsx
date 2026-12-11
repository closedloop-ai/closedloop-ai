import { render } from "@testing-library/react";
import posthog, { type PostHog } from "posthog-js";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  captureAutocaptureClick,
  IN_PROCESS_POSTHOG_OPTIONS,
  navigateTo,
  readCurrentUrl,
  shippedPostHogVersion,
} from "./posthog-test-harness";

const AUTHORIZE_PATH = "/connect/github";
const ORDINARY_PATH = "/acme/sessions";

const SECRETS = {
  state: "9f3c-csrf-token",
  codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  redirectUri: "http://127.0.0.1:51234/callback",
  gatewayId: "gw_01JQ8Z2K",
  gatewayPublicKey: "TUlJQklqQU5CZ2txaGtpRzl3MEJBUUVGQUFP",
  deviceName: "Marisol's MacBook Pro",
  emailHint: "bWlrZUBleGFtcGxlLmNvbQ",
  code: "pair_ABCD-1234",
} as const;

const { providerConfig, mockPostHogProvider, pageViewRoute } = vi.hoisted(
  () => ({
    pageViewRoute: {
      pathname: "/",
      searchParams: new URLSearchParams(),
    },
    providerConfig: {
      NEXT_PUBLIC_GA_MEASUREMENT_ID: undefined as string | undefined,
      NEXT_PUBLIC_POSTHOG_KEY: "phc_test" as string | undefined,
      NEXT_PUBLIC_VERCEL_ANALYTICS_ENABLED: undefined as string | undefined,
    },
    mockPostHogProvider: vi.fn(
      ({
        children,
      }: {
        children: React.ReactNode;
        clientOptions?: Record<string, unknown>;
      }) => children
    ),
  })
);

vi.mock("@next/third-parties/google", () => ({ GoogleAnalytics: () => null }));
vi.mock("@vercel/analytics/react", () => ({ Analytics: () => null }));
vi.mock("@posthog/next", () => ({
  usePostHog: () => null,
  PostHogProvider: mockPostHogProvider,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => pageViewRoute.pathname,
  useSearchParams: () => pageViewRoute.searchParams,
}));
vi.mock("./keys", () => ({
  isValidGaMeasurementId: () => false,
  keys: () => providerConfig,
}));

let instanceCounter = 0;

beforeAll(async () => {
  await import("./provider");
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    "fetch",
    vi.fn(
      () =>
        Promise.resolve(
          new Response("{}", { status: 200 })
        ) as Promise<Response>
    )
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

describe("posthog-js default properties on a non-$pageview event", () => {
  it("masks every sensitive value out of $current_url on an autocapture event", async () => {
    navigateTo(`${AUTHORIZE_PATH}?${authorizeQueryString()}`);
    const client = await initPostHogAsTheProviderConfiguresIt();

    const payload = captureAutocaptureClick(client);

    const currentUrl = readCurrentUrl(payload);
    for (const secret of Object.values(SECRETS)) {
      expect(currentUrl).not.toContain(secret);
    }
  });

  it("leaks no sensitive value anywhere in the event posthog-js sends", async () => {
    navigateTo(`${AUTHORIZE_PATH}?${authorizeQueryString()}`);
    const client = await initPostHogAsTheProviderConfiguresIt();

    const payload = captureAutocaptureClick(client);

    const serialized = JSON.stringify(payload);
    for (const secret of Object.values(SECRETS)) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("keeps the path and the non-identifying params so path analytics still works", async () => {
    navigateTo(`${AUTHORIZE_PATH}?${authorizeQueryString()}`);
    const client = await initPostHogAsTheProviderConfiguresIt();

    const payload = captureAutocaptureClick(client);

    const parsed = new URL(readCurrentUrl(payload));
    expect(parsed.pathname).toBe(AUTHORIZE_PATH);
    expect(parsed.searchParams.get("platform")).toBe("darwin");
    expect(parsed.searchParams.get("provider")).toBe("github");
    expect(parsed.searchParams.get("code_challenge_method")).toBe("S256");
    expect(parsed.searchParams.has("state")).toBe(true);
    expect(parsed.searchParams.get("state")).not.toBe(SECRETS.state);
  });

  it("leaves an ordinary route's url untouched when there is nothing to mask", async () => {
    const href = `${ORDINARY_PATH}?status=active&page=2`;
    navigateTo(href);
    const client = await initPostHogAsTheProviderConfiguresIt();

    const payload = captureAutocaptureClick(client);

    expect(readCurrentUrl(payload)).toBe(`${window.location.origin}${href}`);
    expect(readCurrentUrl(payload)).not.toContain("masked");
  });

  it("masks the desktop pairing authorization code", async () => {
    navigateTo(
      `/acme/settings/integrations/desktop/connect?code=${SECRETS.code}`
    );
    const client = await initPostHogAsTheProviderConfiguresIt();

    const payload = captureAutocaptureClick(client);

    expect(readCurrentUrl(payload)).not.toContain(SECRETS.code);
  });

  it("masks the signed-out detour's nested authorize URL", async () => {
    navigateTo(
      `${AUTHORIZE_PATH}?${new URLSearchParams({
        redirect_url: `/settings/integrations/desktop/authorize?${authorizeQueryString()}`,
      }).toString()}`
    );
    const client = await initPostHogAsTheProviderConfiguresIt();

    const payload = captureAutocaptureClick(client);

    const serialized = JSON.stringify(payload);
    for (const secret of Object.values(SECRETS)) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("captures a non-$pageview event, so the guard above cannot be a $pageview result", async () => {
    navigateTo(ORDINARY_PATH);
    const client = await initPostHogAsTheProviderConfiguresIt();

    const payload = captureAutocaptureClick(client);

    expect(payload.event).toBe("$autocapture");
  });

  it("runs against the posthog-js version @posthog/next initializes in production", async () => {
    navigateTo(ORDINARY_PATH);
    const client = await initPostHogAsTheProviderConfiguresIt();

    const payload = captureAutocaptureClick(client);

    expect(payload.properties.$lib_version).toBe(shippedPostHogVersion());
  });
});

function authorizeQueryString(): string {
  return new URLSearchParams({
    state: SECRETS.state,
    code_challenge: SECRETS.codeChallenge,
    code_challenge_method: "S256",
    redirect_uri: SECRETS.redirectUri,
    gateway_id: SECRETS.gatewayId,
    gateway_public_key: SECRETS.gatewayPublicKey,
    device_name: SECRETS.deviceName,
    email_hint: SECRETS.emailHint,
    platform: "darwin",
    provider: "github",
  }).toString();
}

async function initPostHogAsTheProviderConfiguresIt(): Promise<PostHog> {
  const { AnalyticsProvider } = await import("./provider");
  render(
    <AnalyticsProvider trackPageViews>
      <div>Application</div>
    </AnalyticsProvider>
  );

  const clientOptions =
    mockPostHogProvider.mock.calls.at(-1)?.[0]?.clientOptions;
  if (!clientOptions) {
    throw new Error("AnalyticsProvider rendered no clientOptions");
  }

  instanceCounter += 1;
  const client = posthog.init(
    "phc_test",
    {
      ...clientOptions,
      ...IN_PROCESS_POSTHOG_OPTIONS,
    },
    `iss8295-${instanceCounter}`
  );
  if (!client) {
    throw new Error("posthog-js did not initialize");
  }
  return client;
}
