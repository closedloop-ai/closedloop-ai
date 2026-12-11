import { afterEach, describe, expect, it, vi } from "vitest";
import { Origin } from "../telemetry/origin";
import {
  deleteEnvForTest,
  importLogWithFetch,
  parseFlushedBody,
} from "./test-helpers";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("origin propagation into flushed log entry — three known paths", () => {
  const cases: [string, Origin][] = [
    ["desktop", Origin.Desktop],
    ["api", Origin.Api],
    ["relay", Origin.Relay],
    ["cl-api", Origin.Api],
    ["cl-relay", Origin.Relay],
    ["cl-desktop", Origin.Desktop],
  ];

  for (const [ddServiceValue, expectedOrigin] of cases) {
    it(`sets origin=${expectedOrigin} when DD_SERVICE=${ddServiceValue}`, async () => {
      vi.useFakeTimers();
      vi.stubEnv("DD_API_KEY", "test-key");
      vi.stubEnv("DD_SERVICE", ddServiceValue);
      vi.stubEnv("RELEASE_VERSION", "1.0.0");
      vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "testsha");

      const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
      const log = await importLogWithFetch(fetchMock);

      log.info("test message");
      await log.flush();

      expect(fetchMock).toHaveBeenCalledOnce();
      const body = parseFlushedBody<{ origin: string }>(fetchMock);
      expect(body[0].origin).toBe(expectedOrigin);
    });
  }
});

describe("origin propagation — DD_SERVICE-unset fallback path", () => {
  it("sets origin=unknown in the flushed payload when DD_SERVICE is unset", async () => {
    vi.useFakeTimers();
    vi.stubEnv("DD_API_KEY", "test-key");
    vi.stubEnv("RELEASE_VERSION", "1.0.0");
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "testsha");
    deleteEnvForTest("DD_SERVICE");

    vi.spyOn(console, "warn").mockImplementation(() => {});

    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const log = await importLogWithFetch(fetchMock);

    log.info("fallback test");
    await log.flush();

    expect(fetchMock).toHaveBeenCalledOnce();
    const body = parseFlushedBody<{ origin: string }>(fetchMock);
    expect(body[0].origin).toBe(Origin.Unknown);
  });
});

describe("origin propagation — post-import env mutation does not change origin", () => {
  it("retains Origin.Api after DD_SERVICE is mutated to 'desktop' without resetModules", async () => {
    vi.useFakeTimers();
    vi.stubEnv("DD_API_KEY", "test-key");
    vi.stubEnv("DD_SERVICE", "api");
    vi.stubEnv("RELEASE_VERSION", "1.0.0");
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "testsha");

    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const log = await importLogWithFetch(fetchMock);

    log.info("first");
    await log.flush();

    const firstBody = parseFlushedBody<{ origin: string }>(fetchMock);
    expect(firstBody[0].origin).toBe(Origin.Api);

    vi.stubEnv("DD_SERVICE", "desktop");

    log.info("second");
    await log.flush();

    const secondBody = parseFlushedBody<{ origin: string }>(fetchMock, 1);
    expect(secondBody[0].origin).toBe(Origin.Api);
  });
});
