import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: vi.fn(),
}));

import { resolvePendingChunkAckContractPatch } from "./pending-chunk-ack-contract";
import { resolveSessionSliceGate } from "./session-slice-gating";
import { resolveCreateArmChunkColumns } from "./upsert-arm-detail";

const ROW_LEVEL = "row_level";
const WHOLE_BATCH = "whole_batch";

const STAGING_PATCH = {
  pendingChunkRevision: 5,
  pendingChunkTotal: 3,
  pendingChunkReceived: 1,
} as const;

describe("resolvePendingChunkAckContractPatch", () => {
  it("stamps the row-level band when the producer asked for the echo", () => {
    expect(resolvePendingChunkAckContractPatch(STAGING_PATCH, true)).toEqual({
      pendingChunkAckContract: ROW_LEVEL,
    });
  });

  it("stamps the whole-batch band when it did not", () => {
    expect(resolvePendingChunkAckContractPatch(STAGING_PATCH, false)).toEqual({
      pendingChunkAckContract: WHOLE_BATCH,
    });
  });

  it("clears the band with the marker a committing apply clears", () => {
    const committing = {
      pendingChunkRevision: null,
      pendingChunkTotal: null,
      pendingChunkReceived: null,
    };

    expect(resolvePendingChunkAckContractPatch(committing, true)).toEqual({
      pendingChunkAckContract: null,
    });
    expect(resolvePendingChunkAckContractPatch(committing, false)).toEqual({
      pendingChunkAckContract: null,
    });
  });

  it("leaves the band alone for an interior chunk that only advances the count", () => {
    expect(
      resolvePendingChunkAckContractPatch({ pendingChunkReceived: 2 }, false)
    ).toEqual({});
    expect(
      resolvePendingChunkAckContractPatch({ pendingChunkReceived: 2 }, true)
    ).toEqual({});
  });

  it("leaves the band alone for a foreign payload that writes no marker at all", () => {
    expect(resolvePendingChunkAckContractPatch({}, true)).toEqual({});
  });
});

describe("the gate's staged marker", () => {
  it("carries the producer band chunk 0 arrived on", () => {
    const rowLevel = resolveGate({ rowLevelAck: true });
    const wholeBatch = resolveGate({ rowLevelAck: false });

    expect(rowLevel.gate?.pendingChunkPatch).toEqual({
      ...STAGING_PATCH,
      pendingChunkAckContract: ROW_LEVEL,
    });
    expect(wholeBatch.gate?.pendingChunkPatch).toEqual({
      ...STAGING_PATCH,
      pendingChunkAckContract: WHOLE_BATCH,
    });
  });
});

describe("the ISS-8604 create arm", () => {
  it("names the band on a marker the shared gate refused", () => {
    const columns = resolveCreateArmChunkColumns({
      incomingRevision: STAGING_PATCH.pendingChunkRevision,
      rowLevelAck: true,
      session: buildChunkZeroSession(),
    });

    expect(columns.pendingChunkRevision).toBe(
      STAGING_PATCH.pendingChunkRevision
    );
    expect(columns.pendingChunkAckContract).toBe(ROW_LEVEL);
  });

  it("names the other band from the same arm", () => {
    const columns = resolveCreateArmChunkColumns({
      incomingRevision: STAGING_PATCH.pendingChunkRevision,
      rowLevelAck: false,
      session: buildChunkZeroSession(),
    });

    expect(columns.pendingChunkAckContract).toBe(WHOLE_BATCH);
  });

  it("names a NULL band when it stages no marker at all", () => {
    const columns = resolveCreateArmChunkColumns({
      incomingRevision: STAGING_PATCH.pendingChunkRevision,
      rowLevelAck: true,
      session: { ...buildChunkZeroSession(), chunk: undefined },
    });

    expect(columns.pendingChunkRevision).toBeNull();
    expect(columns.pendingChunkAckContract).toBeNull();
  });
});

function resolveGate(params: { rowLevelAck: boolean }) {
  return resolveSessionSliceGate({
    computeTargetId: "target-1",
    effectiveDataRevision: STAGING_PATCH.pendingChunkRevision,
    existing: null,
    organizationId: "org-1",
    rowLevelAck: params.rowLevelAck,
    session: buildChunkZeroSession(),
    syncTimestamp: new Date("2026-07-10T12:00:00.000Z"),
  });
}

function buildChunkZeroSession(): SyncedAgentSession {
  return {
    externalSessionId: "sess-1",
    status: "active",
    harness: "claude",
    startedAt: "2026-07-10T10:00:00.000Z",
    updatedAt: "2026-07-10T11:00:00.000Z",
    dataRevision: STAGING_PATCH.pendingChunkRevision,
    chunk: { index: 0, total: STAGING_PATCH.pendingChunkTotal },
    agents: [],
    events: [],
    tokenUsageByModel: [],
  } as SyncedAgentSession;
}
