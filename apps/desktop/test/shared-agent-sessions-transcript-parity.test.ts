import assert from "node:assert/strict";
import { AgentSessionCloudSyncState } from "@repo/api/src/types/agent-session-cloud-sync-state-constants";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { test } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import { applyLocalSessionTranscriptProjection } from "../src/main/session/local-session-list-projection.js";
import {
  buildLocalCloudSyncDisclosure,
  buildLocalTranscriptVerdicts,
  deriveLocalTranscriptVerdict,
} from "../src/main/session/local-transcript-cloud-sync.js";
import { getSharedAgentSessionDetail } from "../src/main/session/shared-agent-session-detail-read.js";
import { getSharedAgentSessions } from "../src/main/session/shared-agent-sessions-api.js";
import {
  DB_HOST_REPLY_REJECTED_CATEGORY,
  resetDbHostReplyRejectionThrottle,
} from "../src/main/telemetry/db-host-reply-rejection.js";
import { Observability } from "../src/main/telemetry/observability.js";
import type { TelemetryEventPayload } from "../src/main/telemetry/telemetry-protocol.js";
import { DbHostRejectedReplyOp } from "../src/main/telemetry/telemetry-protocol.js";
import {
  redactedArchiveCursorTargetId,
  type TranscriptMainBlobState,
} from "../src/main/transcript-sync/transcript-sync-types.js";
import { TranscriptSyncStatus } from "../src/shared/transcript-sync-status-contract.js";

const TARGET = "target-123";

function blobState(
  overrides: Partial<TranscriptMainBlobState> = {}
): TranscriptMainBlobState {
  return {
    externalSessionId: "session-a",
    status: TranscriptSyncStatus.Queued,
    syncedByteOffset: 0,
    syncedComputeTargetId: null,
    cloudUploadedAt: null,
    cloudUploadedComputeTargetId: null,
    terminalSkipReason: null,
    ...overrides,
  };
}

function session(id: string): SyncedAgentSession {
  return {
    externalSessionId: id,
    name: `Session ${id}`,
    status: "completed",
    harness: "claude",
    billingMode: "api",
    cwd: `/tmp/${id}`,
    model: "gpt-test",
    startedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T01:00:00.000Z",
    endedAt: "2026-01-01T02:00:00.000Z",
    awaitingInputSince: null,
    metadata: { kind: "fixture" },
    attribution: {
      repositoryFullName: null,
      worktreePath: null,
      sourceArtifactId: null,
      sourceLoopId: null,
      baseBranch: null,
    },
    agents: [],
    events: [],
    tokenUsageByModel: [],
  };
}

function fakeSource(
  ids: string[],
  pendingOutboxIds: string[] = [],
  rejectOutbox?: Error,
  outboxReply?: { value: unknown }
): AgentSessionSyncSource {
  const rows = ids.map((id) => ({
    id,
    updated_at: "2026-01-01T00:00:00.000Z",
  }));
  const loadPendingOutboxIds = (): unknown => {
    if (rejectOutbox) {
      return Promise.reject(rejectOutbox);
    }
    return outboxReply ? outboxReply.value : pendingOutboxIds;
  };
  return {
    listAllSessionCursorRows: () => rows,
    listSessionCursorPage: (request: { offset: number; limit: number }) => ({
      rows: rows.slice(request.offset, request.offset + request.limit),
      total: rows.length,
    }),
    listUpdatedSessionCursorRows: () => [],
    loadSyncedSessions: (loadIds: readonly string[]) =>
      loadIds.map((id) => session(id)),
    loadPendingOutboxIds,
  } as unknown as AgentSessionSyncSource;
}

async function listWithBlobStates(
  states: TranscriptMainBlobState[],
  options: {
    ids?: string[];
    pendingOutboxIds?: string[];
    computeTargetId?: string | null;
    reject?: Error;
    rejectOutbox?: Error;
    outboxReply?: { value: unknown };
  } = {}
) {
  const ids = options.ids ?? ["session-a"];
  const response = await getSharedAgentSessions(
    fakeSource(
      ids,
      options.pendingOutboxIds ?? [],
      options.rejectOutbox,
      options.outboxReply
    ),
    { quality: "all" },
    {
      computeTargetId:
        options.computeTargetId === undefined
          ? TARGET
          : options.computeTargetId,
      loadTranscriptBlobStates: () => {
        if (options.reject) {
          return Promise.reject(options.reject);
        }
        return Promise.resolve(states);
      },
    }
  );
  return new Map(response.items.map((item) => [item.id, item]));
}

