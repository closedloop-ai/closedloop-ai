import type { RequestCompletedSpanAttribution } from "@repo/observability/telemetry/request-completed";
import { buildRequestCompletedContractAttributes } from "@repo/observability/telemetry/request-completed";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DesktopAgentSessionsRateLimiter,
  handleDesktopAgentSessionsEvent,
} from "../desktop-agent-sessions-handler";
import { DesktopAgentSessionsAckReason } from "../desktop-agent-sessions-schema";
import {
  getRequestSpanAttribution,
  runWithRequestSpanAttribution,
} from "../observability/request-span-attribution";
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

const SENT_BATCH_ID = "3f2a91c4-7d5e-4b18-9a03-6e8c1d47b2f5";

const SYNC_BATCH_ID_ATTRIBUTE = "sync.batch_id";

beforeEach(() => {
  mockEmitTelemetryMetric.mockReset();
  mockLog.error.mockReset();
});

describe("handleDesktopAgentSessionsEvent sync batch attribution", () => {
  it("carries the sent batch id onto the accepted request's attribution", async () => {
    const { ack, attribution } = await handleWithAttribution({
      ...validPayload,
      batchId: SENT_BATCH_ID,
    });

    expect(ack).toEqual({ accepted: true });
    expect(attribution).toEqual({ syncBatchId: SENT_BATCH_ID });
  });

  it("carries the batch id when the ingest throws and the ack is a 500", async () => {
    const { ack, attribution } = await handleWithAttribution(
      { ...validPayload, batchId: SENT_BATCH_ID },
      {
        upsertBatch: vi.fn().mockRejectedValue(new Error("db down")),
      }
    );

    expect(ack).toEqual({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.IngestionFailed,
    });
    expect(attribution).toEqual({ syncBatchId: SENT_BATCH_ID });
  });

  it("carries the batch id when the limiter refuses the request", async () => {
    const rateLimiter = new DesktopAgentSessionsRateLimiter({
      maxRequests: 1,
    });
    await handleWithAttribution(
      { ...validPayload, batchId: SENT_BATCH_ID },
      { now: () => 0, rateLimiter }
    );

    const { ack, attribution } = await handleWithAttribution(
      { ...validPayload, batchId: SENT_BATCH_ID },
      { now: () => 0, rateLimiter }
    );

    expect(ack).toEqual({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.RateLimited,
    });
    expect(attribution).toEqual({ syncBatchId: SENT_BATCH_ID });
  });

  it("records nothing when the limiter refuses a request whose batch id is not a uuid", async () => {
    const rateLimiter = new DesktopAgentSessionsRateLimiter({
      maxRequests: 1,
    });
    await handleWithAttribution(
      { ...validPayload, batchId: SENT_BATCH_ID },
      { now: () => 0, rateLimiter }
    );

    const { ack, attribution } = await handleWithAttribution(
      { ...validPayload, batchId: "batch-1" },
      { now: () => 0, rateLimiter }
    );

    expect(ack).toEqual({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.RateLimited,
    });
    expect(attribution).toEqual({});
  });

  it("carries the batch id when the payload fails validation elsewhere", async () => {
    const { ack, attribution } = await handleWithAttribution({
      ...validPayload,
      batchId: SENT_BATCH_ID,
      sessionCount: 99,
    });

    expect(ack).toMatchObject({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.ValidationFailed,
    });
    expect(attribution).toEqual({ syncBatchId: SENT_BATCH_ID });
  });

  it.each([
    ["a payload with no batch id at all", { batchId: undefined }],
    ["a batch id that is not a uuid", { batchId: "batch-1" }],
    ["a batch id carrying prose", { batchId: "org 1 / sync attempt" }],
  ])("records nothing for %s", async (_name, override) => {
    const { ack, attribution } = await handleWithAttribution({
      ...validPayload,
      ...override,
    });

    expect(ack).toMatchObject({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.ValidationFailed,
    });
    expect(attribution).toEqual({});
  });

  it.each([
    ["a body that is not an object", "not-a-body"],
    ["a null body", null],
    ["an array body", [{ batchId: SENT_BATCH_ID }]],
  ])("records nothing and does not throw for %s", async (_name, body) => {
    const { ack, attribution } = await handleWithAttribution(body);

    expect(ack).toMatchObject({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.ValidationFailed,
    });
    expect(attribution).toEqual({});
  });

  it("accepts the batch unchanged outside a request attribution scope", async () => {
    await expect(
      handleDesktopAgentSessionsEvent(
        { ...validPayload, batchId: SENT_BATCH_ID },
        baseContext,
        { upsertBatch: upsertBatchMock() }
      )
    ).resolves.toEqual({ accepted: true });
    expect(getRequestSpanAttribution()).toBeUndefined();
  });

  it("projects the recorded id onto the emitted sync.batch_id attribute", async () => {
    const { attribution } = await handleWithAttribution({
      ...validPayload,
      batchId: SENT_BATCH_ID,
    });

    const attributes = buildRequestCompletedContractAttributes({
      requestUrl: "https://api.example.test/desktop/agent-sessions/sync",
      method: "POST",
      statusCode: 500,
      durationMs: 12,
      attribution,
    });

    expect(attributes).toEqual({
      "http.request.method": "POST",
      "http.response.status_code": 500,
      "url.path": "/desktop/agent-sessions/sync",
      duration_ms: 12,
      [SYNC_BATCH_ID_ATTRIBUTE]: SENT_BATCH_ID,
      "telemetry.schema_name": "span",
    });
  });
});

async function handleWithAttribution(
  payload: unknown,
  deps: Parameters<typeof handleDesktopAgentSessionsEvent>[2] = {}
) {
  let attribution: RequestCompletedSpanAttribution | undefined;
  const ack = await runWithRequestSpanAttribution(async () => {
    const result = await handleDesktopAgentSessionsEvent(payload, baseContext, {
      upsertBatch: upsertBatchMock(),
      ...deps,
    });
    attribution = getRequestSpanAttribution();
    return result;
  });
  return { ack, attribution };
}
