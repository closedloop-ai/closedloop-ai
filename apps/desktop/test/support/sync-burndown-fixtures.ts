import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY } from "../../src/main/agent-sync/agent-component-invocation-sync-constants.js";
import type { SignedInUserIdentity } from "../../src/main/util/user-identity.js";
import {
  OldestPendingBasis,
  type SyncLaneBurndown,
  SyncLaneDeadLetteredBasis,
  SyncLaneDrainState,
  SyncLaneId,
  SyncLaneRemainderBasis,
} from "../../src/shared/sync-burndown-contract.js";
import { OutboxStatus } from "../../src/shared/sync-lane-contract.js";

export const COMPUTE_TARGET_ID = "ct-1";
export const SESSION_SOURCE_KEY = "agent_sessions:ct-1";
export const DELIVERY_SOURCE_KEY = `${AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY}:ct-1`;
export const COMPONENT_SOURCE_KEY = "agent_components:v3:ct-1";

export const SAMPLE_NOW = "2026-08-06T12:00:00.000Z";

export type DbRun = { run(sql: string, ...params: unknown[]): Promise<void> };

export function burndownQuery(nowIso: string = SAMPLE_NOW) {
  return {
    sessionSourceKey: SESSION_SOURCE_KEY,
    invocationSourceKey: DELIVERY_SOURCE_KEY,
    invocationTemplateSourceKey: AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
    componentSourceKey: COMPONENT_SOURCE_KEY,
    transcriptComputeTargetId: COMPUTE_TARGET_ID,
    identity: null,
    nowIso,
  };
}

export function burndownLane(
  overrides: Partial<SyncLaneBurndown> = {}
): SyncLaneBurndown {
  return {
    lane: SyncLaneId.SessionMetadata,
    state: SyncLaneDrainState.Drained,
    resumeBlocked: false,
    itemsRemaining: 0,
    itemsRemainingIsLowerBound: false,
    readyItemsRemaining: null,
    unmeasuredRows: 0,
    bytesRemaining: 0,
    chunksRemaining: 0,
    deadLetteredCount: 0,
    deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
    remainderBasis: SyncLaneRemainderBasis.Counted,
    oldestPendingSinceIso: null,
    oldestPendingBasis: OldestPendingBasis.EnqueuedAt,
    oldestPendingAgeMs: null,
    tracksDurableCursor: true,
    durableCursorValue: "2026-08-06T10:00:00.000Z",
    durableCursorWrittenAtIso: "2026-08-06T10:00:01.000Z",
    durableCursorAgeMs: 1000,
    workCompletedSincePrevious: 0,
    bytesSentSincePrevious: 0,
    ...overrides,
  };
}

export async function seedOwedTemplateSession(
  db: DbRun,
  sessionId: string,
  owner?: SignedInUserIdentity
): Promise<void> {
  await db.run(
    "INSERT INTO sessions (id, status, user_id, organization_id) VALUES (?, ?, ?, ?)",
    sessionId,
    SESSION_STATUS.INACTIVE,
    owner?.userId ?? null,
    owner?.organizationId ?? null
  );
  await db.run(
    `INSERT INTO agent_component_invocation_sync_outbox
       (source_key, external_session_id, external_generation_id, part_index,
        part_count, part_hash, source_updated_at, data_revision, source_sequence,
        payload, status, attempt_count, next_attempt_at, last_error,
        created_at, updated_at)
     VALUES (?, ?, ?, 0, 1, ?, ?, 1, 1, '{"x":1}', ?, 0, NULL, NULL, ?, ?)`,
    AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
    sessionId,
    `${sessionId}-gen`,
    `${"a".repeat(63)}0`,
    "2026-08-01T00:00:00.000Z",
    OutboxStatus.Pending,
    "2026-08-01T00:00:00.000Z",
    "2026-08-01T00:00:00.000Z"
  );
  await db.run(
    `INSERT INTO agent_component_invocation_sync_cursors
       (source_key, external_session_id, external_generation_id,
        source_sequence, updated_at)
     VALUES (?, ?, ?, 1, ?)`,
    AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
    sessionId,
    `${sessionId}-gen`,
    "2026-08-01T00:00:00.000Z"
  );
}
