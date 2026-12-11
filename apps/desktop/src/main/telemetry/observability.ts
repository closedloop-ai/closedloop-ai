import { OnboardingAnalyticsEvent } from "@repo/api/src/types/onboarding-analytics";
import type { TokenCostNotPricedReason } from "../../shared/token-cost.js";
import type { AgentSessionSyncTelemetryEvent } from "../agent-sync/agent-session-sync-service-options.js";
import type {
  DesktopAnalyticsEvent,
  DesktopAnalyticsEventName,
} from "../cloud/cloud-protocol.js";
import { sanitizeAnalyticsProperties } from "./analytics-property-sanitizer.js";
import {
  buildDesktopClientVersionTrace,
  getDesktopClientVersion,
  setDesktopClientVersion,
} from "./desktop-client-version.js";
import { drainTelemetryWithDeadline } from "./shutdown-deadline.js";
import type {
  DesktopShutdownDiagnostics,
  DesktopUpdateDiagnostics,
  OutboundNetworkDiagnostics,
  StoreIntegrityDiagnostics,
  TelemetryCategory,
  TelemetryDiagnostics,
  TelemetryEmitter,
  TelemetryEventPayload,
  TelemetrySeverity,
  TelemetryTraceContext,
  TokenCostPricingMissSurface,
} from "./telemetry-protocol.js";
import { getTelemetryRelaySink } from "./telemetry-relay-sink.js";
import {
  type EnrichedTelemetryEvent,
  TelemetryService,
} from "./telemetry-service.js";

export type ObservabilityOptions = {
  telemetrySend: (event: EnrichedTelemetryEvent) => void;
  telemetryFlush?: (options: { timeoutMs: number }) => Promise<void>;
  analytics?: ProductAnalyticsTransport;
  desktopClientVersion?: string;
  deviceId?: string;
  desktopBuildCommit?: string;
};

export type ProductAnalyticsTransport = {
  send: (
    event: Omit<
      DesktopAnalyticsEvent,
      "protocolVersion" | "messageId" | "timestamp"
    >
  ) => void;
  flush: (options: { timeoutMs: number }) => Promise<void>;
};

export class Observability {
  private static telemetry: TelemetryService | null = null;
  private static telemetryFlush:
    | ((options: { timeoutMs: number }) => Promise<void>)
    | null = null;
  private static analytics: ProductAnalyticsTransport | null = null;
  private static analyticsDeviceId: string | null = null;

  private static readonly pricingMissSeen = new Set<string>();

  private static readonly HEARTBEAT_MS = 60 * 60 * 1000;

  private static storeIntegrityState: {
    lastState: "healthy" | "failing";
    lastIssueKey: string;
    lastEmittedAt: number;
    emittedHealthy: boolean;
  } | null = null;

  static init(options: ObservabilityOptions): void {
    Observability.telemetry = new TelemetryService({
      sendTelemetry: options.telemetrySend,
      desktopBuildCommit: options.desktopBuildCommit,
    });
    Observability.telemetryFlush = options.telemetryFlush ?? null;
    Observability.analytics = options.analytics ?? null;
    Observability.analyticsDeviceId = options.deviceId ?? null;
    setDesktopClientVersion(options.desktopClientVersion ?? "");
    Observability.storeIntegrityState = null;
  }

  static initNoOp(): void {
    Observability.init({ telemetrySend: () => {} });
  }

  static reset(): void {
    Observability.telemetry = null;
    Observability.telemetryFlush = null;
    Observability.analytics = null;
    Observability.analyticsDeviceId = null;
    setDesktopClientVersion("");
    Observability.pricingMissSeen.clear();
    Observability.storeIntegrityState = null;
  }

  static shutdown(): Promise<void> {
    return drainTelemetryWithDeadline([
      (options) => Observability.analytics?.flush(options) ?? Promise.resolve(),
      Observability.telemetryFlush,
    ]);
  }

  static setTargetId(id: string): void {
    Observability.telemetry?.setTargetId(id);
  }

  static getTelemetryEmitter(): TelemetryEmitter {
    return {
      emit(event) {
        Observability.deliverTelemetry(event);
      },
    };
  }

