import { render } from "@testing-library/react";
import posthog, { type PostHog } from "posthog-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IN_PROCESS_POSTHOG_OPTIONS } from "./posthog-test-harness";
import { POSTHOG_TRACING_HEADERS } from "./posthog-tracing-headers";

const API_ORIGIN = "https://api.example.test";
const OTHER_ORIGIN = "https://uploads.example.test";
const POSTHOG_HEADER_PREFIX = "x-posthog-";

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
  keys: () => ({ NEXT_PUBLIC_POSTHOG_KEY: "phc_test" }),
}));

let instanceCounter = 0;
let sent: Request[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(new Request(input, init));
      return Promise.resolve(new Response("{}", { status: 200 }));
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PostHog session headers on browser requests", () => {
  it("sends the browser's session id to the cl-api host", async () => {
    const client = await initPostHogAsTheProviderConfiguresIt(API_ORIGIN);

    const request = await sendFrom(`${API_ORIGIN}/me`);

    expect(request.headers.get(POSTHOG_TRACING_HEADERS.SessionId)).toBe(
      client.get_session_id()
    );
    expect(postHogHeaderNames(request)).toEqual(
      Object.values(POSTHOG_TRACING_HEADERS)
        .map((name) => name.toLowerCase())
        .sort()
    );
  });

  it("sends no PostHog header to any other host", async () => {
    await initPostHogAsTheProviderConfiguresIt(API_ORIGIN);

    const request = await sendFrom(`${OTHER_ORIGIN}/upload`);

    expect(request.url).toBe(`${OTHER_ORIGIN}/upload`);
    expect(postHogHeaderNames(request)).toEqual([]);
  });

  it("sends no PostHog header when the surface names no API origin", async () => {
    await initPostHogAsTheProviderConfiguresIt(undefined);

    const request = await sendFrom(`${API_ORIGIN}/me`);

    expect(request.url).toBe(`${API_ORIGIN}/me`);
    expect(postHogHeaderNames(request)).toEqual([]);
  });
});

async function initPostHogAsTheProviderConfiguresIt(
  apiOrigin: string | undefined
): Promise<PostHog> {
  const { AnalyticsProvider } = await import("./provider");
  render(
    <AnalyticsProvider apiOrigin={apiOrigin}>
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
    { ...clientOptions, ...IN_PROCESS_POSTHOG_OPTIONS },
    `iss11929-${instanceCounter}`
  );
  if (!client) {
    throw new Error("posthog-js did not initialize");
  }
  return client;
}

async function sendFrom(url: string): Promise<Request> {
  await window.fetch(url);
  const request = sent.find((candidate) => candidate.url === url);
  if (!request) {
    throw new Error(`no request reached the network for ${url}`);
  }
  return request;
}

function postHogHeaderNames(request: Request): string[] {
  return [...request.headers.keys()]
    .filter((name) => name.startsWith(POSTHOG_HEADER_PREFIX))
    .sort();
}
