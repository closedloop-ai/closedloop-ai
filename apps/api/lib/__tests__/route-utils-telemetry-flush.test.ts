import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript6";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  waitUntil: vi.fn((promise?: unknown) => {
    if (promise instanceof Promise) {
      promise.catch(() => undefined);
    }
  }),
  after: vi.fn(),
  flushSpans: vi.fn(() => Promise.resolve()),
  isTracingActive: vi.fn(() => false),
  logFlush: vi.fn(() => Promise.resolve()),
}));

vi.mock("@vercel/functions", () => ({ waitUntil: mocks.waitUntil }));

vi.mock("next/server", () => ({
  after: mocks.after,
  NextResponse: { json: vi.fn() },
}));

vi.mock("@repo/observability/tracing/hooks", () => ({
  flushSpans: mocks.flushSpans,
  isTracingActive: mocks.isTracingActive,
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    flush: mocks.logFlush,
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isTracingActive.mockReturnValue(false);
});

afterEach(() => {
  vi.resetModules();
});

describe("scheduleLogFlush with tracing inactive", () => {
  it("schedules only the log flush, adding no deferred telemetry work", async () => {
    const { scheduleLogFlush } = await import("../route-utils");

    scheduleLogFlush();

    expect(mocks.waitUntil).toHaveBeenCalledTimes(1);
    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.flushSpans).not.toHaveBeenCalled();
  });
});

describe("scheduleLogFlush with tracing active", () => {
  it("defers the span flush through after() so the route span has closed", async () => {
    mocks.isTracingActive.mockReturnValue(true);
    const { scheduleLogFlush } = await import("../route-utils");

    scheduleLogFlush();

    expect(mocks.after).toHaveBeenCalledTimes(1);
    expect(mocks.flushSpans).not.toHaveBeenCalled();

    const deferred = mocks.after.mock.calls[0][0] as () => unknown;
    deferred();

    expect(mocks.flushSpans).toHaveBeenCalledTimes(1);
  });

  it("waits for scheduleLogFlushAfter's deferred work before flushing spans", async () => {
    mocks.isTracingActive.mockReturnValue(true);
    let settle: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const { scheduleLogFlushAfter } = await import("../route-utils");

    scheduleLogFlushAfter(pending);
    const deferred = mocks.after.mock.calls[0][0] as () => Promise<unknown>;
    const flushed = deferred();

    expect(mocks.flushSpans).not.toHaveBeenCalled();

    settle();
    await flushed;

    expect(mocks.flushSpans).toHaveBeenCalledTimes(1);
  });

  it("still flushes spans when the deferred work rejects", async () => {
    mocks.isTracingActive.mockReturnValue(true);
    const pending = Promise.reject(new Error("deferred work failed"));
    pending.catch(() => undefined);
    const { scheduleLogFlushAfter } = await import("../route-utils");

    scheduleLogFlushAfter(pending);
    const deferred = mocks.after.mock.calls[0][0] as () => Promise<unknown>;

    await expect(deferred()).resolves.toBeUndefined();
    expect(mocks.flushSpans).toHaveBeenCalledTimes(1);
  });

  it("falls back to waitUntil when there is no request scope for after()", async () => {
    mocks.isTracingActive.mockReturnValue(true);
    mocks.after.mockImplementation(() => {
      throw new Error("after() called outside a request scope");
    });
    const { scheduleLogFlush } = await import("../route-utils");

    expect(() => scheduleLogFlush()).not.toThrow();

    expect(mocks.waitUntil).toHaveBeenCalledTimes(2);
    expect(mocks.flushSpans).toHaveBeenCalledTimes(1);
  });
});

describe("route-utils.ts — SDK reachability", () => {
  it("imports the SDK-free tracing seam, never the provider", () => {
    const filePath = join(import.meta.dirname, "..", "route-utils.ts");
    const sourceFile = ts.createSourceFile(
      filePath,
      readFileSync(filePath, "utf8"),
      ts.ScriptTarget.Latest,
      true
    );
    const specifiers = sourceFile.statements
      .filter(ts.isImportDeclaration)
      .map((statement) => statement.moduleSpecifier)
      .filter(ts.isStringLiteral)
      .map((specifier) => specifier.text);

    expect(specifiers).toContain("@repo/observability/tracing/hooks");
    expect(specifiers).not.toContain("@repo/observability/tracing/provider");
  });
});
