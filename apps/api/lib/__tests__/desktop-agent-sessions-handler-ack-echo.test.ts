import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleDesktopAgentSessionsEvent } from "../desktop-agent-sessions-handler";
import {
  desktopAgentSessionsHandlerContext as baseContext,
  upsertBatchMock,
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

const TWO_SESSION_PAYLOAD = {
  ...validPayload,
  sessionCount: 2,
  sessions: [
    validPayload.sessions[0],
    { ...validPayload.sessions[0], externalSessionId: "sess-2" },
  ],
};

beforeEach(() => {
  mockEmitTelemetryMetric.mockReset();
});

describe("handleDesktopAgentSessionsEvent acceptedSessionIds echo", () => {
  it("goal stage 2: echoes acceptedSessionIds when — and only when — the batch requests them", async () => {
    const upsertBatch = upsertBatchMock(["sess-1"]);

    await expect(
      handleDesktopAgentSessionsEvent(
        { ...validPayload, wantsAcceptedSessionIds: true },
        baseContext,
        {
          upsertBatch,
        }
      )
    ).resolves.toEqual({ accepted: true, acceptedSessionIds: ["sess-1"] });

    await expect(
      handleDesktopAgentSessionsEvent(
        { ...validPayload, wantsAcceptedSessionIds: false },
        baseContext,
        {
          upsertBatch,
        }
      )
    ).resolves.toEqual({ accepted: true });
  });

  it("goal stage 2: a session the batch SENT but the server did not persist is absent from the echo", async () => {
    const upsertBatch = upsertBatchMock(["sess-1"]);

    await expect(
      handleDesktopAgentSessionsEvent(
        { ...TWO_SESSION_PAYLOAD, wantsAcceptedSessionIds: true },
        baseContext,
        {
          upsertBatch,
        }
      )
    ).resolves.toEqual({ accepted: true, acceptedSessionIds: ["sess-1"] });

    expect(
      upsertBatch.mock.calls[0]?.[1]?.sessions.map(
        (session: { externalSessionId: string }) => session.externalSessionId
      )
    ).toEqual(["sess-1", "sess-2"]);
  });
});