test("ISS-4647: a queued transcript blob makes the local row `pending` even though metadata is acked", async () => {
  const byId = await listWithBlobStates([
    blobState({ status: TranscriptSyncStatus.Queued }),
  ]);

  const row = byId.get("session-a");
  assert.equal(row?.cloudSyncState, AgentSessionCloudSyncState.Pending);
  assert.equal(row?.transcriptDisposition, TranscriptDisposition.Syncing);
});

test("DB-host transcript enrichment cannot turn an unknown metadata lane into synced", async () => {
  const base = await getSharedAgentSessions(
    fakeSource(["session-a"], [], new Error("outbox unavailable")),
    { quality: "all" },
    { computeTargetId: TARGET }
  );

  const projected = await applyLocalSessionTranscriptProjection(
    { ...base, pendingOutboxAvailable: false },
    TARGET,
    () =>
      Promise.resolve([
        blobState({
          status: TranscriptSyncStatus.Idle,
          syncedByteOffset: 10,
          syncedComputeTargetId: TARGET,
        }),
      ])
  );

  assert.equal(projected.items[0]?.cloudSyncState, undefined);
  assert.equal(projected.items[0]?.transcriptDisposition, undefined);
});

test("ISS-4647: a transcript blob current for THIS target keeps the local row `synced`", async () => {
  const byId = await listWithBlobStates([
    blobState({
      status: TranscriptSyncStatus.Idle,
      syncedByteOffset: 500,
      syncedComputeTargetId: redactedArchiveCursorTargetId(TARGET),
    }),
  ]);

  const row = byId.get("session-a");
  assert.equal(row?.cloudSyncState, AgentSessionCloudSyncState.Synced);
  assert.equal(row?.transcriptDisposition, TranscriptDisposition.Synced);
});

test("ISS-4647: a TERMINALLY skipped transcript blob is settled, so the local row is `synced`", async () => {
  const byId = await listWithBlobStates([
    blobState({ status: TranscriptSyncStatus.Dead }),
  ]);

  const row = byId.get("session-a");
  assert.equal(row?.cloudSyncState, AgentSessionCloudSyncState.Synced);
  assert.equal(
    row?.transcriptDisposition,
    TranscriptDisposition.FailedPermanent
  );
});

test("ISS-4647: a session with no transcript row keeps the outbox-only verdict (never a fabricated pending)", async () => {
  const byId = await listWithBlobStates([]);

  const row = byId.get("session-a");
  assert.equal(row?.cloudSyncState, AgentSessionCloudSyncState.Synced);
  assert.equal(row?.transcriptDisposition, undefined);
});

test("ISS-4647: an outbox-pending row stays `pending` and publishes NO transcript verdict", async () => {
  const byId = await listWithBlobStates(
    [blobState({ status: TranscriptSyncStatus.Queued })],
    { pendingOutboxIds: ["session-a"] }
  );

  const row = byId.get("session-a");
  assert.equal(row?.cloudSyncState, AgentSessionCloudSyncState.Pending);
  assert.equal(row?.transcriptDisposition, undefined);
});

test("#4150: a FAILED transcript lookup publishes NO disclosure (unknown, not `synced`)", async () => {
  const byId = await listWithBlobStates([], {
    reject: new Error("db-host busy"),
  });

  const row = byId.get("session-a");
  assert.equal(row?.cloudSyncState, undefined);
  assert.equal(row?.transcriptDisposition, undefined);
});

test("#4150: a FAILED outbox lookup publishes NO disclosure even if the blob read succeeds", async () => {
  const byId = await listWithBlobStates(
    [
      blobState({
        status: TranscriptSyncStatus.Idle,
        syncedByteOffset: 500,
        syncedComputeTargetId: redactedArchiveCursorTargetId(TARGET),
      }),
    ],
    { rejectOutbox: new Error("outbox db-host busy") }
  );

  const row = byId.get("session-a");
  assert.equal(row?.cloudSyncState, undefined);
  assert.equal(row?.transcriptDisposition, undefined);
});

