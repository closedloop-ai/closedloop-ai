import assert from "node:assert/strict";
import { DESKTOP_ANALYTICS_STRING_MAX_LENGTH } from "@repo/api/src/types/desktop-analytics";
import { OnboardingAnalyticsEvent } from "@repo/api/src/types/onboarding-analytics";
import { afterEach, describe, test, vi } from "vitest";
import type { DesktopAnalyticsEvent } from "../src/main/cloud/cloud-protocol.js";
import { Observability } from "../src/main/telemetry/observability.js";
import { OBSERVABILITY_SHUTDOWN_DEADLINE_MS } from "../src/main/telemetry/shutdown-deadline.js";
import type { TelemetryCategory } from "../src/main/telemetry/telemetry-protocol.js";
import type { EnrichedTelemetryEvent } from "../src/main/telemetry/telemetry-service.js";
import { validateOutboundUrlForSurface } from "../src/server/outbound-url-policy.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

type AnalyticsEvent = Omit<
  DesktopAnalyticsEvent,
  "protocolVersion" | "messageId" | "timestamp"
>;

const _desktopPopUnavailableCategoryCheck: TelemetryCategory =
  "desktop_pop.unavailable";
const _outboundNetworkDecisionCategoryCheck: TelemetryCategory =
  "desktop.outbound_network_decision";
afterEach(async () => {
  await Observability.shutdown();
  Observability.reset();
  vi.restoreAllMocks();
});

