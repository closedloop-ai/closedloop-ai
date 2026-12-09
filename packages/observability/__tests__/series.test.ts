import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatadogSeries } from "../telemetry/series";
import { importModuleWithFetch } from "./test-helpers";

const logMock = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock("../log", () => ({ log: logMock }));

const LOG_TAG = "[series-test]";
const API_KEY = "dd-api-key-value";

const SERIES: DatadogSeries[] = [
  {
    metric: "symphony.test.gauge",
    type: 3,
    points: [{ timestamp: 1_785_950_000, value: 42 }],
    tags: ["base:main"],
  },
];

function okResponse() {
  return { ok: true, status: 202 } as Response;
}

function statusResponse(status: number) {
  return { ok: false, status } as Response;
}

async function submitWith(fetchMock: ReturnType<typeof vi.fn>) {
  const mod = await importModuleWithFetch(
    fetchMock,
    () => import("../telemetry/series")
  );
  return mod.submitSeries(SERIES, LOG_TAG);
}

beforeEach(() => {
  vi.stubEnv("DD_API_KEY", API_KEY);
  vi.stubEnv("DD_SITE", "datadoghq.com");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("submitSeries", () => {
  it("posts to the site-derived series endpoint and reports ok", async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse());

    const status = await submitWith(fetchMock);

    expect(status).toBe("ok");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.datadoghq.com/api/v2/series");
    expect(init.method).toBe("POST");
    expect(init.headers["DD-API-KEY"]).toBe(API_KEY);
    expect(JSON.parse(init.body)).toEqual({ series: SERIES });
  });

  it("refuses to follow redirects, so a 307 cannot replay the key elsewhere", async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse());

    await submitWith(fetchMock);

    expect(fetchMock.mock.calls[0][1].redirect).toBe("error");
  });

  it("sends nothing when DD_API_KEY is unset", async () => {
    vi.stubEnv("DD_API_KEY", "");
    const fetchMock = vi.fn();

    const status = await submitWith(fetchMock);

    expect(status).toBe("not_configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["datadoghq.com@attacker.example", "userinfo authority"],
    ["evil.example", "unknown host"],
    ["DATADOGHQ.COM", "case variant"],
    ["datadoghq.com.", "trailing dot"],
    ["datadoghq.com:8443", "port suffix"],
    ["datadoghq.com.attacker.example", "suffix extension"],
  ])("sends nothing when DD_SITE is %s (%s) — no key egress", async (site) => {
    vi.stubEnv("DD_SITE", site);
    const fetchMock = vi.fn();

    const status = await submitWith(fetchMock);

    expect(status).toBe("disallowed_site");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a disallowed site WITHOUT queueing it to the log sink", async () => {
    vi.stubEnv("DD_SITE", "datadoghq.com@attacker.example");
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn();

    await submitWith(fetchMock);

    expect(logMock.error).not.toHaveBeenCalled();
    expect(logMock.warn).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalled();
  });

  it("honors a caller-supplied retry bound", async () => {
    const fetchMock = vi.fn().mockResolvedValue(statusResponse(500));
    const mod = await importModuleWithFetch(
      fetchMock,
      () => import("../telemetry/series")
    );

    const status = await mod.submitSeries(SERIES, LOG_TAG, { maxRetries: 0 });

    expect(status).toBe("rejected");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports a worst-case budget a caller can reserve against", async () => {
    const mod = await importModuleWithFetch(
      vi.fn(),
      () => import("../telemetry/series")
    );

    expect(mod.seriesWorstCaseMs()).toBe(30_600);
    expect(mod.seriesWorstCaseMs(0)).toBe(10_000);
  });

  it("rejects without retrying on a terminal 4xx", async () => {
    const fetchMock = vi.fn().mockResolvedValue(statusResponse(403));

    const status = await submitWith(fetchMock);

    expect(status).toBe("rejected");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a 5xx and reports ok when a later attempt lands", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(statusResponse(503))
      .mockResolvedValueOnce(okResponse());

    const status = await submitWith(fetchMock);

    expect(status).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries a 429 rather than treating rate limiting as terminal", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(statusResponse(429))
      .mockResolvedValueOnce(okResponse());

    expect(await submitWith(fetchMock)).toBe("ok");
  });

  it("gives up after a bounded number of attempts", async () => {
    const fetchMock = vi.fn().mockResolvedValue(statusResponse(500));

    const status = await submitWith(fetchMock);

    expect(status).toBe("rejected");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("retries a transport error and never rejects the caller", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("network down"))
      .mockResolvedValueOnce(okResponse());

    expect(await submitWith(fetchMock)).toBe("ok");
  });

  it("returns rejected rather than throwing when every attempt errors", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("network down"));

    expect(await submitWith(fetchMock)).toBe("rejected");
  });

  it("never writes the raw error message, which can carry DD-API-KEY", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValue(
        new TypeError(`Invalid header value: ${API_KEY}\nfor DD-API-KEY`)
      );

    await submitWith(fetchMock);

    const logged = JSON.stringify(logMock.warn.mock.calls);
    expect(logged).not.toContain(API_KEY);
    expect(logged).toContain("TypeError");
  });
});
