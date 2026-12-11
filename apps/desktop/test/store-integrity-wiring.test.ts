import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { createWiredStoreIntegrityProbe } from "../src/main/database/store-integrity-wiring.js";
import type { StoreIntegrityDiagnostics } from "../src/main/telemetry/telemetry-protocol.js";

const readerServingEveryCheck = {
  runStoreIntegrityCheck: () =>
    Promise.resolve({
      quickRows: [{ quick_check: "ok" }] as Record<string, unknown>[],
      indexRows: [] as { name: string }[],
    }),
  runTokenParityCheck: () =>
    Promise.resolve({
      usageInput: 0,
      usageOutput: 0,
      usageCacheRead: 0,
      usageCacheWrite: 0,
      eventsInput: 0,
      eventsOutput: 0,
      eventsCacheRead: 0,
      eventsCacheWrite: 0,
      divergentSessionCount: 0,
    }),
  runInvocationTelemetryIntegrityCheck: () =>
    Promise.resolve({
      outOfRangeTokenRows: 0,
      outOfRangeCostRows: 0,
      nonSubagentUsageRows: 0,
      invalidLineRows: 0,
    }),
  runForeignKeyIntegrityCheck: () =>
    Promise.resolve({
      violationTotal: 0,
      violationTables: [],
      orphanEventAgentRows: 0,
    }),
  runInvocationSyncOutboxIntegrityCheck: () =>
    Promise.resolve({ unreadableCreatedAtRows: 0 }),
  readStorageExhaustionHealth: () =>
    Promise.resolve({ failures: 0, lastReason: null, active: false }),
  runSessionMetadataIntegrityCheck: () => Promise.resolve({ malformedRows: 0 }),
};

describe("createWiredStoreIntegrityProbe registers every schema-aware check", () => {
  test("every remaining optional check reaches checksRun through the production wiring", async () => {
    const probe = createWiredStoreIntegrityProbe({
      agentDatabase: readerServingEveryCheck,
      emit: (_: StoreIntegrityDiagnostics) => {},
      getIngestProgress: () => ({ preparing: false, total: 0, processed: 0 }),
      log: () => {},
    });

    const diag = await probe.runOnce();

    assert.ok(diag.checksRun.includes("token_parity"));
    assert.ok(diag.checksRun.includes("invocation_telemetry"));
    assert.ok(diag.checksRun.includes("foreign_key_check"));
    assert.ok(diag.checksRun.includes("invocation_sync_outbox"));
    assert.ok(diag.checksRun.includes("storage_exhaustion"));
    assert.ok(diag.checksRun.includes("session_metadata"));
  });
});
