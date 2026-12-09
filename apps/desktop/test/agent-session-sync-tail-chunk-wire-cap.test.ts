import assert from "node:assert/strict";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { test } from "vitest";
import type { BoundedFailureFoldConfig } from "../src/main/agent-sync/agent-session-sync-ack-fold.js";
import {
  MAX_CONSECUTIVE_VALIDATION_FAILED,
  SESSION_PAYLOAD_BYTE_CAP,
  SESSION_PAYLOAD_CONTENT_BYTE_CAP,
  VALIDATION_FAILED_BACKOFF_MS,
} from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import { rawJsonByteLength } from "../src/main/agent-sync/agent-session-sync-compression.js";
import {
  type AgentSessionSyncTransportPayload,
  buildAgentSessionSyncBatch,
  type SyncedAgentSession,
} from "../src/main/agent-sync/agent-session-sync-contract.js";
import { applyPendingChunkDiscard } from "../src/main/agent-sync/agent-session-sync-dispositions.js";
import {
  estimateSessionPayloadBytes,
  type PreparedAgentSessionPayload,
} from "../src/main/agent-sync/agent-session-sync-payload.js";
import {
  type PendingChunks,
  resolvePendingChunkTransition,
} from "../src/main/agent-sync/agent-session-sync-pending-chunks.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { CHUNK_VALIDATION_FAILED_REASON } from "../src/main/agent-sync/agent-session-sync-validation-failure.js";
import {
  type DesktopSyncBatchEventInput,
  DesktopSyncBatchOutcome,
} from "../src/main/telemetry/app-otel-runtime.js";
import {
  pumpSyncDrainTurn,
  runWithMockedNow,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const TAIL_SESSION_ID = "sess-tail-cap";
const COMPUTE_TARGET = "tail-cap-target";
const SOURCE_KEY = buildAgentSessionSyncSourceKey(COMPUTE_TARGET);
const MAX_DRIVE_STEPS = 60;
const COMPRESSIBLE_PADDING = "a".repeat(200_000);

test("ISS-8710: an identity tail chunk one byte past the route cap is refused, not posted", () => {
  const transition = resolvePendingChunkTransition(
    pinnedTail([tailOfWrappedBytes(SESSION_PAYLOAD_BYTE_CAP + 1)]),
    false
  );

  assert.equal(
    transition.kind,
    "reject-oversized",
    "the tail drain posted a batch one byte past the route cap; the chunker's budget is raw-derived and only the built batch settles what the route judges"
  );
  assert.equal(
    transition.kind === "reject-oversized" && transition.sessionId,
    TAIL_SESSION_ID
  );
  assert.equal(
    transition.kind === "reject-oversized" && transition.chunkBytes,
    SESSION_PAYLOAD_BYTE_CAP + 1
  );
});

test("ISS-8710: an identity tail chunk landing exactly ON the route cap still drains", () => {
  const chunk = tailOfWrappedBytes(SESSION_PAYLOAD_BYTE_CAP);
  assert.ok(
    estimateSessionPayloadBytes(chunk) > SESSION_PAYLOAD_CONTENT_BYTE_CAP,
    "this chunk is larger than the packer's budget and still fits, because the budget reserves the WIDEST envelope and this tail emits a narrower one — the fixture must keep proving that the guard judges the built batch, not the budget"
  );

  const transition = resolvePendingChunkTransition(pinnedTail([chunk]), false);

  assert.equal(transition.kind, "send");
  assert.equal(
    transition.kind === "send" && transition.accumulatedBytes,
    SESSION_PAYLOAD_BYTE_CAP
  );
});

test("ISS-8710: a refused tail is left whole rather than partly consumed", () => {
  const pending = pinnedTail([
    tailOfWrappedBytes(SESSION_PAYLOAD_BYTE_CAP + 1),
    sessionWithPadding("n".repeat(1024)),
  ]);

  const transition = resolvePendingChunkTransition(pending, false);

  assert.equal(transition.kind, "reject-oversized");
  assert.equal(pending.chunks.length, 2);
});

test("ISS-8710: a gzip tail is judged on its COMPRESSED bytes, not its raw ones", () => {
  const chunk = sessionWithPadding(COMPRESSIBLE_PADDING);
  const cap = 20_000;
  assert.ok(
    rawJsonByteLength(chunk) > cap,
    "the fixture must be raw-oversized or the identity arm proves nothing"
  );

  const gzipped = resolvePendingChunkTransition(
    pinnedTail([chunk], { compress: true }),
    true,
    true,
    true,
    undefined,
    cap
  );
  const identity = resolvePendingChunkTransition(
    pinnedTail([chunk], { compress: false }),
    false,
    true,
    true,
    undefined,
    cap
  );

  assert.equal(
    gzipped.kind,
    "send",
    "a chunk that gzips well under the cap was refused, so the drain is measuring raw bytes the wire never carries"
  );
  assert.equal(
    identity.kind,
    "reject-oversized",
    "the same chunk sent uncompressed exceeds the cap and must be refused"
  );
});

test("ISS-8710: the refusal reports the bytes it measured, in the tail's own encoding", () => {
  const chunk = sessionWithPadding(COMPRESSIBLE_PADDING);
  const transition = resolvePendingChunkTransition(
    pinnedTail([chunk], { compress: true }),
    true,
    true,
    true,
    undefined,
    300
  );

  assert.equal(transition.kind, "reject-oversized");
  const measured =
    transition.kind === "reject-oversized" ? transition.chunkBytes : 0;
  assert.ok(measured > 300, "the reported size must be the one that failed");
  assert.ok(
    measured < rawJsonByteLength(chunk),
    `the refusal reported ${measured} bytes for a chunk that raw-serializes to ${rawJsonByteLength(chunk)}; a gzip tail must be reported in gzip bytes or the dead-letter telemetry names a size the wire never carried`
  );
});

test("ISS-8710: the service refuses an over-cap tail chunk WITHOUT stranding the session", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession(TAIL_SESSION_ID, "2026-06-08T12:00:00.000Z"),
  ]);
  const sent: AgentSessionSyncTransportPayload[] = [];
  const telemetry: DesktopSyncBatchEventInput[] = [];
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    preparePayloads: () => Promise.resolve([overCapChunkedPayload()]),
    sendBatch: (batch) => {
      sent.push(batch);
      return Promise.resolve({ accepted: true });
    },
    onSyncBatchTelemetry: (event) => {
      telemetry.push(event);
    },
  });

  service.start();
  await pumpSyncDrainTurn();
  await pumpSyncDrainTurn();
  const progress = service.getSyncProgress();
  service.stop();

  assert.equal(
    sent.length,
    1,
    `the drain posted ${sent.length} batches; the pinned tail exceeds the route cap once wrapped, so only the first chunk may reach the wire`
  );
  assert.equal(sent[0]?.sessions[0]?.name, "first-chunk");
  assert.deepEqual(
    telemetry
      .filter((event) => event.outcome === DesktopSyncBatchOutcome.DeadLetter)
      .map((event) => event.reason),
    [],
    "the first refusal dead-lettered the session; the 413 it replaces spent one bounded attempt and deferred"
  );
  assert.equal(progress.deadLetteredSessions, 0);
  assert.equal(
    progress.pendingBackfillSessions,
    1,
    "the session must stay queued so a later re-prepare — under a different negotiated cap, encoding or source size — can still deliver it"
  );
});

