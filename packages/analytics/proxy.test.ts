import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  proxyConfig,
  mockNextResponseNext,
  mockPostHogMiddleware,
  mockRewriteToPostHog,
  middlewareResult,
  rewriteResult,
} = vi.hoisted(() => ({
  proxyConfig: {
    NEXT_PUBLIC_POSTHOG_KEY: undefined as string | undefined,
  },
  mockNextResponseNext: vi.fn(() => ({ kind: "next-response" })),
  mockPostHogMiddleware: vi.fn(),
  mockRewriteToPostHog: vi.fn(),
  middlewareResult: { kind: "posthog-middleware" },
  rewriteResult: { kind: "posthog-rewrite" },
}));

vi.mock("server-only", () => ({}));

vi.mock("@posthog/next", () => ({
  postHogMiddleware: mockPostHogMiddleware,
}));

vi.mock("next/server", () => ({
  NextResponse: { next: mockNextResponseNext },
}));

vi.mock("./keys", () => ({
  keys: () => proxyConfig,
}));

vi.mock("./posthog-ingest-proxy", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./posthog-ingest-proxy")>()),
  rewriteToPostHog: mockRewriteToPostHog,
}));

const INGEST_REQUEST = { nextUrl: { pathname: "/ingest/e/" } } as never;
const PAGE_REQUEST = { nextUrl: { pathname: "/dashboard" } } as never;
const SCRIPT_REQUEST = {
  nextUrl: { pathname: "/ingest/static/array.js" },
} as never;

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  proxyConfig.NEXT_PUBLIC_POSTHOG_KEY = undefined;
  mockPostHogMiddleware.mockReturnValue(() =>
    Promise.resolve(middlewareResult)
  );
  mockRewriteToPostHog.mockReturnValue(rewriteResult);
});

describe("analyticsMiddleware", () => {
  it("delegates a page to PostHog with the supplied response and no proxy mode", async () => {
    proxyConfig.NEXT_PUBLIC_POSTHOG_KEY = "phc_proxy_test";
    const { analyticsMiddleware } = await import("./proxy");
    const response = { kind: "supplied-response" };

    await expect(
      analyticsMiddleware(response as never)(PAGE_REQUEST)
    ).resolves.toBe(middlewareResult);
    expect(mockPostHogMiddleware).toHaveBeenCalledWith({ response });
    expect(mockRewriteToPostHog).not.toHaveBeenCalled();
  });

  it.each([
    ["configured", "phc_proxy_test"],
    ["disabled", undefined],
  ])("rewrites /ingest itself when PostHog is %s", async (_state, key) => {
    proxyConfig.NEXT_PUBLIC_POSTHOG_KEY = key;
    const { analyticsMiddleware } = await import("./proxy");

    await expect(analyticsMiddleware()(INGEST_REQUEST)).resolves.toBe(
      rewriteResult
    );
    expect(mockRewriteToPostHog).toHaveBeenCalledWith(INGEST_REQUEST);
  });

  it("does not forward a PostHog script path, delegating it like a page", async () => {
    proxyConfig.NEXT_PUBLIC_POSTHOG_KEY = "phc_proxy_test";
    const { analyticsMiddleware } = await import("./proxy");

    await expect(analyticsMiddleware()(SCRIPT_REQUEST)).resolves.toBe(
      middlewareResult
    );
    expect(mockRewriteToPostHog).not.toHaveBeenCalled();
  });

  it("returns a supplied response unchanged when PostHog is disabled", async () => {
    const { analyticsMiddleware } = await import("./proxy");
    const response = { kind: "supplied-response" };

    await expect(
      analyticsMiddleware(response as never)(PAGE_REQUEST)
    ).resolves.toBe(response);
    expect(mockNextResponseNext).not.toHaveBeenCalled();
  });

  it("creates a Next response when disabled and no response was supplied", async () => {
    const { analyticsMiddleware } = await import("./proxy");

    await expect(analyticsMiddleware()(PAGE_REQUEST)).resolves.toEqual({
      kind: "next-response",
    });
    expect(mockNextResponseNext).toHaveBeenCalledOnce();
  });
});