test("ISS-8135: an UNREADABLE outbox reply publishes no disclosure and is COUNTED", async () => {
  const sink: TelemetryEventPayload[] = [];
  const original = Observability.getTelemetryEmitter;
  Observability.getTelemetryEmitter = () => ({
    emit: (event: TelemetryEventPayload) => {
      sink.push(event);
    },
  });
  try {
    for (const value of [null, "abc", [1, 2], { ids: ["session-a"] }]) {
      sink.length = 0;
      resetDbHostReplyRejectionThrottle();
      const byId = await listWithBlobStates([], {
        outboxReply: { value },
      });

      const row = byId.get("session-a");
      assert.equal(
        row?.cloudSyncState,
        undefined,
        `expected ${JSON.stringify(value)} to publish NO verdict`
      );
      assert.deepEqual(
        sink
          .filter((event) => event.category === DB_HOST_REPLY_REJECTED_CATEGORY)
          .map((event) => event.diagnostics?.dbHostReplyRejected?.op),
        [DbHostRejectedReplyOp.LoadPendingOutboxIds],
        `expected ${JSON.stringify(value)} to reach the monitored path`
      );
    }

    sink.length = 0;
    const byId = await listWithBlobStates([], {
      outboxReply: { value: ["session-a"] },
    });
    assert.equal(
      byId.get("session-a")?.cloudSyncState,
      AgentSessionCloudSyncState.Pending
    );
    assert.deepEqual(
      sink.filter(
        (event) => event.category === DB_HOST_REPLY_REJECTED_CATEGORY
      ),
      []
    );
  } finally {
    Observability.getTelemetryEmitter = original;
  }
});

test("#4150: a failing outbox read still renders EVERY row, each with no disclosure", async () => {
  const byId = await listWithBlobStates([], {
    ids: ["session-a", "session-b"],
    rejectOutbox: new Error("outbox read failed"),
  });

  assert.equal(byId.size, 2);
  for (const row of byId.values()) {
    assert.equal(row.cloudSyncState, undefined);
  }
});

test("ISS-4647: bytes uploaded under a PREVIOUS compute target are not current for this one", () => {
  const state = blobState({
    status: TranscriptSyncStatus.Idle,
    syncedByteOffset: 500,
    syncedComputeTargetId: redactedArchiveCursorTargetId("target-old"),
  });

  assert.equal(
    deriveLocalTranscriptVerdict(state, TARGET).disposition,
    TranscriptDisposition.Syncing
  );
  assert.equal(
    deriveLocalTranscriptVerdict(state, "target-old").disposition,
    TranscriptDisposition.Synced
  );
});

test("ISS-4815: a cloud acknowledgement from THIS target reads synced at a zero cursor", () => {
  assert.equal(
    deriveLocalTranscriptVerdict(
      blobState({
        status: TranscriptSyncStatus.Idle,
        syncedByteOffset: 0,
        cloudUploadedAt: "2026-08-02T12:00:00.000Z",
        cloudUploadedComputeTargetId: TARGET,
      }),
      TARGET
    ).disposition,
    TranscriptDisposition.Synced
  );
});

test("ISS-4815: an acknowledgement from a PREVIOUS target is still syncing here", () => {
  assert.equal(
    deriveLocalTranscriptVerdict(
      blobState({
        status: TranscriptSyncStatus.Idle,
        syncedByteOffset: 0,
        cloudUploadedAt: "2026-08-02T12:00:00.000Z",
        cloudUploadedComputeTargetId: "target-old",
      }),
      TARGET
    ).disposition,
    TranscriptDisposition.Syncing
  );
});

test("ISS-4815: an UNATTRIBUTABLE acknowledgement does not read as synced", () => {
  assert.equal(
    deriveLocalTranscriptVerdict(
      blobState({
        status: TranscriptSyncStatus.Idle,
        syncedByteOffset: 0,
        cloudUploadedAt: "2026-08-02T12:00:00.000Z",
        cloudUploadedComputeTargetId: null,
      }),
      TARGET
    ).disposition,
    TranscriptDisposition.Syncing
  );
});

