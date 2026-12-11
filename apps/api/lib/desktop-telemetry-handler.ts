import { log } from "@repo/observability/log";
import {
  redactGatewaySessionId,
  redactTraceGatewaySessionId,
} from "@repo/observability/redact-correlation";
import { buildTelemetryTraceContext } from "@repo/observability/telemetry/context";
import { sanitizeDesktopTelemetryDiagnostics } from "@repo/observability/telemetry/emitter";
import { Origin } from "@repo/observability/telemetry/origin";
import { desktopTelemetryEventSchema } from "@repo/observability/telemetry/schema";
import { TelemetryCategory } from "@repo/observability/telemetry/telemetry-category";

export type TelemetryHandlerContext = {
  authenticatedTargetId: string;
  pluginVersion?: string;
  organizationId?: string;
  userId?: string;
};

export type TelemetryHandlerResult = { ok: true } | { ok: false };

export function handleTelemetryEvent(
  payload: unknown,
  context: TelemetryHandlerContext
): TelemetryHandlerResult {
  const parseResult = desktopTelemetryEventSchema.safeParse(payload);

  if (!parseResult.success) {
    const safeIssues = parseResult.error.issues.map((issue) => ({
      path: issue.path,
      code: issue.code,
      expected:
        "expected" in issue
          ? (issue as { expected: unknown }).expected
          : undefined,
    }));

    log.warn("Desktop telemetry validation failed", {
      category: TelemetryCategory.TelemetryValidationFailed,
      authenticatedTargetId: context.authenticatedTargetId,
      issues: safeIssues,
    });

    return { ok: false };
  }

  const event = parseResult.data;

  if (event.trace.computeTargetId !== context.authenticatedTargetId) {
    log.warn("Desktop telemetry computeTargetId mismatch", {
      category: TelemetryCategory.TelemetryValidationFailed,
      authenticatedTargetId: context.authenticatedTargetId,
      traceComputeTargetId: event.trace.computeTargetId,
    });

    return { ok: false };
  }

  try {
    const sanitizedDiagnostics = sanitizeDesktopTelemetryDiagnostics(
      event.diagnostics
    );

    const enrichedTrace = buildTelemetryTraceContext({
      ...event.trace,
      pluginVersion: context.pluginVersion,
    });

    log.info("Desktop telemetry event received", {
      schemaVersion: event.schemaVersion,
      category: event.category,
      severity: event.severity,
      timestamp: event.timestamp,
      trace: redactTraceGatewaySessionId(enrichedTrace),
      ...(sanitizedDiagnostics !== undefined && {
        diagnostics: sanitizedDiagnostics,
      }),
      ...(event.message !== undefined && { telemetryMessage: event.message }),
      ...(event.errorClass !== undefined && { errorClass: event.errorClass }),
      origin: Origin.Desktop,
      ...(context.organizationId !== undefined && {
        organizationId: context.organizationId,
      }),
      ...(context.userId !== undefined && { userId: context.userId }),
    });
  } catch (error) {
    const errorClass =
      error instanceof Error ? error.constructor.name : "UnknownError";

    log.info("Desktop telemetry event received", {
      schemaVersion: event.schemaVersion,
      category: event.category,
      severity: event.severity,
      timestamp: event.timestamp,
      trace: redactTraceGatewaySessionId(event.trace),
      ...(event.message !== undefined && { telemetryMessage: event.message }),
      ...(event.errorClass !== undefined && { errorClass: event.errorClass }),
      origin: Origin.Desktop,
      ...(context.organizationId !== undefined && {
        organizationId: context.organizationId,
      }),
      ...(context.userId !== undefined && { userId: context.userId }),
    });

    log.warn("telemetry.enrichment_failed", {
      commandId: event.trace?.commandId,
      gatewaySessionIdHash: redactGatewaySessionId(
        event.trace?.gatewaySessionId
      ),
      category: event.category,
      errorClass,
    });
  }

  return { ok: true };
}
