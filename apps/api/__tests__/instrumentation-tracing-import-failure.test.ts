import { TracingDisabledReason } from "@repo/observability/tracing/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  setPoolTelemetrySink: vi.fn(),
  setSchemaBootstrapHook: vi.fn(),
  emitDbPoolMetric: vi.fn(),
  logInfo: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock("@repo/observability/telemetry/origin", () => ({ ORIGIN: "api" }));

vi.mock(
  "@/app/agent-sessions/service/attribution/invalidate-session-allocations",
  () => ({ registerSessionAllocationInvalidationEnqueuer: vi.fn() })
);

vi.mock("@/app/integrations/github/issue-sync/runtime", () => ({
  registerGitHubIssueSyncRuntime: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  setPoolTelemetrySink: mocks.setPoolTelemetrySink,
  setSchemaBootstrapHook: mocks.setSchemaBootstrapHook,
}));

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitDbPoolMetric: mocks.emitDbPoolMetric,
}));

vi.mock("@repo/observability/log", () => ({
  log: { info: mocks.logInfo, warn: mocks.logWarn },
}));

vi.mock("@repo/observability/tracing/provider", () => {
  throw new Error("simulated OTel module evaluation failure");
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("register() when the tracing module fails to load", () => {
  it("resolves instead of failing the cold start", async () => {
    const { register } = await import("../instrumentation");

    await expect(register()).resolves.toBeUndefined();
  });

  it("reports the failure so an operator can see tracing is off", async () => {
    const { register } = await import("../instrumentation");

    await register();

    expect(mocks.logWarn).toHaveBeenCalledWith("telemetry.tracing_disabled", {
      reason: TracingDisabledReason.InitFailed,
    });
  });

  it("still installs pool telemetry — a tracing failure must not cost the rest", async () => {
    const { register } = await import("../instrumentation");

    await register();

    expect(mocks.setPoolTelemetrySink).toHaveBeenCalledTimes(1);
    expect(mocks.setSchemaBootstrapHook).toHaveBeenCalledTimes(1);
  });
});