test("ISS-8710: a tail refusal that dead-letters survives a restart (tamsinb review)", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession(TAIL_SESSION_ID, "2026-06-08T12:00:00.000Z"),
  ]);
  const sent: AgentSessionSyncTransportPayload[] = [];
  const buildService = (): AgentSessionSyncService =>
    new AgentSessionSyncService({
      isHttpReady: () => true,
      getSource: () => source,
      getSyncComputeTargetId: () => COMPUTE_TARGET,
      preparePayloads: () => Promise.resolve([overCapChunkedPayload()]),
      sendBatch: (batch) => {
        sent.push(batch);
        return Promise.resolve({ accepted: true as const });
      },
    });

  const service = buildService();
  let deadLettered = false;
  await runWithMockedNow(async ({ advance }) => {
    service.start();
    for (let step = 0; step < MAX_DRIVE_STEPS; step += 1) {
      await pumpSyncDrainTurn();
      if (service.getSyncProgress().deadLetteredSessions > 0) {
        deadLettered = true;
        return;
      }
      advance(VALIDATION_FAILED_BACKOFF_MS + 1);
      service.refresh();
    }
  });
  service.stop();

  assert.ok(
    deadLettered,
    `the refused tail never dead-lettered after ${MAX_DRIVE_STEPS} steps — the budget this test spends is unbounded, so the restart half below would prove nothing`
  );
  assert.equal(
    source.outbox.get(`${SOURCE_KEY}\0${TAIL_SESSION_ID}`)?.status,
    "dead_lettered"
  );
  assert.deepEqual(
    source.pendingOutboxIds(SOURCE_KEY),
    [],
    "the dead-lettered row is invisible to `loadPendingOutboxIds`, so nothing but the cursor can bring this session back"
  );
  assert.deepEqual(
    source.persistedSyncState(SOURCE_KEY)?.deadLetteredIds,
    [TAIL_SESSION_ID],
    "the dead-letter was never recorded in the durable cursor, so nothing on disk remembers the session at all"
  );

  const sentBeforeRestart = sent.length;
  const resumed = buildService();
  let reSelected = false;
  await runWithMockedNow(async ({ advance }) => {
    resumed.start();
    for (let step = 0; step < MAX_DRIVE_STEPS; step += 1) {
      await pumpSyncDrainTurn();
      if (sent.length > sentBeforeRestart) {
        reSelected = true;
        return;
      }
      advance(VALIDATION_FAILED_BACKOFF_MS + 1);
      resumed.refresh();
    }
  });
  resumed.stop();

  assert.ok(
    reSelected,
    "the restarted lane never re-attempted the session: no pending outbox row, no cursor dead-letter, and a watermark already past it — the session is stranded on this machine forever"
  );
  assert.equal(
    sent.at(-1)?.sessions[0]?.externalSessionId,
    TAIL_SESSION_ID,
    "the resumed lane sent something, but not this session — the revisit must reach the stranded row itself"
  );
});

