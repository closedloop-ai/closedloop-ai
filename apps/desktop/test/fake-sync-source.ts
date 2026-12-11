import type {
  SessionUpdateCursorRow,
  SessionWalkCursorRow,
} from "../src/main/agent-sync/agent-session-read-model.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { prepareAgentSessionPayload } from "../src/main/agent-sync/agent-session-sync-payload.js";
import type {
  AgentSessionOutboxEntry,
  AgentSessionSyncSource,
  PersistedSyncState,
  SessionOutboxEngineState,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import type { OutboxClearResult } from "../src/main/agent-sync/outbox-clear-result.js";
import type { PersistedLaneRun } from "../src/main/agent-sync/sync-cursor-state-source.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import { FakeSyncStateTable } from "./fake-sync-state-table.js";

export class FakeSyncSource implements AgentSessionSyncSource {
  private readonly sessions = new Map<string, SyncedAgentSession>();
  private readonly syncStateTable = new FakeSyncStateTable();
  readonly advanceCalls = this.syncStateTable.advanceCalls;
  readonly laneRunWrites = this.syncStateTable.laneRunWrites;
  findLocallyOversizedCallCount = 0;
  readonly findExistingSessionIdCalls: string[][] = [];
  listAllCursorCallCount = 0;
  listTopCursorCallCount = 0;
  loadSyncedSessionIds: string[][] = [];
  private readonly createdAtById = new Map<string, string>();
  readonly listUpdatedCursorCalls: Array<{
    sinceUpdatedAt: string;
    observedTopIds: readonly string[];
  }> = [];
  readonly tilingDebtOwed: string[] = [];
  readonly tilingDebtSettled: string[] = [];
  tilingRepairSweeps = 0;

  constructor(sessions: SyncedAgentSession[]) {
    for (const session of sessions) {
      this.upsert(session);
    }
  }

  upsert(session: SyncedAgentSession): void {
    this.sessions.set(session.externalSessionId, session);
  }

  deleteSession(id: string): void {
    this.sessions.delete(id);
  }

  seedSyncState(
    sourceKey: string,
    state: Omit<PersistedSyncState, "deadLetteredIds"> & {
      deadLetteredIds?: string[];
    }
  ): void {
    this.syncStateTable.seed(sourceKey, {
      ...state,
      deadLetteredIds: state.deadLetteredIds ?? [],
    });
  }

  loadSyncState(
    sourceKey: string
  ): PersistedSyncState | null | Promise<PersistedSyncState | null> {
    return this.persistedSyncState(sourceKey);
  }

  persistedSyncState(sourceKey: string): PersistedSyncState | null {
    return this.syncStateTable.load(sourceKey);
  }

  advanceSyncState(sourceKey: string, state: PersistedSyncState): void {
    this.syncStateTable.advance(sourceKey, state);
  }

  recordLaneGiveUp(sourceKey: string, gaveUpAt: string | null): void {
    this.syncStateTable.recordLaneGiveUp(sourceKey, gaveUpAt);
  }

  recordLaneRun(sourceKey: string, run: PersistedLaneRun): void {
    this.syncStateTable.recordLaneRun(sourceKey, run);
  }

  recordActivityTilingDebt(sessionIds: string[]): void {
    this.tilingDebtOwed.push(...sessionIds);
  }

  settleActivityTilingDebt(sessionIds: string[]): void {
    this.tilingDebtSettled.push(...sessionIds);
  }

  requeueOwedActivityTilings(): number {
    this.tilingRepairSweeps += 1;
    return 0;
  }

  readonly outbox = new Map<
    string,
    {
      sourceKey: string;
      id: string;
      status: string;
      reason?: string;
      attemptCount?: number;
      permanentAttemptCount?: number;
      deadLetterRecoveryCount?: number;
      nextAttemptAt?: string | null;
      laneStalledSince?: string | null;
    }
  >();

  private outboxKey(sourceKey: string, id: string): string {
    return `${sourceKey}\0${id}`;
  }

  enqueueOutboxEntries(
    sourceKey: string,
    entries: AgentSessionOutboxEntry[]
  ): void | Promise<void> {
    for (const entry of entries) {
      const key = this.outboxKey(sourceKey, entry.externalSessionId);
      if (!this.outbox.has(key)) {
        this.outbox.set(key, {
          sourceKey,
          id: entry.externalSessionId,
          status: "pending",
        });
      }
    }
  }

  clearOutboxEntries(
    sourceKey: string,
    ids: string[]
  ): OutboxClearResult | undefined | Promise<OutboxClearResult | undefined> {
    let deletedRowCount = 0;
    for (const id of ids) {
      if (this.outbox.delete(this.outboxKey(sourceKey, id))) {
        deletedRowCount += 1;
      }
    }
    return { deletedRowCount };
  }

  markOutboxDeadLettered(
    sourceKey: string,
    id: string,
    reason: string,
    attemptCount = 0,
    permanentAttemptCount: number | null = null,
    deadLetterRecoveryCount: number | null = null
  ): void {
    const key = this.outboxKey(sourceKey, id);
    this.outbox.set(key, {
      sourceKey,
      id,
      status: "dead_lettered",
      reason,
      attemptCount,
      permanentAttemptCount:
        permanentAttemptCount ??
        this.outbox.get(key)?.permanentAttemptCount ??
        0,
      deadLetterRecoveryCount:
        deadLetterRecoveryCount ??
        this.outbox.get(key)?.deadLetterRecoveryCount ??
        0,
      nextAttemptAt: null,
      laneStalledSince: this.outbox.get(key)?.laneStalledSince ?? null,
    });
  }

  reEnqueueRecoveredDeadLetter(
    sourceKey: string,
    id: string
  ): boolean | Promise<boolean> {
    const key = this.outboxKey(sourceKey, id);
    const existing = this.outbox.get(key);
    if (existing?.status !== "dead_lettered") {
      return true;
    }
    this.outbox.set(key, {
      sourceKey,
      id,
      status: "pending",
      attemptCount: 0,
      permanentAttemptCount: existing.permanentAttemptCount ?? 0,
      deadLetterRecoveryCount: existing.deadLetterRecoveryCount ?? 0,
      nextAttemptAt: null,
      laneStalledSince: null,
    });
    return true;
  }

  recordOutboxRetry(
    sourceKey: string,
    id: string,
    attemptCount: number,
    nextAttemptAt: string,
    reason: string,
    laneStalledSince: string | null,
    permanentAttemptCount: number | null = null
  ): void {
    const key = this.outboxKey(sourceKey, id);
    const existing = this.outbox.get(key);
    this.outbox.set(key, {
      sourceKey,
      id,
      status: existing?.status ?? "pending",
      reason,
      attemptCount,
      permanentAttemptCount:
        permanentAttemptCount ?? existing?.permanentAttemptCount ?? 0,
      deadLetterRecoveryCount: existing?.deadLetterRecoveryCount ?? 0,
      nextAttemptAt,
      laneStalledSince,
    });
  }

  clearOutboxLaneStall(sourceKey: string, ids: string[]): void {
    for (const id of ids) {
      const key = this.outboxKey(sourceKey, id);
      const existing = this.outbox.get(key);
      if (existing?.status !== "pending") {
        continue;
      }
      this.outbox.set(key, { ...existing, laneStalledSince: null });
    }
  }

  loadPendingOutboxIds(sourceKey: string): string[] | Promise<string[]> {
    return this.pendingOutboxIds(sourceKey);
  }

  pendingOutboxIds(sourceKey: string): string[] {
    return [...this.outbox.values()]
      .filter((row) => row.sourceKey === sourceKey && row.status === "pending")
      .map((row) => row.id);
  }

  loadPendingSessionOutboxEngineState(
    sourceKey: string
  ): SessionOutboxEngineState[] | Promise<SessionOutboxEngineState[]> {
    return [...this.outbox.values()]
      .filter(
        (row) =>
          row.sourceKey === sourceKey &&
          ((row.status === OutboxStatus.Pending &&
            ((row.attemptCount ?? 0) > 0 ||
              (row.permanentAttemptCount ?? 0) > 0 ||
              (row.deadLetterRecoveryCount ?? 0) > 0 ||
              row.laneStalledSince != null)) ||
            (row.status === OutboxStatus.DeadLettered &&
              (row.deadLetterRecoveryCount ?? 0) > 0))
      )
      .map((row) =>
        row.status === OutboxStatus.DeadLettered
          ? {
              id: row.id,
              status: OutboxStatus.DeadLettered,
              attemptCount: 0,
              permanentAttemptCount: 0,
              deadLetterRecoveryCount: row.deadLetterRecoveryCount ?? 0,
              nextAttemptAt: null,
              lastError: null,
              laneStalledSince: null,
            }
          : {
              id: row.id,
              attemptCount: row.attemptCount ?? 0,
              permanentAttemptCount: row.permanentAttemptCount ?? 0,
              deadLetterRecoveryCount: row.deadLetterRecoveryCount ?? 0,
              nextAttemptAt: row.nextAttemptAt ?? null,
              lastError: row.reason ?? null,
              laneStalledSince: row.laneStalledSince ?? null,
            }
      );
  }

  markOutboxWithheld(sourceKey: string, ids: string[]): void {
    for (const id of ids) {
      const key = this.outboxKey(sourceKey, id);
      const existing = this.outbox.get(key);
      if (existing?.status !== OutboxStatus.Pending) {
        continue;
      }
      this.outbox.set(key, {
        sourceKey,
        id,
        status: OutboxStatus.Withheld,
        attemptCount: 0,
        permanentAttemptCount: 0,
        deadLetterRecoveryCount: 0,
        nextAttemptAt: null,
      });
    }
  }

  rePendWithheldOutbox(sourceKey: string, ids: string[]): void {
    for (const id of ids) {
      const key = this.outboxKey(sourceKey, id);
      if (this.outbox.get(key)?.status !== OutboxStatus.Withheld) {
        continue;
      }
      this.outbox.set(key, {
        sourceKey,
        id,
        status: OutboxStatus.Pending,
        attemptCount: 0,
        permanentAttemptCount: 0,
        deadLetterRecoveryCount: 0,
        nextAttemptAt: null,
        laneStalledSince: null,
      });
    }
  }

  withheldOutboxIds(sourceKey: string): string[] {
    return [...this.outbox.values()]
      .filter(
        (row) =>
          row.sourceKey === sourceKey && row.status === OutboxStatus.Withheld
      )
      .map((row) => row.id);
  }

  seedOutbox(sourceKey: string, id: string, status = "pending"): void {
    this.outbox.set(this.outboxKey(sourceKey, id), {
      sourceKey,
      id,
      status,
    });
  }

  listAllSessionCursorRows():
    | SessionWalkCursorRow[]
    | Promise<SessionWalkCursorRow[]> {
    this.listAllCursorCallCount += 1;
    return this.cursorRows();
  }

  listTopSessionCursorRows() {
    this.listTopCursorCallCount += 1;
    const rows = this.cursorRows();
    const topUpdatedAt = rows[0]?.updated_at;
    return topUpdatedAt
      ? rows.filter((row) => row.updated_at === topUpdatedAt)
      : [];
  }

  listUpdatedSessionCursorRows(
    sinceUpdatedAt: string,
    observedTopIds: readonly string[]
  ): SessionUpdateCursorRow[] | Promise<SessionUpdateCursorRow[]> {
    this.listUpdatedCursorCalls.push({ sinceUpdatedAt, observedTopIds });
    const observed = new Set(observedTopIds);
    return this.cursorRows().filter(
      (row) =>
        row.updated_at > sinceUpdatedAt ||
        (row.updated_at === sinceUpdatedAt && !observed.has(row.id))
    );
  }

  setCreatedAt(id: string, createdAt: string): void {
    this.createdAtById.set(id, createdAt);
  }

  loadSyncedSessions(ids: string[]) {
    this.loadSyncedSessionIds.push(ids);
    return ids
      .map((id) => this.sessions.get(id))
      .filter((session): session is SyncedAgentSession => Boolean(session));
  }

  findExistingSessionIds(ids: string[]): string[] | Promise<string[]> {
    this.findExistingSessionIdCalls.push(ids);
    return ids.filter((id) => this.sessions.has(id));
  }

  findLocallyOversizedSessions(
    ids: string[],
    maxBytes: number
  ):
    | { id: string; payloadBytes: number }[]
    | Promise<{ id: string; payloadBytes: number }[]> {
    this.findLocallyOversizedCallCount += 1;
    return ids.flatMap((id) => {
      const session = this.sessions.get(id);
      if (!session) {
        return [];
      }
      const prepared = prepareAgentSessionPayload(session, maxBytes);
      return prepared.kind === "dead-letter"
        ? [{ id, payloadBytes: prepared.payloadBytes }]
        : [];
    });
  }

  private cursorRows() {
    return [...this.sessions.values()]
      .map((session) => ({
        id: session.externalSessionId,
        updated_at: session.updatedAt,
        created_at: this.createdAtById.get(session.externalSessionId) ?? null,
      }))
      .sort(
        (a, b) =>
          b.updated_at.localeCompare(a.updated_at) || b.id.localeCompare(a.id)
      );
  }
}

export function makeSyncedSession(
  id: string,
  updatedAt: string,
  events: SyncedAgentSession["events"] = []
): SyncedAgentSession {
  return {
    externalSessionId: id,
    status: "completed",
    harness: "codex",
    cwd: `/workspace/${id}`,
    startedAt: "2026-06-08T12:00:00.000Z",
    updatedAt,
    agents: [],
    events,
    tokenUsageByModel: [
      {
        model: "gpt-5",
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCostUsd: 0.001,
      },
    ],
  };
}