test("ISS-4647: a failed upload attempt is transient, not terminal", () => {
  assert.equal(
    deriveLocalTranscriptVerdict(
      blobState({ status: TranscriptSyncStatus.Failed }),
      TARGET
    ).disposition,
    TranscriptDisposition.FailedTransient
  );
});

test("ISS-4647: offline (no compute target) publishes NO transcript verdict at all", async () => {
  const byId = await listWithBlobStates(
    [
      blobState({
        status: TranscriptSyncStatus.Idle,
        syncedByteOffset: 500,
        syncedComputeTargetId: redactedArchiveCursorTargetId(TARGET),
      }),
    ],
    { computeTargetId: null }
  );

  const row = byId.get("session-a");
  assert.equal(row?.cloudSyncState, undefined);
  assert.equal(row?.transcriptDisposition, undefined);
});

test("ISS-9004: unknown, measured-empty, and non-empty are three different answers", async () => {
  const queuedFixture = [
    blobState({
      status: TranscriptSyncStatus.Idle,
      syncedByteOffset: 500,
      syncedComputeTargetId: redactedArchiveCursorTargetId(TARGET),
    }),
  ];

  const unknown = await listWithBlobStates(queuedFixture, {
    computeTargetId: null,
    pendingOutboxIds: ["session-a"],
  });
  assert.equal(
    unknown.get("session-a")?.cloudSyncState,
    undefined,
    "a null compute target must publish no cloud-sync claim"
  );

  const measuredEmpty = await listWithBlobStates(queuedFixture, {
    pendingOutboxIds: [],
  });
  assert.equal(
    measuredEmpty.get("session-a")?.cloudSyncState,
    AgentSessionCloudSyncState.Synced,
    "a proven-empty pending set must still read `synced`"
  );

  const nonEmpty = await listWithBlobStates(queuedFixture, {
    pendingOutboxIds: ["session-a"],
  });
  assert.equal(
    nonEmpty.get("session-a")?.cloudSyncState,
    AgentSessionCloudSyncState.Pending,
    "a row still in the outbox must read `pending`"
  );
});

test("ISS-4647: the fold keys verdicts by externalSessionId", () => {
  const byId = buildLocalTranscriptVerdicts(
    [
      blobState({ externalSessionId: "a", status: TranscriptSyncStatus.Dead }),
      blobState({
        externalSessionId: "b",
        status: TranscriptSyncStatus.Uploading,
      }),
    ],
    TARGET
  );

  assert.equal(
    byId.get("a")?.disposition,
    TranscriptDisposition.FailedPermanent
  );
  assert.equal(byId.get("b")?.disposition, TranscriptDisposition.Syncing);
  assert.equal(byId.get("c"), undefined);
});

test("ISS-4647: the disclosure fold gives the outbox lane precedence", () => {
  assert.deepEqual(
    buildLocalCloudSyncDisclosure(
      { known: true, pending: true },
      {
        available: true,
        verdict: { disposition: TranscriptDisposition.Synced, reason: null },
      }
    ),
    { cloudSyncState: AgentSessionCloudSyncState.Pending }
  );
  assert.deepEqual(
    buildLocalCloudSyncDisclosure(
      { known: true, pending: false },
      {
        available: true,
        verdict: { disposition: TranscriptDisposition.Syncing, reason: null },
      }
    ),
    {
      cloudSyncState: AgentSessionCloudSyncState.Pending,
      transcriptDisposition: TranscriptDisposition.Syncing,
    }
  );
  assert.deepEqual(
    buildLocalCloudSyncDisclosure(
      { known: true, pending: false },
      { available: true, verdict: undefined }
    ),
    { cloudSyncState: AgentSessionCloudSyncState.Synced }
  );
});

test("#4150: an UNAVAILABLE lane omits the disclosure instead of defaulting `synced`", () => {
  assert.deepEqual(
    buildLocalCloudSyncDisclosure(
      { known: false },
      {
        available: true,
        verdict: { disposition: TranscriptDisposition.Synced, reason: null },
      }
    ),
    {}
  );
  assert.deepEqual(
    buildLocalCloudSyncDisclosure(
      { known: true, pending: false },
      { available: false }
    ),
    {}
  );
  assert.deepEqual(
    buildLocalCloudSyncDisclosure(
      { known: true, pending: true },
      { available: false }
    ),
    { cloudSyncState: AgentSessionCloudSyncState.Pending }
  );
});