test("ISS-8710: the refusal folds as a RECOVERABLE chunk-envelope rejection, not a terminal oversize one", () => {
  const folds: BoundedFailureFoldConfig[] = [];
  const counter = new Map<string, number>();
  for (
    let attempt = 0;
    attempt < MAX_CONSECUTIVE_VALIDATION_FAILED;
    attempt++
  ) {
    counter.set(TAIL_SESSION_ID, attempt);
    applyPendingChunkDiscard(
      {
        kind: "reject-oversized",
        sessionId: TAIL_SESSION_ID,
        syncMode: AgentSessionSyncMode.Incremental,
        chunkBytes: SESSION_PAYLOAD_BYTE_CAP + 1,
      },
      {
        counter,
        recoverableDeadLetterCountFor: () => 0,
        markForBisection: () => undefined,
        clearBisectionFlag: () => undefined,
        applyBoundedFold: (config) => folds.push(config),
        logInfo: () => undefined,
        formatBytes: (bytes) => String(bytes),
      },
      {
        queueSizes: () => ({ incremental: 0, backfill: 0, deadLettered: 0 }),
        persistCursorIfCaughtUp: () => undefined,
        scheduleImmediateDrainIfReadyWorkRemains: () => undefined,
      }
    );
  }

  assert.equal(folds.length, MAX_CONSECUTIVE_VALIDATION_FAILED);
  const exhausting = folds.at(-1);
  assert.equal(
    exhausting?.recoverable,
    true,
    "the exhausted budget dead-lettered TERMINALLY; a tail-chunk rejection is not reproducible from the persisted row, so it keeps its re-drive cycles"
  );
  assert.equal(exhausting?.reason, CHUNK_VALIDATION_FAILED_REASON);
  assert.equal(exhausting?.maxConsecutive, MAX_CONSECUTIVE_VALIDATION_FAILED);
});

function pinnedTail(
  chunks: SyncedAgentSession[],
  overrides: Partial<PendingChunks> = {}
): PendingChunks {
  return {
    sessionId: TAIL_SESSION_ID,
    syncMode: AgentSessionSyncMode.Incremental,
    chunks,
    compress: false,
    activityChunked: false,
    monitoredActivityIncluded: false,
    ...overrides,
  };
}

function baseSession(): SyncedAgentSession {
  return {
    externalSessionId: TAIL_SESSION_ID,
    status: "completed",
    harness: "codex",
    cwd: "/workspace/tail-cap",
    startedAt: "2026-06-08T12:00:00.000Z",
    updatedAt: "2026-06-08T12:01:00.000Z",
    agents: [],
    events: [],
    tokenUsageByModel: [],
  };
}

function sessionWithPadding(padding: string): SyncedAgentSession {
  return { ...baseSession(), name: padding };
}

function tailOfWrappedBytes(targetWrappedBytes: number): SyncedAgentSession {
  const probe = sessionWithPadding("");
  const envelopeBytes =
    rawJsonByteLength(buildTailBatch(probe)) - rawJsonByteLength(probe);
  const shortfall =
    targetWrappedBytes - envelopeBytes - estimateSessionPayloadBytes(probe);
  if (shortfall < 0) {
    throw new Error(
      `base tail batch is ${-shortfall} bytes past the ${targetWrappedBytes}-byte target, so it cannot be padded to it`
    );
  }
  return sessionWithPadding("n".repeat(shortfall));
}

function buildTailBatch(session: SyncedAgentSession) {
  return buildAgentSessionSyncBatch({
    batchId: "00000000-0000-4000-8000-000000000000",
    syncMode: AgentSessionSyncMode.Incremental,
    sessions: [session],
    compress: false,
    dataSyncLevel: undefined,
  });
}

function overCapChunkedPayload(): PreparedAgentSessionPayload {
  return {
    kind: "chunked",
    sessionId: TAIL_SESSION_ID,
    firstChunk: { ...baseSession(), name: "first-chunk" },
    remainingChunks: [tailOfWrappedBytes(SESSION_PAYLOAD_BYTE_CAP + 1024)],
    payloadBytes: SESSION_PAYLOAD_BYTE_CAP * 2,
    firstChunkBytes: 512,
    chunkCount: 2,
  };
}
