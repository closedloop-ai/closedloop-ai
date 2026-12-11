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
  type CapturedEvent,
  captureAutocaptureClick,
  captureEvent,
  IN_PROCESS_POSTHOG_OPTIONS,
  navigateTo,
  readCurrentUrl,
  shippedPostHogVersion,
} from "./posthog-test-harness";

const MARKER = "[redacted]";
const AUTHORIZE_PATH = "/settings/integrations/desktop/authorize";
const ORDINARY_PATH = "/acme/sessions";

const ENCODED_STATE_SECRET = "encoded-csrf-9f3c";
const PLAIN_STATE_SECRET = "plain-csrf-7a2b";
const PERSISTED_SECRET = "persisted-csrf-1d4e";
const PERSISTED_AUTHORIZE_URL = `https://app.example.com${AUTHORIZE_PATH}?state=${PERSISTED_SECRET}&platform=darwin`;
const REDACTED_AUTHORIZE_URL = `https://app.example.com${AUTHORIZE_PATH}?state=${MARKER}&platform=darwin`;
const PERSISTED_REFERRER_SECRET = "persisted-referrer-csrf-6b8f";
const PERSISTED_REFERRER_URL = `https://app.example.com${AUTHORIZE_PATH}?state=${PERSISTED_REFERRER_SECRET}&platform=darwin`;
const FLAGS_DEBOUNCE_MS = 5;

const { providerConfig, mockPostHogProvider, harness } = vi.hoisted(() => ({
  harness: {
    client: null as unknown,
    container: null as HTMLElement | null,
  },
  providerConfig: {
    NEXT_PUBLIC_GA_MEASUREMENT_ID: undefined as string | undefined,
    NEXT_PUBLIC_POSTHOG_KEY: "phc_test" as string | undefined,
    NEXT_PUBLIC_VERCEL_ANALYTICS_ENABLED: undefined as string | undefined,
  },
  mockPostHogProvider: vi.fn(
    (_props: {
      children: React.ReactNode;
      clientOptions?: Record<string, unknown>;
    }): React.ReactNode => null
  ),
}));

vi.mock("@next/third-parties/google", () => ({ GoogleAnalytics: () => null }));
vi.mock("@vercel/analytics/react", () => ({ Analytics: () => null }));
vi.mock("@posthog/next", () => ({
  usePostHog: () => harness.client,
  PostHogProvider: mockPostHogProvider,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./keys", () => ({
  isValidGaMeasurementId: () => false,
  keys: () => providerConfig,
}));

let instanceCounter = 0;

const capturedFromMount: CapturedEvent[] = [];

beforeAll(async () => {
  await import("./provider");
});

beforeEach(() => {
  harness.client = null;
  harness.container = null;
  capturedFromMount.length = 0;
  vi.clearAllMocks();
  window.localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response("{}", { status: 200 })))
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState({}, "", "/");
});

describe("percent-encoded query keys on a non-pageview payload", () => {
  it("masks an encoded key spelling posthog-js compares raw and misses", async () => {
    navigateTo(
      `${AUTHORIZE_PATH}?%73tate=${ENCODED_STATE_SECRET}&state=${PLAIN_STATE_SECRET}&platform=darwin`
    );
    const client = await mountAnalytics();

    const payload = captureAutocaptureClick(client);

    const currentUrl = readCurrentUrl(payload);
    const leaksEncoded = currentUrl.includes(ENCODED_STATE_SECRET);
    const leaksPlain = currentUrl.includes(PLAIN_STATE_SECRET);
    expect(leaksEncoded).toBe(false);
    expect(leaksPlain).toBe(false);
    expect(payload.event).toBe("$autocapture");
    const parsed = new URL(currentUrl);
    expect(parsed.pathname).toBe(AUTHORIZE_PATH);
    expect(parsed.searchParams.get("platform")).toBe("darwin");
    expect(parsed.searchParams.get("state")).toBe(MARKER);
  });

  it("leaks no encoded secret anywhere else in the event either", async () => {
    navigateTo(`${AUTHORIZE_PATH}?%73tate=${ENCODED_STATE_SECRET}`);
    const client = await mountAnalytics();

    const payload = captureAutocaptureClick(client);

    const leaks = JSON.stringify(payload).includes(ENCODED_STATE_SECRET);
    expect(leaks).toBe(false);
    expect(payload.properties.$lib_version).toBe(shippedPostHogVersion());
  });

  it("leaves an ordinary route's url untouched", async () => {
    const href = `${ORDINARY_PATH}?status=active&page=2`;
    navigateTo(href);
    const client = await mountAnalytics();

    const payload = captureAutocaptureClick(client);

    expect(readCurrentUrl(payload)).toBe(`${window.location.origin}${href}`);
  });
});

