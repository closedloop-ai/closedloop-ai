import assert from "node:assert/strict";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import {
  AgentSessionSyncMode,
  MAX_SYNCED_COMPONENT_USAGE,
  type SyncedComponentUsage,
} from "@repo/api/src/types/agent-session";
import { afterEach, describe, test } from "vitest";
import { prepareCandidatePayloadsIsolated } from "../src/main/agent-sync/agent-session-payload-preparation.js";
import {
  type AcceptedAckDeps,
  type AcceptedAckInput,
  processAcceptedAck,
} from "../src/main/agent-sync/agent-session-sync-accepted-ack.js";
import { identitySyncPayloadSizer } from "../src/main/agent-sync/agent-session-sync-compression.js";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  type SyncedAgentSession,
} from "../src/main/agent-sync/agent-session-sync-contract.js";
import {
  type PreparedAgentSessionPayload,
  prepareAgentSessionPayload,
} from "../src/main/agent-sync/agent-session-sync-payload.js";
import {
  accumulatePreparedPayloads,
  type PendingChunkTransition,
  type PreparedPayloadAccumulator,
  resolvePendingChunkTransition,
} from "../src/main/agent-sync/agent-session-sync-pending-chunks.js";
import { reportCollectorRecordsDropped } from "../src/main/telemetry/collector-records-dropped-telemetry.js";
import { Observability } from "../src/main/telemetry/observability.js";
import { CollectorRecordsDroppedReason } from "../src/main/telemetry/telemetry-protocol.js";

const EXPECTED_DROP_REASON = "component_usage_payload_budget";
const EXPECTED_DROP_CATEGORY = "collector.records_dropped";

const ROWS_HELD_LOCALLY = /remain in the local store/;

const GONE_EVERYWHERE_CLAIM = /does not exist locally/;
const GONE_EVERYWHERE_SENTENCE = /does not exist locally or upstream/;

const ROOMY_MAX_BYTES = 8 * 1024 * 1024;

const FOLD_BRANCH_ROWS = 300;

const FOLD_UNIT_ROWS = 600;

const FOLD_UNIT_WIRE_GROUPS = 2;

function buildUsage(
  componentKey: string,
  gitBranch: string | null = null,
  componentKind: SyncedComponentUsage["componentKind"] = "tool"
): SyncedComponentUsage {
  return {
    componentKind,
    componentKey,
    externalComponentId: null,
    harness: "claude",
    invocations: 1,
    errorCount: 0,
    firstInvokedAt: "2026-06-10T10:00:00.000Z",
    lastInvokedAt: "2026-06-10T10:30:00.000Z",
    gitBranch,
    componentVersionHash: null,
  };
}

function buildSession(
  components: SyncedComponentUsage[] | undefined,
  externalSessionId = "sess-unsendable-unit"
): SyncedAgentSession {
  return {
    externalSessionId,
    name: "Component usage session",
    status: "active",
    harness: "claude",
    cwd: "/tmp/wt",
    model: "claude-opus-4",
    startedAt: "2026-06-10T10:00:00.000Z",
    updatedAt: "2026-06-10T11:00:00.000Z",
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...(components ? { components } : {}),
  };
}

function buildFusedUnsendableUnit(): SyncedComponentUsage[] {
  return [
    ...Array.from({ length: FOLD_BRANCH_ROWS }, (_, i) =>
      buildUsage("/deploy", `feat/cmd-${i}`, AgentComponentKind.Command)
    ),
    ...Array.from({ length: FOLD_BRANCH_ROWS }, (_, i) =>
      buildUsage("deploy", `feat/skill-${i}`, AgentComponentKind.Skill)
    ),
  ];
}

function buildSendableGroups(count: number): SyncedComponentUsage[] {
  return Array.from({ length: count }, (_, i) =>
    buildUsage(`tool-${String(i).padStart(4, "0")}`)
  );
}

function buildBudgetFillingEvents(count: number): SyncedAgentSession["events"] {
  return Array.from({ length: count }, (_, index) => ({
    externalEventId: `evt-${index}-${"p".repeat(70_000)}`,
    agentExternalId: null,
    eventType: "tool_use",
    toolName: "Read",
    createdAt: "2026-06-10T10:00:00.000Z",
  }));
}