  static connectionEstablished(desktopId: string, environment: string): void {
    Observability.emitTelemetry(
      "info",
      "connection.established",
      "Connection established",
      { computeTargetId: desktopId }
    );
    Observability.captureAnalytics("desktop_connection_established", {
      environment,
    });
  }

  static connectionDegraded(error: string): void {
    Observability.emitTelemetry("warn", "connection.degraded", error, {});
    Observability.captureAnalytics("desktop_connection_degraded", { error });
  }

  static connectionLost(reason?: string): void {
    Observability.emitTelemetry(
      "warn",
      "connection.lost",
      reason ?? "Connection lost",
      {}
    );
    Observability.captureAnalytics("desktop_connection_lost", { reason });
  }

  static desktopPopUnavailable(surface: string, reason: string): void {
    Observability.emitTelemetry(
      "warn",
      "desktop_pop.unavailable",
      "Desktop PoP unavailable; continuing compatibility mode",
      {},
      { extra: { surface, reason } }
    );
    Observability.captureAnalytics("desktop_pop_unavailable", {
      surface,
      reason,
    });
  }

  static outboundNetworkDecision(input: OutboundNetworkDiagnostics): void {
    const severity: TelemetrySeverity =
      input.decision === "denied" ? "warn" : "info";
    const message =
      input.decision === "denied"
        ? "Outbound network request denied"
        : "Outbound network request allowed";
    Observability.emitTelemetry(
      severity,
      "desktop.outbound_network_decision",
      message,
      {},
      { outboundNetwork: input }
    );
  }

  static electronUpdateInitiated(input: DesktopUpdateDiagnostics): void {
    Observability.emitTelemetry(
      "info",
      "electron_update.initiated",
      "Electron update initiated",
      {},
      { desktopUpdate: input }
    );
  }

  static electronUpdateFailed(input: DesktopUpdateDiagnostics): void {
    Observability.emitTelemetry(
      "error",
      "electron_update.failed",
      "Electron update failed",
      {},
      { desktopUpdate: input }
    );
  }

  static desktopShutdownFailed(input: DesktopShutdownDiagnostics): void {
    Observability.emitTelemetry(
      "error",
      "desktop.shutdown_failed",
      "Desktop shutdown failed",
      {},
      { desktopShutdown: input }
    );
  }

  static rendererSurfaceAnalytics(
    event: DesktopAnalyticsEventName,
    properties: Record<string, unknown>
  ): void {
    Observability.captureAnalytics(event, properties);
  }

  static agentSessionSyncBatchFailed(
    event: AgentSessionSyncTelemetryEvent
  ): void {
    Observability.captureAnalytics("agent_session_sync_batch_failed", {
      reason: event.reason,
      sync_mode: event.syncMode,
      session_count: event.sessionCount,
      payload_bytes: event.payloadBytes,
    });
  }

  static tokenCostPricingMiss(args: {
    model: string;
    surface: TokenCostPricingMissSurface;
    resolveReason: () => TokenCostNotPricedReason;
    sessionId?: string;
  }): void {
    const dedupKey = args.model;
    if (Observability.pricingMissSeen.has(dedupKey)) {
      return;
    }
    Observability.pricingMissSeen.add(dedupKey);

    const reason = args.resolveReason();
    const trace = buildDesktopClientVersionTrace();

    Observability.emitTelemetry(
      "warn",
      "token_cost.pricing_miss",
      `token cost not priced for model "${args.model}" (${reason})`,
      trace,
      {
        tokenCostPricingMiss: {
          model: args.model,
          reason,
          surface: args.surface,
          ...(args.sessionId ? { sessionId: args.sessionId } : {}),
        },
      }
    );
  }

