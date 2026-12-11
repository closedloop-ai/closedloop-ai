import { log } from "@repo/observability/log";
import { emitDbPoolMetric } from "@repo/observability/telemetry/metrics";
import { ORIGIN } from "@repo/observability/telemetry/origin";
import type { TracingConfig } from "@repo/observability/tracing/config";
import { TracingDisabledReason } from "@repo/observability/tracing/config";
import {
  createPerfPoolWaitSink,
  PERF_PROFILE_DIR_ENV,
} from "@/lib/perf-pool-wait-sink";

export async function registerNodeInstrumentation(): Promise<void> {
  await registerTracing();
  await registerPoolTelemetry();
  await registerAllocationInvalidation();
  await registerGitHubIssueSyncRuntime();
  await registerSchemaBootstrap();
  await registerS3KeyspacePrefix();
  await registerPinnedFeatureFlags();
}

async function registerTracing(): Promise<void> {
  let result: TracingConfig;
  try {
    const { initTracing } = await import(
      "@repo/observability/tracing/provider"
    );
    result = initTracing();
  } catch {
    log.warn("telemetry.tracing_disabled", {
      reason: TracingDisabledReason.InitFailed,
    });
    return;
  }

  if (result.enabled) {
    log.info("telemetry.tracing_initialized", {
      service: result.service,
      sampleRate: result.sampleRate,
    });
    return;
  }
  if (result.reason !== TracingDisabledReason.NotDeployed) {
    log.warn("telemetry.tracing_disabled", { reason: result.reason });
  }
}

/**
 * FEA-3300: injects the Datadog emitter into the database pool telemetry.
 *
 * `@repo/database` intentionally has no `@repo/observability` dependency, and
 * `origin` must be present in the emitted payload for the console path (read
 * by the Vercel Log Drain until ISS-12796 deleted it on 2026-10-21).
 * The database import remains dynamic so it occurs only after tracing patches
 * `pg` in `registerTracing()`.
 *
 * ISS-6820 tees the same samples to a file when `CLOSEDLOOP_PROFILE_DIR` names
 * a run directory, so the API profiling lane can report pool wait SEPARATELY
 * from statement time — the distinction ISS-6821 turns on. The tee is null
 * unless that var is set, so production installs exactly what it did before,
 * and the Datadog emit runs FIRST so no defect in the profiling path can
 * suppress the production metric.
 */
async function registerPoolTelemetry(): Promise<void> {
  const { setPoolTelemetrySink } = await import("@repo/database");
  const perfSink = createPerfPoolWaitSink(process.env[PERF_PROFILE_DIR_ENV]);
  setPoolTelemetrySink((sample) => {
    emitDbPoolMetric({ ...sample, origin: ORIGIN });
    perfSink?.(sample);
  });
}

async function registerAllocationInvalidation(): Promise<void> {
  const { registerSessionAllocationInvalidationEnqueuer } = await import(
    "@/app/agent-sessions/service/attribution/invalidate-session-allocations"
  );
  registerSessionAllocationInvalidationEnqueuer();
}

async function registerGitHubIssueSyncRuntime(): Promise<void> {
  const { registerGitHubIssueSyncRuntime: register } = await import(
    "@/app/integrations/github/issue-sync/runtime"
  );
  register();
}

async function registerSchemaBootstrap(): Promise<void> {
  const { setSchemaBootstrapHook } = await import("@repo/database");
  const { ensurePreviewSchemaBootstrap } = await import(
    "@/lib/preview-schema-bootstrap"
  );
  setSchemaBootstrapHook(() => ensurePreviewSchemaBootstrap());
}

async function registerS3KeyspacePrefix(): Promise<void> {
  const {
    createVibeKeyspacePrefixResolver,
    readRuntimeSchemaComment,
    runtimePreviewSchema,
    runtimeRequiresVibeMarker,
  } = await import("@/lib/s3-keyspace-prefix");
  const schema = runtimePreviewSchema();
  if (schema === null) {
    return;
  }
  const { setS3KeyspacePrefixResolver } = await import("@repo/aws/s3-client");
  setS3KeyspacePrefixResolver(
    createVibeKeyspacePrefixResolver(
      schema,
      readRuntimeSchemaComment,
      runtimeRequiresVibeMarker()
    )
  );
}

async function registerPinnedFeatureFlags(): Promise<void> {
  const { setPinnedFeatureFlagsProvider } = await import(
    "@repo/analytics/feature-flags"
  );
  const { readActiveFeatureFlagSnapshot } = await import(
    "@/lib/feature-flags/feature-flag-snapshot"
  );
  setPinnedFeatureFlagsProvider(
    async () => (await readActiveFeatureFlagSnapshot())?.flags ?? null
  );
}