describe("url values posthog-js restored from persistence", () => {
  it("stops emitting an authorize url persisted before the mask shipped", async () => {
    navigateTo(ORDINARY_PATH);
    seedPreMaskPersistence();
    const client = await mountAnalytics(persistedStoreOptions());

    const payload = captureAutocaptureClick(client);

    const leaks = JSON.stringify([...capturedFromMount, payload]).includes(
      PERSISTED_SECRET
    );
    expect(leaks).toBe(false);
    const initialProps = firstCaptureOfLoad(payload).setOnce ?? {};
    expect(initialProps.$initial_current_url).toBe(
      `https://app.example.com${AUTHORIZE_PATH}?state=${MARKER}&platform=darwin`
    );
    expect(initialProps.$initial_pathname).toBe(AUTHORIZE_PATH);
    expect(payload.properties.$session_entry_url).toBe(
      `https://app.example.com${AUTHORIZE_PATH}?state=${MARKER}&platform=darwin`
    );
    expect(payload.properties.$session_entry_host).toBe("app.example.com");
  });

  it("rewrites the stale record in the browser's own store", async () => {
    navigateTo(ORDINARY_PATH);
    seedPreMaskPersistence();
    const client = await mountAnalytics(persistedStoreOptions());

    expect(client.persistence?.props.$initial_person_info).toEqual({
      r: "$direct",
      u: `https://app.example.com${AUTHORIZE_PATH}?state=${MARKER}&platform=darwin`,
    });
    expect(client.persistence?.props.$client_session_props).toEqual({
      sessionId: "seeded-session",
      props: {
        r: "$direct",
        u: `https://app.example.com${AUTHORIZE_PATH}?state=${MARKER}&platform=darwin`,
      },
    });
  });

  it("rewrites the stored initial REFERRER, not only the stored url", async () => {
    navigateTo(ORDINARY_PATH);
    seedPersistence(PERSISTED_AUTHORIZE_URL, PERSISTED_REFERRER_URL);
    const client = await mountAnalytics(persistedStoreOptions());

    const stored = JSON.stringify(client.persistence?.props ?? {});
    const leaks = stored.includes(PERSISTED_REFERRER_SECRET);
    expect(leaks).toBe(false);
    expect(client.persistence?.props.$initial_person_info).toEqual({
      r: REDACTED_AUTHORIZE_URL,
      u: REDACTED_AUTHORIZE_URL,
    });
    expect(client.persistence?.props.$client_session_props).toEqual({
      sessionId: "seeded-session",
      props: { r: REDACTED_AUTHORIZE_URL, u: REDACTED_AUTHORIZE_URL },
    });
    expect(client.persistence?.get_initial_props().$initial_referrer).toBe(
      REDACTED_AUTHORIZE_URL
    );
  });

  it("leaves a referrer that carries no secret exactly as stored", async () => {
    navigateTo(ORDINARY_PATH);
    const innocuousUrl = `https://app.example.com${ORDINARY_PATH}`;
    const innocuousReferrer = `https://app.example.com${ORDINARY_PATH}?page=2`;
    seedPersistence(innocuousUrl, innocuousReferrer);
    const client = await mountAnalytics(persistedStoreOptions());

    expect(client.persistence?.props.$initial_person_info).toEqual({
      r: innocuousReferrer,
      u: innocuousUrl,
    });
  });

  it("sweeps the store before the flags endpoint can build its payload", async () => {
    navigateTo(ORDINARY_PATH);
    seedPreMaskPersistence();
    const client = await mountAnalytics({
      ...persistedStoreOptions(),
      advanced_disable_flags: false,
      advanced_disable_decide: false,
      api_host: "http://localhost:1",
    });

    const sent: Parameters<PostHog["_send_request"]>[0][] = [];
    vi.spyOn(client, "_send_request").mockImplementation((options) => {
      sent.push(options);
    });
    vi.useFakeTimers();
    try {
      client.reloadFeatureFlags();
      vi.advanceTimersByTime(FLAGS_DEBOUNCE_MS);
    } finally {
      vi.useRealTimers();
    }

    const flags = sent.find((request) => request.url.includes("/flags/"));
    const personProperties = readPersonProperties(flags);
    const leaks = JSON.stringify(personProperties).includes(PERSISTED_SECRET);
    expect(leaks).toBe(false);
    expect(flags?.method).toBe("POST");
    expect(personProperties.$initial_current_url).toBe(REDACTED_AUTHORIZE_URL);
  });

  it("leaves a persisted record that carries no secret exactly as stored", async () => {
    navigateTo(ORDINARY_PATH);
    const innocuous = `https://app.example.com${ORDINARY_PATH}?page=2`;
    seedPersistence(innocuous);
    const client = await mountAnalytics(persistedStoreOptions());

    expect(client.persistence?.props.$initial_person_info).toEqual({
      r: "$direct",
      u: innocuous,
    });
  });

  it("tolerates a persisted record whose shape it does not recognize", async () => {
    navigateTo(ORDINARY_PATH);
    window.localStorage.setItem(
      "ph_phc_test_posthog",
      JSON.stringify({
        $initial_person_info: "not-an-object",
        $client_session_props: { sessionId: "seeded-session" },
        distinct_id: "seeded-distinct-id",
      })
    );
    const client = await mountAnalytics(persistedStoreOptions());

    const payload = captureAutocaptureClick(client);

    expect(payload.event).toBe("$autocapture");
    expect(client.persistence?.props.$initial_person_info).toBe(
      "not-an-object"
    );
  });

  it("skips a persisted record that carries no url field", async () => {
    navigateTo(ORDINARY_PATH);
    window.localStorage.setItem(
      "ph_phc_test_posthog",
      JSON.stringify({
        $initial_person_info: { r: "$direct" },
        $client_session_props: {
          sessionId: "seeded-session",
          props: { r: "$direct" },
        },
        distinct_id: "seeded-distinct-id",
        $sesid: [Date.now(), "seeded-session", Date.now()],
      })
    );
    const client = await mountAnalytics(persistedStoreOptions());

    const payload = captureAutocaptureClick(client);

    expect(payload.event).toBe("$autocapture");
    expect(client.persistence?.props.$initial_person_info).toEqual({
      r: "$direct",
    });
    expect(client.persistence?.props.$client_session_props).toEqual({
      sessionId: "seeded-session",
      props: { r: "$direct" },
    });
  });

  it("re-sweeps the store when the session id rolls after a reset", async () => {
    navigateTo(`${AUTHORIZE_PATH}?%73tate=${ENCODED_STATE_SECRET}`);
    const client = await mountAnalytics(persistedStoreOptions());
    client.reset();

    captureAutocaptureClick(client);

    const stored = JSON.stringify(client.persistence?.props ?? {});
    const leaks = stored.includes(ENCODED_STATE_SECRET);
    expect(leaks).toBe(false);
    expect(stored).toContain("$client_session_props");
  });

  it("still records a fresh session's own entry url", async () => {
    navigateTo(`${ORDINARY_PATH}?page=2`);
    const client = await mountAnalytics(persistedStoreOptions());

    const payload = captureAutocaptureClick(client);

    expect(payload.properties.$session_entry_url).toBe(
      `${window.location.origin}${ORDINARY_PATH}?page=2`
    );
  });
});

