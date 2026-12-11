import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PoolTelemetrySample } from "@repo/database";
import type { TracingConfig } from "@repo/observability/tracing/config";
import { TracingDisabledReason } from "@repo/observability/tracing/config";
import ts from "typescript6";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PERF_POOL_WAIT_FILE_NAME,
  PERF_PROFILE_DIR_ENV,
} from "../lib/perf-pool-wait-sink";

const mocks = vi.hoisted(() => ({
  setPoolTelemetrySink: vi.fn(),
  setSchemaBootstrapHook: vi.fn(),
  emitDbPoolMetric: vi.fn(),
  initTracing: vi.fn<() => TracingConfig>(),
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  registerSessionAllocationInvalidationEnqueuer: vi.fn(),
  registerGitHubIssueSyncRuntime: vi.fn(),
}));

vi.mock("@/app/integrations/github/issue-sync/runtime", () => ({
  registerGitHubIssueSyncRuntime: mocks.registerGitHubIssueSyncRuntime,
}));

vi.mock("@repo/observability/telemetry/origin", () => ({
  ORIGIN: "api",
}));

vi.mock(
  "@/app/agent-sessions/service/attribution/invalidate-session-allocations",
  () => ({
    registerSessionAllocationInvalidationEnqueuer:
      mocks.registerSessionAllocationInvalidationEnqueuer,
  })
);

vi.mock("@repo/database", () => ({
  setPoolTelemetrySink: mocks.setPoolTelemetrySink,
  setSchemaBootstrapHook: mocks.setSchemaBootstrapHook,
}));

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitDbPoolMetric: mocks.emitDbPoolMetric,
}));

vi.mock("@repo/observability/tracing/provider", () => ({
  initTracing: mocks.initTracing,
}));

vi.mock("@repo/observability/log", () => ({
  log: { info: mocks.logInfo, warn: mocks.logWarn },
}));

const SAMPLE = {
  metric: "db_pool_acquire_wait",
  value: 1234,
  poolMax: 20,
  waitingCount: 3,
  inUse: 20,
  idle: 0,
  total: 20,
  saturated: true,
  permitQueued: false,
  unreachable: false,
} as const satisfies PoolTelemetrySample;

describe("apps/api register()", () => {
  let profileDir: string;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    profileDir = mkdtempSync(join(tmpdir(), "api-perf-pool-"));
    mocks.initTracing.mockReturnValue({
      enabled: false,
      reason: TracingDisabledReason.NotDeployed,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(profileDir, { recursive: true, force: true });
  });

  it("installs the pool telemetry sink", async () => {
    const { register } = await import("../instrumentation");

    await register();

    expect(mocks.setPoolTelemetrySink).toHaveBeenCalledTimes(1);
    expect(mocks.setPoolTelemetrySink.mock.calls[0]?.[0]).toBeTypeOf(
      "function"
    );
  });

  it("stamps origin onto every sample, since the console path has no other source for it", async () => {
    const { register } = await import("../instrumentation");
    await register();
    const sink = mocks.setPoolTelemetrySink.mock.calls[0]?.[0] as (
      sample: typeof SAMPLE
    ) => void;

    sink(SAMPLE);

    expect(mocks.emitDbPoolMetric).toHaveBeenCalledWith({
      ...SAMPLE,
      origin: "api",
    });
  });

  it("does not tee samples to a file when profiling is off", async () => {
    Reflect.deleteProperty(process.env, PERF_PROFILE_DIR_ENV);
    const { register } = await import("../instrumentation");
    await register();
    const sink = mocks.setPoolTelemetrySink.mock.calls[0]?.[0] as (
      sample: typeof SAMPLE
    ) => void;

    sink(SAMPLE);

    expect(mocks.emitDbPoolMetric).toHaveBeenCalledTimes(1);
    expect(readdirSync(profileDir)).toEqual([]);
  });

  it("tees every sample to the run directory when CLOSEDLOOP_PROFILE_DIR is set", async () => {
    vi.stubEnv(PERF_PROFILE_DIR_ENV, profileDir);
    const { register } = await import("../instrumentation");
    await register();
    const sink = mocks.setPoolTelemetrySink.mock.calls[0]?.[0] as (
      sample: typeof SAMPLE
    ) => void;

    sink(SAMPLE);

    const written = readFileSync(
      join(profileDir, PERF_POOL_WAIT_FILE_NAME),
      "utf8"
    );
    const row = JSON.parse(written.trim());
    expect(row.metric).toBe(SAMPLE.metric);
    expect(row.value).toBe(SAMPLE.value);
    expect(typeof row.ts).toBe("number");
    expect(mocks.emitDbPoolMetric).toHaveBeenCalledWith({
      ...SAMPLE,
      origin: "api",
    });
  });
});