type DroppedRecord = {
  reason: string;
  count: number;
  message: string;
};

function captureDroppedRecords(): DroppedRecord[] {
  const dropped: DroppedRecord[] = [];
  Observability.init({
    telemetrySend: (event) => {
      if (event.category !== EXPECTED_DROP_CATEGORY) {
        return;
      }
      const record = event.diagnostics?.collectorRecordsDropped;
      if (record) {
        dropped.push({
          reason: record.reason,
          count: record.count,
          message: event.message,
        });
      }
    },
  });
  return dropped;
}

async function drainThroughProductionPath(
  sessions: SyncedAgentSession[],
  maxBytes: number = ROOMY_MAX_BYTES
): Promise<{
  prepared: PreparedAgentSessionPayload[];
  accumulated: PreparedPayloadAccumulator;
  deadLettered: string[];
}> {
  const { prepared } = await prepareCandidatePayloadsIsolated(
    (candidates, candidateMaxBytes) =>
      Promise.resolve(
        candidates.map((session) =>
          prepareAgentSessionPayload(session, candidateMaxBytes)
        )
      ),
    sessions,
    maxBytes
  );
  const accumulated: PreparedPayloadAccumulator = {
    sessions: [],
    syncIds: [],
    accumulatedBytes: 0,
    pendingChunks: null,
  };
  const deadLettered: string[] = [];
  accumulatePreparedPayloads(accumulated, prepared, {
    syncMode: AgentSessionSyncMode.Incremental,
    sendCompress: false,
    activityChunked: false,
    monitoredActivityIncluded: false,
    sizer: identitySyncPayloadSizer,
    byteCap: Number.MAX_SAFE_INTEGER,
    buildBatch: (batchSessions) => ({
      schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
      batchId: "00000000-0000-4000-8000-000000000000",
      syncMode: AgentSessionSyncMode.Incremental,
      sessionCount: batchSessions.length,
      sessions: batchSessions,
    }),
    deadLetter: (sessionId) => deadLettered.push(sessionId),
    logChunking: () => undefined,
  });
  return { prepared, accumulated, deadLettered };
}

function drainTailToFinalChunk(
  accumulated: PreparedPayloadAccumulator
): Extract<PendingChunkTransition, { kind: "send" }> {
  let pending = accumulated.pendingChunks;
  for (;;) {
    const transition = resolvePendingChunkTransition(pending, false);
    if (transition.kind !== "send") {
      throw new Error(`expected a drainable tail, got ${transition.kind}`);
    }
    if (transition.isLast) {
      return transition;
    }

    pending = accumulated.pendingChunks;
  }
}

async function driveAcceptedAck(
  overrides: Partial<AcceptedAckInput> = {}
): Promise<void> {
  const ids = overrides.ids ?? ["sess-delivered"];
  await processAcceptedAck(
    {
      syncMode: AgentSessionSyncMode.Incremental,
      sessionCount: ids.length,
      payloadBytes: 4096,
      latencyMs: 120,
      hasMoreChunks: false,
      remainingChunks: null,
      acceptedSessionIds: ids,
      ...overrides,
      ids,
    },
    inertAcceptedAckDeps()
  );
}

function inertAcceptedAckDeps(): AcceptedAckDeps {
  return {
    rowState: {
      timeoutCountById: new Map(),
      rateLimitedCountById: new Map(),
      unknownAckReasonCountById: new Map(),
      ingestionFailedCountById: new Map(),
      laneStalledSinceMsById: new Map(),
      validationFailedCountById: new Map(),
      ackOmittedCountById: new Map(),
      validationBisectIds: new Set(),
      transportErrorCountById: new Map(),
      clearTransportTimeoutBudgetFor: () => undefined,
      nextRetryAfterMs: new Map(),
      deadLetterCountById: new Map(),
      chunkValidationCycleById: new Map(),
      ackOmittedCycleById: new Map(),
      deadLetteredIds: new Map(),
    },

    clearOutboxDurably: (ids) =>
      Promise.resolve({ cleared: true, deletedRowCount: ids.length }),
    sourceStateGeneration: () => 0,
    isStarted: () => true,

    isCurrentSourceIdentity: () => true,
    dequeue: () => undefined,
    clearLaneGiveUp: () => undefined,
    persistCursorIfCaughtUp: () => undefined,
    applyBoundedFold: () => undefined,
    deadLetteredCount: () => 0,
    resetDeadLetterRevisitAfterDrainedAck: () => undefined,
    queueSizes: () => ({ incremental: 0, backfill: 0 }),
    discardPendingChunkTail: () => undefined,
    schedulePendingPartDrain: () => undefined,
    scheduleImmediateDrainIfReadyWorkRemains: () => undefined,
    emitTelemetry: () => undefined,
    logInfo: () => undefined,
    logError: () => undefined,
  };
}