describe("the session replay url masker", () => {
  it("installs the masker replay actually consults", async () => {
    navigateTo(ORDINARY_PATH);
    const client = await mountAnalytics();

    const masker = client.config.session_recording.maskCapturedNetworkRequestFn;
    if (!masker) {
      throw new Error("no replay url masker installed");
    }
    const href = `https://app.example.com${AUTHORIZE_PATH}?%73tate=${ENCODED_STATE_SECRET}&state=${PLAIN_STATE_SECRET}&platform=darwin`;

    const masked = masker({ name: href } as never);

    const maskedName = masked?.name ?? "";
    const leaksEncoded = maskedName.includes(ENCODED_STATE_SECRET);
    const leaksPlain = maskedName.includes(PLAIN_STATE_SECRET);
    expect(leaksEncoded).toBe(false);
    expect(leaksPlain).toBe(false);
    expect(new URL(maskedName).searchParams.get("platform")).toBe("darwin");
  });

  it("drops request and response bodies the SDK no longer scrubs", async () => {
    navigateTo(ORDINARY_PATH);
    const client = await mountAnalytics();
    const masker = client.config.session_recording.maskCapturedNetworkRequestFn;
    if (!masker) {
      throw new Error("no replay url masker installed");
    }

    const masked = masker({
      name: "https://app.example.com/api/session",
      requestBody: '{"password":"hunter2"}',
      responseBody: '{"token":"sk_live_abc"}',
    } as never);

    expect(masked?.requestBody).toBeNull();
    expect(masked?.responseBody).toBeNull();
  });

  it("keeps the input masking the provider set alongside it", async () => {
    navigateTo(ORDINARY_PATH);
    const client = await mountAnalytics();

    expect(client.config.session_recording.maskAllInputs).toBe(true);
  });
});

