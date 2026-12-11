import { afterEach, describe, expect, it, vi } from "vitest";
import { Origin } from "../telemetry/origin";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("ORIGIN — known DD_SERVICE values", () => {
  it("resolves to Origin.Desktop when DD_SERVICE=desktop", async () => {
    vi.resetModules();
    vi.stubEnv("DD_SERVICE", "desktop");
    const mod = await import("../telemetry/origin");
    expect(mod.ORIGIN).toBe(Origin.Desktop);
  });

  it("resolves to Origin.Api when DD_SERVICE=api", async () => {
    vi.resetModules();
    vi.stubEnv("DD_SERVICE", "api");
    const mod = await import("../telemetry/origin");
    expect(mod.ORIGIN).toBe(Origin.Api);
  });

  it("resolves to Origin.Relay when DD_SERVICE=relay", async () => {
    vi.resetModules();
    vi.stubEnv("DD_SERVICE", "relay");
    const mod = await import("../telemetry/origin");
    expect(mod.ORIGIN).toBe(Origin.Relay);
  });

  it("resolves to Origin.Mcp when DD_SERVICE=mcp", async () => {
    vi.resetModules();
    vi.stubEnv("DD_SERVICE", "mcp");
    const mod = await import("../telemetry/origin");
    expect(mod.ORIGIN).toBe(Origin.Mcp);
  });
});

describe("ORIGIN — fallback to Unknown with console.warn", () => {
  it("resolves to Origin.Unknown and warns when DD_SERVICE is unset", async () => {
    vi.resetModules();
    vi.stubEnv("DD_SERVICE", undefined as unknown as string);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mod = await import("../telemetry/origin");

    expect(mod.ORIGIN).toBe(Origin.Unknown);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(parseWarnLine(warnSpy.mock.calls[0][0])).toMatchObject(
      ORIGIN_FALLBACK_LINE
    );
  });

  it("resolves to Origin.Unknown and warns when DD_SERVICE is an off-whitelist value", async () => {
    vi.resetModules();
    vi.stubEnv("DD_SERVICE", "bogus");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mod = await import("../telemetry/origin");

    expect(mod.ORIGIN).toBe(Origin.Unknown);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(parseWarnLine(warnSpy.mock.calls[0][0])).toMatchObject(
      ORIGIN_FALLBACK_LINE
    );
  });
});

describe("ORIGIN — cl-* prefixed DD_SERVICE happy paths", () => {
  it.each([
    ["cl-api", Origin.Api],
    ["cl-relay", Origin.Relay],
    ["cl-desktop", Origin.Desktop],
    ["cl-mcp", Origin.Mcp],
    ["cl-realtime", Origin.Realtime],
    ["cl-doc-sync", Origin.DocSync],
  ] as [string, Origin][])(
    "resolves %s to %s without warning",
    async (ddServiceValue, expected) => {
      vi.resetModules();
      vi.stubEnv("DD_SERVICE", ddServiceValue);
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const mod = await import("../telemetry/origin");

      expect(mod.ORIGIN).toBe(expected);
      expect(warnSpy).not.toHaveBeenCalled();
    }
  );
});

describe("ORIGIN — cl-* prefixed DD_SERVICE fallback/edge cases", () => {
  it("resolves cl-bogus to Origin.Unknown and warns", async () => {
    vi.resetModules();
    vi.stubEnv("DD_SERVICE", "cl-bogus");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mod = await import("../telemetry/origin");

    expect(mod.ORIGIN).toBe(Origin.Unknown);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(parseWarnLine(warnSpy.mock.calls[0][0])).toMatchObject(
      ORIGIN_FALLBACK_LINE
    );
  });

  it("resolves cl- (empty suffix) to Origin.Unknown and warns", async () => {
    vi.resetModules();
    vi.stubEnv("DD_SERVICE", "cl-");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mod = await import("../telemetry/origin");

    expect(mod.ORIGIN).toBe(Origin.Unknown);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(parseWarnLine(warnSpy.mock.calls[0][0])).toMatchObject(
      ORIGIN_FALLBACK_LINE
    );
  });

  it("resolves cl-cl-api to Origin.Unknown and warns", async () => {
    vi.resetModules();
    vi.stubEnv("DD_SERVICE", "cl-cl-api");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mod = await import("../telemetry/origin");

    expect(mod.ORIGIN).toBe(Origin.Unknown);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(parseWarnLine(warnSpy.mock.calls[0][0])).toMatchObject(
      ORIGIN_FALLBACK_LINE
    );
  });

  it("resolves cl-unknown to Origin.Unknown and warns", async () => {
    vi.resetModules();
    vi.stubEnv("DD_SERVICE", "cl-unknown");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mod = await import("../telemetry/origin");

    expect(mod.ORIGIN).toBe(Origin.Unknown);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(parseWarnLine(warnSpy.mock.calls[0][0])).toMatchObject(
      ORIGIN_FALLBACK_LINE
    );
  });
});

describe("ORIGIN — immutability after module load", () => {
  it("does not change when process.env.DD_SERVICE is mutated after import", async () => {
    vi.resetModules();
    vi.stubEnv("DD_SERVICE", "api");
    const mod = await import("../telemetry/origin");
    const capturedOrigin = mod.ORIGIN;

    vi.stubEnv("DD_SERVICE", "desktop");

    expect(mod.ORIGIN).toBe(capturedOrigin);
    expect(mod.ORIGIN).toBe(Origin.Api);
  });
});

const ORIGIN_FALLBACK_LINE = {
  event: "telemetry.origin_fallback",
  level: "warn",
  status: "warn",
} as const;

function parseWarnLine(line: unknown): Record<string, unknown> {
  if (typeof line !== "string") {
    throw new Error(`expected a single JSON string arg, got ${typeof line}`);
  }
  return JSON.parse(line) as Record<string, unknown>;
}