  static storeIntegrityResult(diagnostics: StoreIntegrityDiagnostics): void {
    const now = Date.now();
    const state: "healthy" | "failing" = diagnostics.healthy
      ? "healthy"
      : "failing";
    const issueKey = Observability.storeIntegrityIssueKey(diagnostics);
    const prior = Observability.storeIntegrityState;

    let category: TelemetryCategory | null = null;
    if (state === "failing") {
      if (prior?.lastState !== "failing" || prior.lastIssueKey !== issueKey) {
        category = "store.integrity.failure_detected";
      } else if (now - prior.lastEmittedAt >= Observability.HEARTBEAT_MS) {
        category = "store.integrity.failure_persistent";
      }
    } else if (prior?.lastState === "failing") {
      category = "store.integrity.recovered";
    } else if (!prior?.emittedHealthy) {
      category = "store.integrity.healthy";
    }

    const emittedHealthy =
      (prior?.emittedHealthy ?? false) ||
      category === "store.integrity.healthy" ||
      category === "store.integrity.recovered";

    Observability.storeIntegrityState = {
      lastState: state,
      lastIssueKey: issueKey,
      lastEmittedAt: category ? now : (prior?.lastEmittedAt ?? now),
      emittedHealthy,
    };

    if (!category) {
      return;
    }

    const severity: TelemetrySeverity = state === "failing" ? "error" : "info";
    const message = Observability.storeIntegrityMessage(category, diagnostics);

    const trace = buildDesktopClientVersionTrace();

    Observability.emitTelemetry(severity, category, message, trace, {
      storeIntegrity: diagnostics,
    });
  }

  private static storeIntegrityMessage(
    category: TelemetryCategory,
    diagnostics: StoreIntegrityDiagnostics
  ): string {
    if (category === "store.integrity.recovered") {
      return "SQLite store integrity recovered";
    }
    if (diagnostics.healthy) {
      return "SQLite store integrity healthy";
    }
    const plural = diagnostics.issueCount === 1 ? "" : "s";
    return `SQLite store integrity check failed (${diagnostics.issueCount} issue${plural})`;
  }

  private static storeIntegrityIssueKey(
    diagnostics: StoreIntegrityDiagnostics
  ): string {
    if (diagnostics.healthy) {
      return "healthy";
    }
    const objects = diagnostics.issues
      .map((issue) => `${issue.check}:${issue.category}:${issue.object ?? ""}`)
      .sort()
      .join("|");
    return `${diagnostics.issueCount}|${objects}`;
  }

  static onboardingPopupShown(): void {
    Observability.emitTelemetry(
      "info",
      "onboarding.popup_shown",
      "Onboarding reminder popup shown",
      {}
    );
  }

  static onboardingPopupCtaClicked(): void {
    Observability.emitTelemetry(
      "info",
      "onboarding.popup_cta_clicked",
      "Onboarding reminder popup CTA clicked",
      {}
    );
  }

  static onboardingPopupDismissedSession(): void {
    Observability.emitTelemetry(
      "info",
      "onboarding.popup_dismissed_session",
      "Onboarding reminder popup dismissed for session",
      {}
    );
  }

  static onboardingPopupDismissedPermanent(): void {
    Observability.emitTelemetry(
      "info",
      "onboarding.popup_dismissed_permanent",
      "Onboarding reminder popup dismissed permanently",
      {}
    );
  }

  static onboardingPopupSuppressedAuto(): void {
    Observability.emitTelemetry(
      "info",
      "onboarding.popup_suppressed_auto",
      "Onboarding reminder popup auto-suppressed; web wizard already complete",
      {}
    );
  }

  private static emitTelemetry(
    severity: TelemetrySeverity,
    category: TelemetryCategory,
    message: string,
    trace: TelemetryTraceContext,
    diagnostics?: TelemetryDiagnostics
  ): void {
    Observability.deliverTelemetry({
      severity,
      category,
      message,
      trace,
      diagnostics,
    });
  }

  private static deliverTelemetry(event: TelemetryEventPayload): void {
    const relay = getTelemetryRelaySink();
    if (relay) {
      relay(event);
      return;
    }
    Observability.telemetry?.emit(event);
  }

  private static captureAnalytics(
    event: DesktopAnalyticsEventName,
    properties: Record<string, unknown>
  ): void {
    Observability.analytics?.send({
      event,
      properties: sanitizeAnalyticsProperties({
        ...properties,
        desktop_client_version: getDesktopClientVersion(),
        platform: process.platform,
        ...(Observability.analyticsDeviceId !== null &&
        ONBOARDING_ANALYTICS_EVENT_NAMES.has(event)
          ? { device_id: Observability.analyticsDeviceId }
          : {}),
      }),
      occurredAt: new Date().toISOString(),
    });
  }
}

const ONBOARDING_ANALYTICS_EVENT_NAMES: ReadonlySet<string> = new Set(
  Object.values(OnboardingAnalyticsEvent)
);