describe("urls that arrive as an object KEY", () => {
  it("redacts the url a heatmap buckets its clicks under", async () => {
    navigateTo(ORDINARY_PATH);
    const client = await mountAnalytics();
    const bucket = `https://app.example.com${AUTHORIZE_PATH}?%73tate=${ENCODED_STATE_SECRET}`;

    const payload = captureEvent(client, "$$heatmap", {
      $heatmap_data: { [bucket]: [{ x: 1, y: 2 }] },
    });

    const heatmap = payload.properties.$heatmap_data as Record<string, unknown>;
    const keys = Object.keys(heatmap);
    const leaks = keys.some((key) => key.includes(ENCODED_STATE_SECRET));
    expect(leaks).toBe(false);
    expect(keys).toEqual([
      `https://app.example.com${AUTHORIZE_PATH}?%73tate=${MARKER}`,
    ]);
    expect(heatmap[keys[0] as string]).toEqual([{ x: 1, y: 2 }]);
  });

  it("concatenates the buckets of two urls that redact to the same key", async () => {
    navigateTo(ORDINARY_PATH);
    const client = await mountAnalytics();
    const base = `https://app.example.com${AUTHORIZE_PATH}?state=`;

    const payload = captureEvent(client, "$$heatmap", {
      $heatmap_data: {
        [`${base}${ENCODED_STATE_SECRET}`]: [{ x: 1 }],
        [`${base}${PLAIN_STATE_SECRET}`]: [{ x: 2 }],
      },
    });

    const heatmap = payload.properties.$heatmap_data as Record<string, unknown>;
    expect(heatmap[`${base}${MARKER}`]).toEqual([{ x: 1 }, { x: 2 }]);
  });
});

