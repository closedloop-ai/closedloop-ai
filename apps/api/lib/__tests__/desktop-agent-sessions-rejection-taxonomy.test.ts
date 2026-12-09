import { DesktopAgentSessionsAckReason } from "@repo/api/src/types/agent-session";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  SessionTimestampField,
  SessionTimestampOutOfRangeError,
  TokenEventTransportIdentityCollisionError,
} from "../desktop-agent-sessions-errors";
import { handleDesktopAgentSessionsEvent } from "../desktop-agent-sessions-handler";
import {
  desktopAgentSessionsHandlerContext as baseContext,
  validationFailedAck,
  validDesktopAgentSessionsPayload as validPayload,
} from "./desktop-agent-sessions-handler-fixtures";

const { mockEmitTelemetryMetric, mockLog } = vi.hoisted(() => ({
  mockEmitTelemetryMetric: vi.fn(),
  mockLog: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@repo/observability/log", () => ({
  log: mockLog,
}));

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mockEmitTelemetryMetric,
}));

beforeEach(() => {
  mockEmitTelemetryMetric.mockReset();
  mockLog.debug.mockReset();
  mockLog.info.mockReset();
  mockLog.warn.mockReset();
  mockLog.error.mockReset();
});

describe("handleDesktopAgentSessionsEvent — rejection taxonomy", () => {
  it("returns ingestion_failed for ingestion failures", async () => {
    await expect(
      handleDesktopAgentSessionsEvent(validPayload, baseContext, {
        upsertBatch: () => Promise.reject(new Error("db down")),
      })
    ).resolves.toEqual({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.IngestionFailed,
    });
    expect(mockEmitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: "agent_sessions.sync.failed",
        reason: DesktopAgentSessionsAckReason.IngestionFailed,
      })
    );
  });

  it("returns validation_failed for a deterministic token transport collision", async () => {
    await expect(
      handleDesktopAgentSessionsEvent(validPayload, baseContext, {
        upsertBatch: () =>
          Promise.reject(new TokenEventTransportIdentityCollisionError()),
      })
    ).resolves.toEqual(validationFailedAck());

    expect(mockEmitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: "agent_sessions.sync.failed",
        reason: DesktopAgentSessionsAckReason.ValidationFailed,
      })
    );
    expect(mockLog.error).not.toHaveBeenCalled();
  });

  it("ISS-8735: an out-of-range session timestamp stays ingestion_failed", async () => {
    await expect(
      handleDesktopAgentSessionsEvent(validPayload, baseContext, {
        upsertBatch: () =>
          Promise.reject(
            new SessionTimestampOutOfRangeError(
              SessionTimestampField.StartedAt,
              "-100000-01-01T00:00:00.000Z"
            )
          ),
      })
    ).resolves.toEqual({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.IngestionFailed,
    });
  });

  it("ISS-7768: an unrecognized failure still degrades to ingestion_failed", async () => {
    await expect(
      handleDesktopAgentSessionsEvent(validPayload, baseContext, {
        upsertBatch: () => Promise.reject(new Error("some unmapped failure")),
      })
    ).resolves.toEqual({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.IngestionFailed,
    });
  });
});