describe("ISS-6999 unsendable component-usage unit visibility", () => {
  afterEach(() => {
    Observability.reset();
  });

  test("a skipped unit is distinguishable from a session that skipped nothing", () => {
    const skipped = prepareAgentSessionPayload(
      buildSession([
        ...buildFusedUnsendableUnit(),
        ...buildSendableGroups(MAX_SYNCED_COMPONENT_USAGE + 20),
      ]),
      ROOMY_MAX_BYTES
    );
    const clean = prepareAgentSessionPayload(
      buildSession(buildSendableGroups(MAX_SYNCED_COMPONENT_USAGE + 20)),
      ROOMY_MAX_BYTES
    );

    assert.deepEqual(
      skipped.unsendableComponentUnits,
      { units: FOLD_UNIT_WIRE_GROUPS, rows: FOLD_UNIT_ROWS },
      "the fused command+skill family is 2 wire groups / 600 rows that never sync"
    );
    assert.equal(
      clean.unsendableComponentUnits,
      undefined,
      "a paginated set with nothing unsendable must not claim a skip"
    );
  });

  // ISS-14597: a session stopped at 100 parts, and the usage the events left no
  // part for was counted as skipped.
  test("usage behind events that fill 100 parts ships whole and reports no skip", () => {
    const perChunkBytes = 120_000;
    const components = buildSendableGroups(MAX_SYNCED_COMPONENT_USAGE + 40);
    const session = buildSession(components, "sess-long");
    session.events = buildBudgetFillingEvents(100);

    const prepared = prepareAgentSessionPayload(session, perChunkBytes);

    assert.equal(deliveredComponentRows(prepared), components.length);
    assert.equal(prepared.unsendableComponentUnits, undefined);
  });

  test("a dead-lettered session reports no skip, on the payload or the sink", async () => {
    const tinyCap = 200;
    const dropped = captureDroppedRecords();
    const components = [
      ...buildFusedUnsendableUnit(),
      ...buildSendableGroups(MAX_SYNCED_COMPONENT_USAGE + 20),
    ];

    const prepared = prepareAgentSessionPayload(
      buildSession(components),
      tinyCap
    );
    const { deadLettered } = await drainThroughProductionPath(
      [buildSession(components, "sess-dead-letter")],
      tinyCap
    );

    assert.equal(
      prepared.kind,
      "dead-letter",
      "the fixture must actually dead-letter, or it proves nothing"
    );
    assert.deepEqual(
      deadLettered,
      ["sess-dead-letter"],
      "and it must dead-letter through the production drain too"
    );
    assert.equal(
      prepared.unsendableComponentUnits,
      undefined,
      "a dead-letter delivered no bytes, so it may not report a delivery gap"
    );
    assert.deepEqual(
      dropped,
      [],
      "and the monitored sink stays silent — nothing shipped without its units"
    );
  });

  test("the bounded-prefix retry reports the rows ITS partition leaves behind", () => {
    const prepared = prepareAgentSessionPayload(
      buildSession(buildFusedUnsendableUnit()),
      ROOMY_MAX_BYTES
    );

    const delivered = deliveredComponentRows(prepared);
    assert.equal(
      delivered,
      FOLD_BRANCH_ROWS,
      "one whole wire group still ships, exactly as the population cap delivered"
    );
    assert.deepEqual(
      prepared.unsendableComponentUnits,
      { units: 1, rows: FOLD_BRANCH_ROWS },
      "and the wire group that did NOT ship is counted, not silently dropped"
    );
  });

  test("the count survives the worker's structured-clone boundary", () => {
    const prepared = prepareAgentSessionPayload(
      buildSession([
        ...buildFusedUnsendableUnit(),
        ...buildSendableGroups(MAX_SYNCED_COMPONENT_USAGE + 20),
      ]),
      ROOMY_MAX_BYTES
    );

    const roundTripped = structuredClone(prepared);

    assert.deepEqual(
      roundTripped.unsendableComponentUnits,
      { units: FOLD_UNIT_WIRE_GROUPS, rows: FOLD_UNIT_ROWS },
      "the skip must reach the main thread intact or it has no sink at all"
    );
  });

  test("a payload from a build that never measured the skip degrades to silent", async () => {
    const dropped = captureDroppedRecords();
    const oldShapePayload: PreparedAgentSessionPayload = {
      kind: "session",
      session: buildSession(buildSendableGroups(3)),
      payloadBytes: 128,
    };

    const { prepared } = await prepareCandidatePayloadsIsolated(
      () => Promise.resolve([oldShapePayload]),
      [buildSession(buildSendableGroups(3))],
      ROOMY_MAX_BYTES
    );

    assert.equal(prepared.length, 1, "the old-shape payload is passed through");
    assert.equal(
      prepared[0].unsendableComponentUnits,
      undefined,
      "an absent field stays absent rather than being defaulted to a zero"
    );
    assert.deepEqual(dropped, [], "and nothing is reported for it");
  });

  test("a prepared payload the batch leaves for the next tick reports nothing", async () => {
    const dropped = captureDroppedRecords();

    const { accumulated } = await drainThroughProductionPath([
      buildSession(buildSendableGroups(2), "sess-plain"),
      buildSession(buildFusedUnsendableUnit(), "sess-deferred"),
    ]);

    assert.deepEqual(
      accumulated.syncIds,
      ["sess-plain"],
      "the fixture must actually defer the skipping session, or it proves nothing"
    );
    assert.deepEqual(
      dropped,
      [],
      "the deferred session's rows are not reported against a batch that omitted it"
    );
  });

  test("a delivered payload reaches the monitored dropped-records event", async () => {
    const dropped = captureDroppedRecords();

    const { accumulated } = await drainThroughProductionPath([
      buildSession(
        [
          ...buildFusedUnsendableUnit(),
          ...buildSendableGroups(MAX_SYNCED_COMPONENT_USAGE + 20),
        ],
        "sess-monitored"
      ),
    ]);

    assert.deepEqual(
      accumulated.syncIds,
      ["sess-monitored"],
      "the payload must actually enter the batch, or the report describes nothing"
    );
    assert.equal(
      dropped.length,
      0,
      "the fold alone must stay silent — nothing has reached the wire yet"
    );

    const final = drainTailToFinalChunk(accumulated);
    assert.ok(
      final.remainingChunks === 0,
      "the fixture must actually span several chunks, or it proves nothing"
    );

    await driveAcceptedAck({
      ids: ["sess-monitored"],
      unsendableComponentUnits: final.unsendableComponentUnits,
    });

    assert.equal(dropped.length, 1, "exactly one event for the delivery");
    assert.equal(
      dropped[0].reason,
      EXPECTED_DROP_REASON,
      "grouped under the reason an alert can filter on"
    );
    assert.equal(
      dropped[0].count,
      FOLD_UNIT_ROWS,
      "counted in ROWS — the records that will not sync, not the groupings"
    );
  });

  test("a delivered payload that skipped nothing emits no event", async () => {
    const dropped = captureDroppedRecords();

    const { accumulated } = await drainThroughProductionPath([
      buildSession(
        buildSendableGroups(MAX_SYNCED_COMPONENT_USAGE + 20),
        "sess-clean"
      ),
    ]);

    assert.deepEqual(
      accumulated.syncIds,
      ["sess-clean"],
      "the same seam ran — silence here is a decision, not a skipped code path"
    );
    await driveAcceptedAck({
      ids: ["sess-clean"],
      unsendableComponentUnits: accumulated.unsendableComponentUnits,
    });

    assert.deepEqual(
      dropped,
      [],
      "a healthy delivery must stay silent rather than report a drop of zero"
    );
  });

  test("two skipping sessions report once, for the one that was delivered", async () => {
    const dropped = captureDroppedRecords();

    const { accumulated } = await drainThroughProductionPath([
      buildSession(buildFusedUnsendableUnit(), "sess-a"),
      buildSession(buildFusedUnsendableUnit(), "sess-b"),
    ]);

    assert.deepEqual(
      accumulated.syncIds,
      ["sess-a"],
      "only the first chunked session enters this batch"
    );
    await driveAcceptedAck({
      ids: ["sess-a"],
      unsendableComponentUnits: accumulated.unsendableComponentUnits,
    });

    assert.equal(
      dropped.length,
      1,
      "one event, for the delivered session only"
    );
    assert.equal(
      dropped[0].count,
      FOLD_BRANCH_ROWS,
      "carrying only its rows — summing both would report a loss this batch never made"
    );
  });

  test("a payload folded into a batch that never ships reports nothing", async () => {
    const dropped = captureDroppedRecords();

    const { accumulated } = await drainThroughProductionPath([
      buildSession(buildFusedUnsendableUnit(), "sess-never-sent"),
    ]);

    assert.deepEqual(
      accumulated.syncIds,
      ["sess-never-sent"],
      "the fixture must actually fold the skipping session, or it proves nothing"
    );
    assert.equal(
      accumulated.unsendableComponentUnits?.rows,
      FOLD_BRANCH_ROWS,
      "the tally is carried on the accumulator, ready for an ack that may never come"
    );
    assert.deepEqual(
      dropped,
      [],
      "a fold that never reached the wire reports no loss"
    );
  });

  test("a non-final chunk of a skipping session reports nothing", async () => {
    const dropped = captureDroppedRecords();

    await driveAcceptedAck({
      ids: ["sess-mid-sequence"],
      hasMoreChunks: true,
      remainingChunks: 2,
      unsendableComponentUnits: { units: 1, rows: FOLD_BRANCH_ROWS },
    });

    assert.deepEqual(
      dropped,
      [],
      "a session still owing chunks has not permanently lost anything yet"
    );
  });

  test("the event tells operators these rows are still in the local store", async () => {
    const dropped = captureDroppedRecords();

    await driveAcceptedAck({
      ids: ["sess-message"],
      unsendableComponentUnits: { units: 1, rows: FOLD_BRANCH_ROWS },
    });

    assert.equal(dropped.length, 1, "one event to read the message off");
    assert.match(
      dropped[0].message,
      ROWS_HELD_LOCALLY,
      "the sync reason must state that the rows are still held locally"
    );
    assert.doesNotMatch(
      dropped[0].message,
      GONE_EVERYWHERE_CLAIM,
      "and must not repeat the ingestion reasons' claim of total loss"
    );
  });

  test("an ingestion reason still states that its records are gone entirely", () => {
    const dropped = captureDroppedRecords();

    reportCollectorRecordsDropped({
      reason: CollectorRecordsDroppedReason.SessionResponseBudget,
      count: 3,
    });

    assert.equal(dropped.length, 1, "one event to read the message off");
    assert.match(
      dropped[0].message,
      GONE_EVERYWHERE_SENTENCE,
      "a record the worker boundary destroyed is gone everywhere, and must say so"
    );
  });

  test("a session the server's echo omitted reports nothing", async () => {
    const dropped = captureDroppedRecords();

    await driveAcceptedAck({
      ids: ["sess-omitted"],
      acceptedSessionIds: [],
      unsendableComponentUnits: { units: 1, rows: FOLD_BRANCH_ROWS },
    });

    assert.deepEqual(
      dropped,
      [],
      "the server persisted nothing, so nothing was permanently dropped"
    );
  });
});

function deliveredComponentRows(payload: PreparedAgentSessionPayload): number {
  if (payload.kind === "session") {
    return payload.session.components?.length ?? 0;
  }
  if (payload.kind === "chunked") {
    return [payload.firstChunk, ...payload.remainingChunks].reduce(
      (total, chunk) => total + (chunk.components?.length ?? 0),
      0
    );
  }
  return 0;
}