describe("payload shapes the walk has to bound", () => {
  it("still sweeps the envelope posthog-js wraps a snapshot in", async () => {
    navigateTo(ORDINARY_PATH);
    seedLegacyReferrerPersistence();
    const client = await mountAnalytics(persistedStoreOptions());
    const snapshotData = [
      { href: `${AUTHORIZE_PATH}?state=${PLAIN_STATE_SECRET}` },
    ];

    const snapshot = captureEvent(client, "$snapshot", {
      $snapshot_data: snapshotData,
      $session_id: "seeded-session",
    });

    const leaks = JSON.stringify(snapshot.setOnce ?? {}).includes(
      PERSISTED_REFERRER_SECRET
    );
    expect(leaks).toBe(false);
    expect(snapshot.setOnce?.$initial_referrer).toBe(REDACTED_AUTHORIZE_URL);
    expect(snapshot.properties.$snapshot_data).toEqual(snapshotData);
  });

  it("hands a replay snapshot's rrweb payload through untouched", async () => {
    navigateTo(ORDINARY_PATH);
    const client = await mountAnalytics();
    const snapshotData = [
      { href: `${AUTHORIZE_PATH}?state=${PLAIN_STATE_SECRET}` },
    ];

    const snapshot = captureEvent(client, "$snapshot", {
      $snapshot_data: snapshotData,
    });
    const ordinary = captureEvent(client, "custom_event", {
      href: `${AUTHORIZE_PATH}?state=${PLAIN_STATE_SECRET}`,
    });

    expect(snapshot.properties.$snapshot_data).toEqual(snapshotData);
    expect(ordinary.properties.href).toBe(`${AUTHORIZE_PATH}?state=${MARKER}`);
  });

  it("redacts a url however deeply it is nested", async () => {
    navigateTo(ORDINARY_PATH);
    const client = await mountAnalytics();
    const deep = {
      a: {
        b: {
          c: {
            d: {
              e: {
                f: {
                  g: {
                    h: {
                      i: {
                        j: {
                          k: {
                            l: {
                              m: {
                                n: `${AUTHORIZE_PATH}?state=${PLAIN_STATE_SECRET}`,
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };

    const payload = captureEvent(client, "custom_event", { deep });

    const leaks = JSON.stringify(payload).includes(PLAIN_STATE_SECRET);
    expect(leaks).toBe(false);
    expect(payload.event).toBe("custom_event");
  });
});

describe("the redaction guard itself", () => {
  it("renders nothing of its own", async () => {
    navigateTo(ORDINARY_PATH);
    await mountAnalytics();

    expect(harness.container?.innerHTML).toBe("<div>Application</div>");
  });

  it("installs one redaction pass across a re-mount", async () => {
    navigateTo(`${AUTHORIZE_PATH}?state=${PLAIN_STATE_SECRET}`);
    const client = await mountAnalytics();

    await mountAnalytics();

    const beforeSend = client.config.before_send;
    expect(Array.isArray(beforeSend)).toBe(true);
    expect(Array.isArray(beforeSend) && beforeSend.length).toBe(1);
    const payload = captureAutocaptureClick(client);
    expect(new URL(readCurrentUrl(payload)).searchParams.get("state")).toBe(
      MARKER
    );
  });
});

function readPersonProperties(
  request: Parameters<PostHog["_send_request"]>[0] | undefined
): Record<string, unknown> {
  const data = request?.data;
  if (!data || Array.isArray(data)) {
    return {};
  }
  return (data.person_properties ?? {}) as Record<string, unknown>;
}

function persistedStoreOptions(): Record<string, unknown> {
  return { persistence: "localStorage", person_profiles: "always" };
}

function seedPreMaskPersistence(): void {
  seedPersistence(PERSISTED_AUTHORIZE_URL);
}

function seedLegacyReferrerPersistence(): void {
  window.localStorage.setItem(
    "ph_phc_test_posthog",
    JSON.stringify({
      $initial_referrer_info: { $referrer: PERSISTED_REFERRER_URL },
      distinct_id: "seeded-distinct-id",
      $sesid: [Date.now(), "seeded-session", Date.now()],
    })
  );
}

function seedPersistence(url: string, referrer = "$direct"): void {
  window.localStorage.setItem(
    "ph_phc_test_posthog",
    JSON.stringify({
      $initial_person_info: { r: referrer, u: url },
      $client_session_props: {
        sessionId: "seeded-session",
        props: { r: referrer, u: url },
      },
      distinct_id: "seeded-distinct-id",
      $sesid: [Date.now(), "seeded-session", Date.now()],
    })
  );
}

async function mountAnalytics(
  extra: Record<string, unknown> = {}
): Promise<PostHog> {
  const { AnalyticsProvider } = await import("./provider");
  mockPostHogProvider.mockImplementation(({ children, clientOptions }) => {
    if (!(harness.client || clientOptions)) {
      throw new Error("AnalyticsProvider rendered no clientOptions");
    }
    if (!harness.client) {
      instanceCounter += 1;
      harness.client = posthog.init(
        "phc_test",
        {
          ...clientOptions,
          ...IN_PROCESS_POSTHOG_OPTIONS,
          ...extra,
        },
        `iss8305-${instanceCounter}`
      );
      (harness.client as PostHog)._addCaptureHook((event, payload) => {
        if (payload) {
          capturedFromMount.push({
            event,
            properties: payload.properties,
            set: payload.$set,
            setOnce: payload.$set_once,
          });
        }
      });
    }
    return children;
  });

  const { container } = render(
    <AnalyticsProvider>
      <div>Application</div>
    </AnalyticsProvider>
  );
  harness.container = container;

  if (!harness.client) {
    throw new Error("posthog-js did not initialize");
  }
  return harness.client as PostHog;
}

function firstCaptureOfLoad(fallback: CapturedEvent): CapturedEvent {
  return capturedFromMount[0] ?? fallback;
}