describe("apps/api register() — tracing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.initTracing.mockReturnValue({
      enabled: false,
      reason: TracingDisabledReason.NotDeployed,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("does not start the tracer outside the node runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");
    const { register } = await import("../instrumentation");

    await register();

    expect(mocks.initTracing).not.toHaveBeenCalled();
    expect(mocks.setPoolTelemetrySink).not.toHaveBeenCalled();
  });

  it("starts the tracer on the node runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const { register } = await import("../instrumentation");

    await register();

    expect(mocks.initTracing).toHaveBeenCalledTimes(1);
  });

  it("starts the tracer before anything can pull pg in through @repo/database", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const { register } = await import("../instrumentation");

    await register();

    expect(mocks.initTracing.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.setPoolTelemetrySink.mock.invocationCallOrder[0]
    );
    expect(mocks.initTracing.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.setSchemaBootstrapHook.mock.invocationCallOrder[0]
    );
  });

  it("installs the preview-schema bootstrap hook", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const { register } = await import("../instrumentation");

    await register();

    expect(mocks.setSchemaBootstrapHook).toHaveBeenCalledTimes(1);
    expect(mocks.setSchemaBootstrapHook.mock.calls[0]?.[0]).toBeTypeOf(
      "function"
    );
  });

  it("installs the allocation-invalidation enqueue (ISS-14550)", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const { register } = await import("../instrumentation");

    await register();

    expect(
      mocks.registerSessionAllocationInvalidationEnqueuer
    ).toHaveBeenCalledOnce();
  });

  it("installs the GitHub issue-sync runtime the scheduler drains through (ISS-15120)", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const { register } = await import("../instrumentation");

    await register();

    expect(mocks.registerGitHubIssueSyncRuntime).toHaveBeenCalledOnce();
  });

  it("stays quiet when tracing is off because this is not a deployed runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    mocks.initTracing.mockReturnValueOnce({
      enabled: false,
      reason: TracingDisabledReason.NotDeployed,
    });
    const { register } = await import("../instrumentation");

    await register();

    expect(mocks.logWarn).not.toHaveBeenCalled();
  });

  it("warns when tracing is off for a reason an operator should act on", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    mocks.initTracing.mockReturnValueOnce({
      enabled: false,
      reason: TracingDisabledReason.MissingEndpoint,
    });
    const { register } = await import("../instrumentation");

    await register();

    expect(mocks.logWarn).toHaveBeenCalledWith("telemetry.tracing_disabled", {
      reason: TracingDisabledReason.MissingEndpoint,
    });
  });
});

describe("apps/api instrumentation — import evaluation order", () => {
  const ENTRYPOINT_DEFERRED_MODULES = [
    "./instrumentation.node",
    "@repo/observability/tracing/provider",
    "@repo/database",
  ];

  const NODE_DEFERRED_MODULES = ["@repo/database"];

  function parseModule(fileName: string): ts.SourceFile {
    const filePath = join(import.meta.dirname, "..", fileName);
    return ts.createSourceFile(
      filePath,
      readFileSync(filePath, "utf8"),
      ts.ScriptTarget.Latest,
      true
    );
  }

  function parseFixture(source: string): ts.SourceFile {
    return ts.createSourceFile(
      "fixture.ts",
      source,
      ts.ScriptTarget.Latest,
      true
    );
  }

  function loadingImportSpecifiers(sourceFile: ts.SourceFile): string[] {
    return sourceFile.statements
      .filter(ts.isImportDeclaration)
      .filter((statement) => statement.importClause?.isTypeOnly !== true)
      .map((statement) => statement.moduleSpecifier)
      .filter(ts.isStringLiteral)
      .map((specifier) => specifier.text);
  }

  function forbiddenStaticImports(
    sourceFile: ts.SourceFile,
    deferred: readonly string[]
  ): string[] {
    return loadingImportSpecifiers(sourceFile).filter((specifier) =>
      deferred.includes(specifier)
    );
  }

  it("keeps instrumentation.ts free of the runtime-sensitive imports", () => {
    expect(
      forbiddenStaticImports(
        parseModule("instrumentation.ts"),
        ENTRYPOINT_DEFERRED_MODULES
      )
    ).toEqual([]);
  });

  it("keeps instrumentation.node.ts from materialising pg before the tracer", () => {
    expect(
      forbiddenStaticImports(
        parseModule("instrumentation.node.ts"),
        NODE_DEFERRED_MODULES
      )
    ).toEqual([]);
  });

  it("still statically imports the node-safe modules that cannot pull pg", () => {
    expect(
      loadingImportSpecifiers(parseModule("instrumentation.node.ts"))
    ).toContain("@repo/observability/log");
  });

  it("rejects a static @repo/database import, named or side-effect", () => {
    expect(
      forbiddenStaticImports(
        parseFixture('import { setPoolTelemetrySink } from "@repo/database";'),
        NODE_DEFERRED_MODULES
      )
    ).toEqual(["@repo/database"]);
    expect(
      forbiddenStaticImports(
        parseFixture('import "@repo/database";'),
        NODE_DEFERRED_MODULES
      )
    ).toEqual(["@repo/database"]);
  });

  it("ignores an erased `import type`, which loads nothing at runtime", () => {
    expect(
      forbiddenStaticImports(
        parseFixture(
          'import type { PoolTelemetrySample } from "@repo/database";'
        ),
        NODE_DEFERRED_MODULES
      )
    ).toEqual([]);
  });

  it("accepts the deferred shape production uses", () => {
    expect(
      forbiddenStaticImports(
        parseFixture(
          'async function f() { const { setPoolTelemetrySink } = await import("@repo/database"); }'
        ),
        NODE_DEFERRED_MODULES
      )
    ).toEqual([]);
  });
});
