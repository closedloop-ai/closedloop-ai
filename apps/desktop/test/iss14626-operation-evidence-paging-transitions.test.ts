import assert from "node:assert/strict";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { test, vi } from "vitest";
import {
  NO_AGENT_SESSION_SYNC_CAPABILITIES,
  resolveSyncCapabilityDowngrade,
  SessionSyncCapability,
  SyncCapabilityDowngrade,
} from "../src/main/agent-sync/agent-session-sync-capabilities.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { resolvePendingChunkTransition } from "../src/main/agent-sync/agent-session-sync-pending-chunks.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { AgentSessionSyncServiceOptions } from "../src/main/agent-sync/agent-session-sync-service-options.js";
import { operationEvidenceReplayTransition } from "../src/main/agent-sync/operation-evidence-replay-transition.js";
import { pumpSyncDrainTurn } from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const SESSION_ID = "paged";
const UPDATED_AT = "2026-11-20T12:00:00.000Z";
const COMPUTE_TARGET = "paging-transition-target";
const MAX_SETTLE_TURNS = 400;
const OVERSIZED_TOKEN_EVENTS = 4000;
const IDENTITY = { userId: "user", organizationId: "org" };

test("discards a pinned chunk tail when the paging answer differs from the one it was prepared under", () => {
  for (const pinned of [true, false]) {
    assert.deepEqual(
      resolvePendingChunkTransition(
        pagedTail(pinned),
        true,
        true,
        true,
        undefined,
        undefined,
        true,
        true,
        !pinned
      ),
      { kind: "discard-downgrade", sessionId: SESSION_ID, chunkCount: 1 }
    );
    assert.equal(
      resolvePendingChunkTransition(
        pagedTail(pinned),
        true,
        true,
        true,
        undefined,
        undefined,
        true,
        true,
        pinned
      ).kind,
      "send"
    );
  }
});

test("a pre-send paging deferral drops the pinned tail, so the next pass re-prepares from the first part", async () => {
  const sends: SyncedAgentSession[][] = [];
  const realCapture = SessionSyncCapability.capture;
  let capturesAfterFirstSend = 0;
  const capture = vi
    .spyOn(SessionSyncCapability, "capture")
    .mockImplementation((options) => {
      const real = { ...realCapture(options), tokenEventOwner: true };
      if (sends.length !== 1) {
        return real;
      }
      capturesAfterFirstSend += 1;
      return capturesAfterFirstSend === 2
        ? { ...real, operationEvidencePaging: false }
        : real;
    });
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => new FakeSyncSource([oversizedSession()]),
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    isSyncOperationEvidencePagingSupported: () => true,
    sendBatch: (batch) => {
      sends.push(batch.sessions);
      return Promise.resolve({ accepted: true });
    },
  });
  service.start();
  try {
    for (let nudge = 0; sends.length < 2; nudge += 1) {
      if (nudge >= MAX_SETTLE_TURNS) {
        throw new Error(`no second send (sends=${sends.length})`);
      }
      service.refresh();
      await pumpSyncDrainTurn();
    }
  } finally {
    service.stop();
    capture.mockRestore();
  }

  assert.ok(capturesAfterFirstSend >= 3, "the deferral never ran");
  const [first, second] = sends.map((sessions) => firstEventId(sessions));
  assert.equal(first, "event-0");
  assert.equal(second, "event-0", "the deferred tail was drained, not dropped");
});

test("a failed replay scan fails the pass while paging is off, and only warns while it is on", async () => {
  const failure = new Error("outbox write failed");
  const reconcile = vi.fn(
    (_sourceKey: string, _owner: typeof IDENTITY, _paging: boolean) =>
      Promise.reject(failure)
  );
  const source = Object.assign(new FakeSyncSource([]), {
    reconcileOperationEvidenceReplay: reconcile,
  });
  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    sendBatch: () => Promise.resolve({ accepted: true }),
    getSyncIdentity: () => IDENTITY,
  };
  const off = { ...NO_AGENT_SESSION_SYNC_CAPABILITIES, tokenEventOwner: true };
  const on = { ...off, operationEvidencePaging: true };

  const replayOff = operationEvidenceReplayTransition();
  await assert.rejects(replayOff(source, "source", options, off), failure);

  const replayOn = operationEvidenceReplayTransition();
  await replayOn(source, "source", options, on);
  await replayOn(source, "source", options, on);
  assert.deepEqual(
    reconcile.mock.calls.map((call) => call.slice(0, 3)),
    [
      ["source", IDENTITY, false],
      ["source", IDENTITY, true],
      ["source", IDENTITY, true],
    ]
  );
});

