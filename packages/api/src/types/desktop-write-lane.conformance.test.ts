import { describe, expect, it } from "vitest";
import { AgentComponentInvocationSyncRejectReason } from "./agent-component-invocation";
import { DesktopAgentSessionsSyncErrorCode } from "./agent-session";
import { DESKTOP_SYNC_ACK_REASON_COMPUTE_TARGET_ID_INVALID } from "./desktop-sync-ack-detail";
import {
  DesktopAgentComponentInvocationSyncRestErrorCode,
  DesktopAnalyticsRestErrorCode,
  DesktopComponentsSyncRestErrorCode,
  DesktopWriteLaneRejectReason,
  DesktopWriteLaneRestErrorCode,
} from "./desktop-write-lane";

const ROUTE_VOCABULARIES: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  "agent-sessions/sync": DesktopAgentSessionsSyncErrorCode,
  "agent-sessions/invocations/sync (ack reason)":
    AgentComponentInvocationSyncRejectReason,
  "agent-sessions/invocations/sync (403 code)":
    DesktopAgentComponentInvocationSyncRestErrorCode,
  analytics: DesktopAnalyticsRestErrorCode,
  "components/sync": DesktopComponentsSyncRestErrorCode,
  telemetry: DesktopWriteLaneRestErrorCode,
};

const EXPECTED_WIRE_VALUES: Record<
  keyof typeof DesktopWriteLaneRejectReason,
  string
> = {
  AnalyticsUnavailable: "analytics_unavailable",
  CaptureFailed: "capture_failed",
  FeatureDisabled: "feature_disabled",
  GenerationConflict: "generation_conflict",
  IngestionFailed: "ingestion_failed",
  InternalError: "internal_error",
  PartConflict: "part_conflict",
  ProtocolUnsupported: "protocol_unsupported",
  RateLimited: "rate_limited",
  SchemaVersionUnsupported: "schema_version_unsupported",
  SessionMissing: "session_missing",
  TargetNotOwned: "target_not_owned",
  ValidationFailed: "validation_failed",
};

describe("desktop write-lane rejection vocabulary", () => {
  it("initializes the agent-session codes from the canonical set", () => {
    expect({ ...DesktopAgentSessionsSyncErrorCode }).toEqual({
      FeatureDisabled: DesktopWriteLaneRejectReason.FeatureDisabled,
      IngestionFailed: DesktopWriteLaneRejectReason.IngestionFailed,
      InternalError: DesktopWriteLaneRejectReason.InternalError,
      RateLimited: DesktopWriteLaneRejectReason.RateLimited,
      TargetNotOwned: DesktopWriteLaneRejectReason.TargetNotOwned,
      ValidationFailed: DesktopWriteLaneRejectReason.ValidationFailed,
    });
  });

  it("initializes the invocation reasons from the canonical set", () => {
    expect({ ...AgentComponentInvocationSyncRejectReason }).toEqual({
      GenerationConflict: DesktopWriteLaneRejectReason.GenerationConflict,
      IngestionFailed: DesktopWriteLaneRejectReason.IngestionFailed,
      PartConflict: DesktopWriteLaneRejectReason.PartConflict,
      ProtocolUnsupported: DesktopWriteLaneRejectReason.ProtocolUnsupported,
      RateLimited: DesktopWriteLaneRejectReason.RateLimited,
      SessionMissing: DesktopWriteLaneRejectReason.SessionMissing,
      ValidationFailed: DesktopWriteLaneRejectReason.ValidationFailed,
    });
  });

  it("pins every canonical member to the wire string it has always sent", () => {
    expect({ ...DesktopWriteLaneRejectReason }).toEqual(EXPECTED_WIRE_VALUES);
  });

  it("carries every route's codes, so no route speaks a private reason", () => {
    const canonical = new Set<string>(
      Object.values(DesktopWriteLaneRejectReason)
    );

    for (const [route, vocabulary] of Object.entries(ROUTE_VOCABULARIES)) {
      for (const code of Object.values(vocabulary)) {
        expect(
          canonical.has(code),
          `${route} can send "${code}", which is not a DesktopWriteLaneRejectReason`
        ).toBe(true);
      }
    }
  });

  it("carries no reason no route can send", () => {
    const emitted = new Set<string>(
      Object.values(ROUTE_VOCABULARIES).flatMap((vocabulary) =>
        Object.values(vocabulary)
      )
    );

    for (const reason of Object.values(DesktopWriteLaneRejectReason)) {
      expect(
        emitted.has(reason),
        `"${reason}" is canonical but no desktop write-lane route emits it`
      ).toBe(true);
    }
  });

  it("keeps the details.reason carrier outside the code vocabulary", () => {
    expect(DESKTOP_SYNC_ACK_REASON_COMPUTE_TARGET_ID_INVALID).toBe(
      "compute_target_id_invalid"
    );
    expect(
      new Set<string>(Object.values(DesktopWriteLaneRejectReason)).has(
        DESKTOP_SYNC_ACK_REASON_COMPUTE_TARGET_ID_INVALID
      )
    ).toBe(false);
  });
});