test("ISS-9884: a dead row acked as environment_unavailable is NOT permanently failed locally", () => {
  const verdict = deriveLocalTranscriptVerdict(
    blobState({
      status: TranscriptSyncStatus.Dead,
      terminalSkipReason: TranscriptSkipReason.EnvironmentUnavailable,
    }),
    TARGET
  );

  assert.deepEqual(verdict, {
    disposition: TranscriptDisposition.FailedTransient,
    reason: TranscriptSkipReason.EnvironmentUnavailable,
  });
});

test("ISS-9884: a dead row acked as too_large is STILL permanently failed", () => {
  assert.deepEqual(
    deriveLocalTranscriptVerdict(
      blobState({
        status: TranscriptSyncStatus.Dead,
        terminalSkipReason: TranscriptSkipReason.TooLarge,
      }),
      TARGET
    ),
    {
      disposition: TranscriptDisposition.FailedPermanent,
      reason: TranscriptSkipReason.TooLarge,
    }
  );
});

test("ISS-9884: a dead row with NO recorded reason keeps the conservative verdict", () => {
  assert.deepEqual(
    deriveLocalTranscriptVerdict(
      blobState({
        status: TranscriptSyncStatus.Dead,
        terminalSkipReason: null,
      }),
      TARGET
    ),
    {
      disposition: TranscriptDisposition.FailedPermanent,
      reason: null,
    }
  );
});

test("ISS-9884: a row on the retry LADDER publishes no reason", () => {
  assert.deepEqual(
    deriveLocalTranscriptVerdict(
      blobState({
        status: TranscriptSyncStatus.Failed,
        terminalSkipReason: TranscriptSkipReason.EnvironmentUnavailable,
      }),
      TARGET
    ),
    { disposition: TranscriptDisposition.FailedTransient, reason: null }
  );
});

test("ISS-9884: the disclosure publishes the reason beside the verdict", () => {
  assert.deepEqual(
    buildLocalCloudSyncDisclosure(
      { known: true, pending: false },
      {
        available: true,
        verdict: {
          disposition: TranscriptDisposition.FailedTransient,
          reason: TranscriptSkipReason.EnvironmentUnavailable,
        },
      }
    ),
    {
      cloudSyncState: AgentSessionCloudSyncState.Pending,
      transcriptDisposition: TranscriptDisposition.FailedTransient,
      transcriptDispositionReason: TranscriptSkipReason.EnvironmentUnavailable,
    }
  );
});

test("ISS-9884: the reason key is OMITTED, never null, when there is none", () => {
  const disclosure = buildLocalCloudSyncDisclosure(
    { known: true, pending: false },
    {
      available: true,
      verdict: {
        disposition: TranscriptDisposition.FailedTransient,
        reason: null,
      },
    }
  );

  assert.equal("transcriptDispositionReason" in disclosure, false);
});

async function detailWithBlobState(state: TranscriptMainBlobState) {
  return await getSharedAgentSessionDetail(
    fakeSource(["session-a"]),
    "session-a",
    {
      computeTargetId: TARGET,
      loadTranscriptBlobStates: () => Promise.resolve([state]),
    }
  );
}

test("ISS-9884: the desktop detail carries the paused verdict PAIR the list does", async () => {
  const detail = await detailWithBlobState(
    blobState({
      status: TranscriptSyncStatus.Dead,
      terminalSkipReason: TranscriptSkipReason.EnvironmentUnavailable,
    })
  );

  assert.equal(
    detail?.transcriptDisposition,
    TranscriptDisposition.FailedTransient
  );
  assert.equal(
    detail?.transcriptDispositionReason,
    TranscriptSkipReason.EnvironmentUnavailable
  );
});

test("ISS-9884: a retrying row's detail carries the same disposition and NO reason", async () => {
  const detail = await detailWithBlobState(
    blobState({ status: TranscriptSyncStatus.Failed })
  );

  assert.ok(detail);
  assert.equal(
    detail.transcriptDisposition,
    TranscriptDisposition.FailedTransient
  );
  assert.equal("transcriptDispositionReason" in detail, false);
});