test("paging the server advertises without the token-event owner gate sends no pages, so the pre-send check, a pinned tail and the replay marker all read it as off", async () => {
  const ownersOff = {
    ...NO_AGENT_SESSION_SYNC_CAPABILITIES,
    operationEvidencePaging: true,
  };
  const ownersOn = { ...ownersOff, tokenEventOwner: true };
  const noPaging = (capabilities: typeof ownersOff) => ({
    ...capabilities,
    operationEvidencePaging: false,
  });

  assert.equal(
    resolveSyncCapabilityDowngrade({
      isPendingChunkDrain: false,
      captured: ownersOff,
      current: noPaging(ownersOff),
    }),
    null
  );
  assert.equal(
    resolveSyncCapabilityDowngrade({
      isPendingChunkDrain: true,
      captured: ownersOn,
      current: noPaging(ownersOn),
    }),
    SyncCapabilityDowngrade.OperationEvidencePaging
  );
  assert.equal(
    resolvePendingChunkTransition(
      pagedTail(false),
      true,
      true,
      true,
      undefined,
      undefined,
      true,
      false,
      true
    ).kind,
    "send"
  );

  const reconcile = vi.fn(
    (_sourceKey: string, _owner: typeof IDENTITY, _paging: boolean) =>
      Promise.resolve()
  );
  const source = Object.assign(new FakeSyncSource([]), {
    reconcileOperationEvidenceReplay: reconcile,
  });
  const options: AgentSessionSyncServiceOptions = {
    isHttpReady: () => true,
    sendBatch: () => Promise.resolve({ accepted: true }),
    getSyncIdentity: () => IDENTITY,
  };
  await operationEvidenceReplayTransition()(
    source,
    "source",
    options,
    ownersOff
  );
  assert.deepEqual(
    reconcile.mock.calls.map((call) => call.slice(0, 3)),
    [["source", IDENTITY, false]]
  );
});

function pagedTail(operationEvidencePaging: boolean) {
  return {
    sessionId: SESSION_ID,
    syncMode: AgentSessionSyncMode.Backfill,
    chunks: [makeSyncedSession(SESSION_ID, UPDATED_AT)],
    compress: false,
    activityChunked: false,
    operationEvidencePaging,
  };
}

function oversizedSession(): SyncedAgentSession {
  return {
    ...makeSyncedSession(SESSION_ID, UPDATED_AT),
    tokenEvents: Array.from({ length: OVERSIZED_TOKEN_EVENTS }, (_, index) => ({
      externalEventId: `event-${index}`,
      model: "claude-opus-5-5",
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      createdAt: UPDATED_AT,
    })),
  };
}

function firstEventId(sessions: SyncedAgentSession[]): string | undefined {
  return sessions[0]?.tokenEvents?.[0]?.externalEventId;
}

test("ISS-14798 expanded evidence tails are discarded on receiver downgrade", () => {
  const tail = { ...pagedTail(true), operationEvidenceUnboundedPaging: true };
  const before = tail.chunks.length;
  const transition = resolvePendingChunkTransition(
    tail,
    true,
    true,
    true,
    undefined,
    undefined,
    true,
    true,
    true,
    false
  );
  assert.equal(transition.kind, "discard-downgrade");
  assert.equal(
    tail.chunks.length,
    before,
    "a refusal does not advance an unacknowledged tail"
  );
  for (const isPendingChunkDrain of [true, false]) {
    assert.equal(
      resolveSyncCapabilityDowngrade({
        captured: {
          ...NO_AGENT_SESSION_SYNC_CAPABILITIES,
          operationEvidenceUnboundedPaging: true,
        },
        current: NO_AGENT_SESSION_SYNC_CAPABILITIES,
        isPendingChunkDrain,
      }),
      SyncCapabilityDowngrade.OperationEvidencePaging
    );
  }
});

test("ISS-14798 upgrading a receiver discards its old bounded tail before the replay can be acknowledged away", () => {
  const tail = { ...pagedTail(true), operationEvidenceUnboundedPaging: false };
  const before = tail.chunks.length;
  const transition = resolvePendingChunkTransition(
    tail,
    true,
    true,
    true,
    undefined,
    undefined,
    true,
    true,
    true,
    true
  );
  assert.equal(transition.kind, "discard-downgrade");
  assert.equal(tail.chunks.length, before);
});