describe("Observability", () => {
  test("product analytics events use the socket transport with common desktop properties", () => {
    const analyticsEvents: AnalyticsEvent[] = [];
    Observability.init({
      telemetrySend: () => {},
      analytics: {
        send: (event) => analyticsEvents.push(event),
        flush: async () => {},
      },
      desktopClientVersion: "0.15.3",
    });

    Observability.setTargetId("target-123");
    Observability.desktopPopUnavailable("session_sync", "no_key");

    assert.equal(analyticsEvents.length, 1);
    assert.equal(analyticsEvents[0].event, "desktop_pop_unavailable");
    assert.equal(analyticsEvents[0].properties?.surface, "session_sync");
    assert.equal(analyticsEvents[0].properties?.reason, "no_key");
    assert.equal(
      analyticsEvents[0].properties?.desktop_client_version,
      "0.15.3"
    );
    assert.equal(analyticsEvents[0].properties?.platform, process.platform);
    assert.equal(
      "compute_target_id" in (analyticsEvents[0].properties ?? {}),
      false
    );
    assert.equal(
      "organization_id" in (analyticsEvents[0].properties ?? {}),
      false
    );
  });

  test("connection lifecycle emits telemetry and server-relayed analytics", () => {
    const telemetryEvents: EnrichedTelemetryEvent[] = [];
    const analyticsEvents: AnalyticsEvent[] = [];
    Observability.init({
      telemetrySend: (event) => telemetryEvents.push(event),
      analytics: {
        send: (event) => analyticsEvents.push(event),
        flush: async () => {},
      },
      desktopClientVersion: "0.15.3",
    });

    Observability.connectionEstablished("target-1", "production");
    Observability.connectionDegraded("temporary relay error");
    Observability.connectionLost();

    assert.deepEqual(
      telemetryEvents.map((event) => event.category),
      ["connection.established", "connection.degraded", "connection.lost"]
    );
    assert.deepEqual(
      analyticsEvents.map((event) => event.event),
      [
        "desktop_connection_established",
        "desktop_connection_degraded",
        "desktop_connection_lost",
      ]
    );
    assert.equal(analyticsEvents[0].properties?.environment, "production");
    assert.deepEqual(analyticsEvents[0].properties, {
      environment: "production",
      desktop_client_version: "0.15.3",
      platform: process.platform,
    });
  });

  test("stamps device_id on the onboarding family only (ISS-10502, #7748 review)", () => {
    const analyticsEvents: AnalyticsEvent[] = [];
    Observability.init({
      telemetrySend: () => {},
      analytics: {
        send: (event) => analyticsEvents.push(event),
        flush: async () => {},
      },
      desktopClientVersion: "0.15.3",
      deviceId: "node-uuid-1",
    });

    Observability.rendererSurfaceAnalytics(
      OnboardingAnalyticsEvent.FlowCompleted,
      { flow_id: "flow-1" }
    );
    Observability.connectionDegraded("temporary relay error");

    assert.equal(analyticsEvents.length, 2);
    assert.equal(analyticsEvents[0].properties?.device_id, "node-uuid-1");
    assert.equal("device_id" in (analyticsEvents[1].properties ?? {}), false);
  });

  test("omits device_id entirely when init supplies none", () => {
    const analyticsEvents: AnalyticsEvent[] = [];
    Observability.init({
      telemetrySend: () => {},
      analytics: {
        send: (event) => analyticsEvents.push(event),
        flush: async () => {},
      },
      desktopClientVersion: "0.15.3",
    });

    Observability.rendererSurfaceAnalytics(
      OnboardingAnalyticsEvent.FlowCompleted,
      { flow_id: "flow-1" }
    );

    assert.equal(analyticsEvents.length, 1);
    assert.equal("device_id" in (analyticsEvents[0].properties ?? {}), false);
  });

  test("over-long analytics string properties are truncated to the cloud cap instead of dropping the event", () => {
    const analyticsEvents: AnalyticsEvent[] = [];
    Observability.init({
      telemetrySend: () => {},
      analytics: {
        send: (event) => analyticsEvents.push(event),
        flush: async () => {},
      },
      desktopClientVersion: "0.15.3",
    });

    const overLongError = "x".repeat(DESKTOP_ANALYTICS_STRING_MAX_LENGTH + 500);
    Observability.connectionDegraded(overLongError);

    assert.equal(analyticsEvents.length, 1);
    const errorProperty = analyticsEvents[0].properties?.error;
    assert.equal(typeof errorProperty, "string");
    assert.equal(
      (errorProperty as string).length,
      DESKTOP_ANALYTICS_STRING_MAX_LENGTH
    );
    assert.equal(
      errorProperty,
      overLongError.slice(0, DESKTOP_ANALYTICS_STRING_MAX_LENGTH)
    );
  });

  test("non-finite analytics number properties are coerced to null instead of dropping the event", () => {
    const analyticsEvents: AnalyticsEvent[] = [];
    Observability.init({
      telemetrySend: () => {},
      analytics: {
        send: (event) => analyticsEvents.push(event),
        flush: async () => {},
      },
      desktopClientVersion: "0.15.3",
    });

    Observability.rendererSurfaceAnalytics(
      OnboardingAnalyticsEvent.FlowCompleted,
      { flow_id: "flow-1", step_count: Number.NaN }
    );

    assert.equal(analyticsEvents.length, 1);
    assert.equal(analyticsEvents[0].properties?.step_count, null);
    assert.equal(analyticsEvents[0].properties?.flow_id, "flow-1");
  });

  test("shutdown flushes the analytics transport with a bounded timeout", async () => {
    const flushCalls: Array<{ timeoutMs: number }> = [];
    Observability.init({
      telemetrySend: () => {},
      analytics: {
        send: () => {},
        flush: async (options) => {
          flushCalls.push(options);
        },
      },
    });

    await Observability.shutdown();

    assert.deepEqual(flushCalls, [{ timeoutMs: 1500 }]);
  });

  test("no-op initialization remains safe", () => {
    Observability.initNoOp();

    assert.doesNotThrow(() =>
      Observability.connectionEstablished("target-1", "production")
    );
    assert.doesNotThrow(() =>
      Observability.connectionDegraded("temporary relay error")
    );
    assert.doesNotThrow(() => Observability.connectionLost());
  });

  test("outbound network decisions emit descriptor-only telemetry", () => {
    const telemetryEvents: EnrichedTelemetryEvent[] = [];
    const signedUrl =
      "https://bucket.s3.us-east-1.amazonaws.com/users/123/report.txt" +
      "?X-Amz-Credential=AKIASECRET&X-Amz-Signature=signature-secret";
    const decision = validateOutboundUrlForSurface(
      "loop_attachment_download",
      signedUrl
    );
    Observability.init({
      telemetrySend: (event) => telemetryEvents.push(event),
    });

    Observability.outboundNetworkDecision(decision.diagnostics);

    assert.equal(telemetryEvents.length, 1);
    assert.equal(
      telemetryEvents[0].category,
      "desktop.outbound_network_decision"
    );
    assert.equal(telemetryEvents[0].severity, "info");
    assert.deepEqual(
      telemetryEvents[0].diagnostics?.outboundNetwork,
      decision.diagnostics
    );

    const serialized = JSON.stringify(telemetryEvents[0]);
    assert.equal(serialized.includes("users/123"), false);
    assert.equal(serialized.includes("report.txt"), false);
    assert.equal(serialized.includes("X-Amz-Credential"), false);
    assert.equal(serialized.includes("X-Amz-Signature"), false);
    assert.equal(serialized.includes("AKIASECRET"), false);
    assert.equal(serialized.includes("signature-secret"), false);
    assert.equal(serialized.includes("Authorization"), false);
  });

  test("telemetry emitter facade forwards events", () => {
    const telemetryEvents: EnrichedTelemetryEvent[] = [];
    Observability.init({
      telemetrySend: (event) => telemetryEvents.push(event),
    });

    Observability.getTelemetryEmitter().emit({
      severity: "info",
      category: "connection.degraded",
      message: "Connection degraded",
      trace: { commandId: "cmd-1", operationId: "git_action" },
      diagnostics: { exitCode: 3 },
    });

    assert.equal(telemetryEvents.length, 1);
    assert.equal(telemetryEvents[0].category, "connection.degraded");
    assert.equal(telemetryEvents[0].message, "Connection degraded");
    assert.equal(telemetryEvents[0].trace?.commandId, "cmd-1");
    assert.equal(telemetryEvents[0].diagnostics?.exitCode, 3);
  });

  test("telemetry facade emission never throws", () => {
    Observability.init({
      telemetrySend: () => {
        throw new Error("transport unavailable");
      },
    });

    assert.doesNotThrow(() => {
      Observability.connectionDegraded("temporary relay error");
    });
  });

  test("tokenCostPricingMiss emits a warn event with typed diagnostics", () => {
    const telemetryEvents: EnrichedTelemetryEvent[] = [];
    Observability.init({
      telemetrySend: (event) => telemetryEvents.push(event),
      desktopClientVersion: "0.16.67-test",
    });

    Observability.tokenCostPricingMiss({
      model: "some-new-model-v1",
      surface: "synced_session",
      sessionId: "sess-1",
      resolveReason: () => "unknown_model",
    });

    assert.equal(telemetryEvents.length, 1);
    assert.equal(telemetryEvents[0].category, "token_cost.pricing_miss");
    assert.equal(telemetryEvents[0].severity, "warn");
    assert.equal(
      telemetryEvents[0].trace?.desktopClientVersion,
      "0.16.67-test"
    );
    assert.deepEqual(telemetryEvents[0].diagnostics?.tokenCostPricingMiss, {
      model: "some-new-model-v1",
      reason: "unknown_model",
      surface: "synced_session",
      sessionId: "sess-1",
    });
  });

  test("tokenCostPricingMiss omits desktop version when unavailable", () => {
    const telemetryEvents: EnrichedTelemetryEvent[] = [];
    Observability.init({
      telemetrySend: (event) => telemetryEvents.push(event),
    });

    Observability.tokenCostPricingMiss({
      model: "some-new-model-v2",
      surface: "synced_session",
      resolveReason: () => "unknown_model",
    });

    assert.equal(telemetryEvents.length, 1);
    assert.equal(
      "desktopClientVersion" in (telemetryEvents[0].trace ?? {}),
      false
    );
  });

  test("tokenCostPricingMiss deduplicates per distinct model and defers reason resolution", () => {
    const telemetryEvents: EnrichedTelemetryEvent[] = [];
    Observability.init({
      telemetrySend: (event) => telemetryEvents.push(event),
    });

    let reasonResolves = 0;
    const emit = (model: string) =>
      Observability.tokenCostPricingMiss({
        model,
        surface: "branch_projection",
        resolveReason: () => {
          reasonResolves += 1;
          return "no_match";
        },
      });

    emit("model-a");
    emit("model-a");
    emit("model-b");

    assert.equal(telemetryEvents.length, 2);
    assert.equal(reasonResolves, 2);
    assert.deepEqual(
      telemetryEvents.map(
        (event) => event.diagnostics?.tokenCostPricingMiss?.model
      ),
      ["model-a", "model-b"]
    );
  });
});

describe("Observability.shutdown deadline (ISS-4585)", () => {
  test("a never-resolving telemetry flush does not wedge shutdown", async () => {
    nodeTestTimers.enable(["setTimeout"]);
    try {
      let flushStarted = false;
      Observability.init({
        telemetrySend: () => {},
        telemetryFlush: () => {
          flushStarted = true;
          return new Promise<void>(() => {});
        },
      });

      const shutdownPromise = Observability.shutdown();
      await Promise.resolve();
      nodeTestTimers.tick(OBSERVABILITY_SHUTDOWN_DEADLINE_MS);

      await shutdownPromise;
      assert.equal(flushStarted, true);
    } finally {
      Observability.reset();
      nodeTestTimers.reset();
    }
  });

  test("a fast flush resolves shutdown without waiting on the deadline", async () => {
    let flushed = false;
    Observability.init({
      telemetrySend: () => {},
      telemetryFlush: () => {
        flushed = true;
        return Promise.resolve();
      },
    });

    await Observability.shutdown();
    assert.equal(flushed, true);
  });
});
