import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import type { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { isSealedDataRevision } from "../../shared/data-revision-contract.js";
import { errorMessage } from "../diagnostics/component-sync-diagnostics.js";
import {
  DesktopSyncBatchOutcome,
  type SessionSyncBatchEvent,
} from "../telemetry/app-otel-runtime.js";
import {
  isForeignOwnedSession,
  type SignedInUserIdentity,
} from "../util/user-identity.js";
import {
  SENTINEL_REVISION_BACKOFF_MS,
  SESSION_PAYLOAD_BYTE_CAP,
} from "./agent-session-sync-backoff-policy.js";
import type { SyncedAgentSession } from "./agent-session-sync-contract.js";
import type { PendingChunkDiscard } from "./agent-session-sync-pending-chunks.js";
import { formatBytes } from "./agent-session-sync-service-helpers.js";
import {
  applyValidationFailure,
  type ValidationFailureDeps,
} from "./agent-session-sync-validation-failure.js";
import { OutboxResumeOutcome } from "./session-outbox-engine-state.js";
import { readPendingOutboxIds } from "./sync-source-reply-boundary.js";
import { syncedSessionIsSubstantive } from "./synced-session-substantive.js";

export type SessionDispositionDeps = {
  nextRetryAfterMs: Map<string, number>;
  noteSentinelDeferred: (ids: readonly string[]) => void;
  clearFailureStateForId: (id: string) => void;
  markDeadLettered: (id: string, recoverable: boolean, reason: string) => void;
  dequeue: (syncMode: AgentSessionSyncMode, ids: string[]) => void;
  queueSizes: () => {
    incremental: number;
    backfill: number;
    deadLettered: number;
  };
  logWarn: (message: string) => void;
  logInfo: (message: string) => void;
  emitDeadLetterTelemetry: (input: SessionSyncBatchEvent) => void;
  persistCursorIfCaughtUp: () => void;
  scheduleImmediateDrainIfReadyWorkRemains: () => void;
  isTracked: (id: string) => boolean;
  feedIntoBackfillQueue: (ids: string[]) => number;
  onDurableWorkQueued: () => void;
  parkForeignOutboxRows: () => void;
  markOutboxWithheld: (ids: string[]) => void;
  isCurrentSourceState: () => boolean;
  readSourceKey: () => string | null;
};

function remainingSuffix(deps: SessionDispositionDeps): string {
  const sizes = deps.queueSizes();
  return `remaining incremental=${sizes.incremental} backfill=${sizes.backfill} deadLettered=${sizes.deadLettered}`;
}

export function retainUnprovenCandidates(
  config: { ids: string[]; observation: string; backoffMs: number },
  deps: SessionDispositionDeps
): void {
  deferCandidatesBehindDeadline(
    { ids: config.ids, backoffMs: config.backoffMs },
    deps,
    () =>
      deps.logWarn(
        `withheld ${config.ids.length} agent session(s) from disposal — ${config.observation}; ` +
          `they stay queued and will be retried; ids: ${config.ids.join(", ")}; ` +
          remainingSuffix(deps)
      )
  );
}

export function dropAbsentCandidates(
  config: {
    syncMode: AgentSessionSyncMode;
    ids: string[];
    observation: string;
  },
  deps: SessionDispositionDeps
): void {
  if (config.ids.length === 0) {
    return;
  }
  for (const id of config.ids) {
    deps.clearFailureStateForId(id);
    deps.markDeadLettered(id, false, SyncReason.Unhydratable);
  }
  deps.dequeue(config.syncMode, config.ids);
  deps.logWarn(
    `dropped ${config.ids.length} agent session(s) with no row in the local store — ${config.observation}; ` +
      `ids: ${config.ids.join(", ")}; ${remainingSuffix(deps)}`
  );
  deps.emitDeadLetterTelemetry({
    outcome: DesktopSyncBatchOutcome.DeadLetter,
    payloadBytes: 0,
    reason: SyncReason.Unhydratable,
  });
  deps.persistCursorIfCaughtUp();
  deps.scheduleImmediateDrainIfReadyWorkRemains();
}

export function dropIdleCandidates(
  config: { syncMode: AgentSessionSyncMode; ids: string[] },
  deps: SessionDispositionDeps
): void {
  dropWithheldCandidates(
    config,
    deps,
    (sizes) =>
      `withheld ${config.ids.length} idle (0-turn/0-token/no-tool) agent session(s) from cloud sync — ` +
      "nothing is owed until substantive activity bumps updated_at; " +
      `remaining incremental=${sizes.incremental} backfill=${sizes.backfill}`,
    () => deps.markOutboxWithheld(config.ids)
  );
}

export function withholdNonUploadableCandidates(
  config: {
    syncMode: AgentSessionSyncMode;
    sessions: SyncedAgentSession[];
    identity: SignedInUserIdentity | null;
  },
  deps: SessionDispositionDeps
): SyncedAgentSession[] {
  let retained = config.sessions;
  const identity = config.identity;
  if (identity) {
    const foreignIds: string[] = [];
    retained = retained.filter((session) => {
      if (isForeignOwnedSession(session, identity)) {
        foreignIds.push(session.externalSessionId);
        return false;
      }
      return true;
    });
    dropForeignOwnedCandidates(
      { syncMode: config.syncMode, ids: foreignIds },
      deps
    );
  }
  const idleIds: string[] = [];
  retained = retained.filter((session) => {
    if (syncedSessionIsSubstantive(session)) {
      return true;
    }
    idleIds.push(session.externalSessionId);
    return false;
  });
  dropIdleCandidates({ syncMode: config.syncMode, ids: idleIds }, deps);
  return retained;
}

export function dropForeignOwnedCandidates(
  config: { syncMode: AgentSessionSyncMode; ids: string[] },
  deps: SessionDispositionDeps
): void {
  dropWithheldCandidates(
    config,
    deps,
    (sizes) =>
      `withheld ${config.ids.length} agent session(s) owned by another account from cloud sync — ` +
      "they will sync when their own environment is active; " +
      `remaining incremental=${sizes.incremental} backfill=${sizes.backfill}`,
    () => deps.parkForeignOutboxRows()
  );
}

function dropWithheldCandidates(
  config: { syncMode: AgentSessionSyncMode; ids: string[] },
  deps: SessionDispositionDeps,
  describe: (sizes: ReturnType<SessionDispositionDeps["queueSizes"]>) => string,
  onDequeued?: () => void
): void {
  if (config.ids.length === 0) {
    return;
  }
  for (const id of config.ids) {
    deps.clearFailureStateForId(id);
  }
  deps.dequeue(config.syncMode, config.ids);
  deps.logInfo(describe(deps.queueSizes()));
  onDequeued?.();
  deps.persistCursorIfCaughtUp();
  deps.scheduleImmediateDrainIfReadyWorkRemains();
}

export function deadLetterOversizedLocalSession(
  config: {
    syncMode: AgentSessionSyncMode;
    sessionId: string;
    payloadBytes: number;
  },
  deps: SessionDispositionDeps
): void {
  if (!deps.isCurrentSourceState()) {
    return;
  }
  deps.clearFailureStateForId(config.sessionId);
  deps.markDeadLettered(config.sessionId, false, SyncReason.LocallyOversized);
  deps.dequeue(config.syncMode, [config.sessionId]);
  deps.logWarn(
    "dead-lettered 1 locally oversized agent session before cloud sync " +
      `(payload ~${formatBytes(config.payloadBytes)} exceeds ${formatBytes(SESSION_PAYLOAD_BYTE_CAP)} after chunking); ` +
      `ids: ${config.sessionId}; ${remainingSuffix(deps)}`
  );
  deps.emitDeadLetterTelemetry({
    outcome: DesktopSyncBatchOutcome.DeadLetter,
    payloadBytes: config.payloadBytes,
    reason: SyncReason.LocallyOversized,
  });
  deps.persistCursorIfCaughtUp();
  deps.scheduleImmediateDrainIfReadyWorkRemains();
}

export function requeueUntrackedOutboxIds(
  pendingIds: readonly string[],
  deps: SessionDispositionDeps
): void {
  const untracked = pendingIds.filter((id) => !deps.isTracked(id));
  if (untracked.length === 0 || deps.feedIntoBackfillQueue(untracked) === 0) {
    return;
  }
  deps.onDurableWorkQueued();
  deps.logWarn(
    `reconciled ${untracked.length} pending outbox row(s) that neither queue was tracking back onto the backfill lane — ` +
      "they were owed to the cloud and nothing was going to select them; " +
      `ids: ${untracked.join(", ")}`
  );
  deps.scheduleImmediateDrainIfReadyWorkRemains();
}

export async function reconcilePendingOutbox(
  loadPendingIds: () => unknown,
  isCurrentSourceState: () => boolean,
  deps: SessionDispositionDeps
): Promise<void> {
  try {
    const pendingIds = readPendingOutboxIds(await loadPendingIds());
    if (pendingIds === undefined) {
      deps.logWarn(
        "pending-outbox reconciliation read a reply this build cannot parse; nothing was reconciled and the next idle tick re-reads"
      );
      return;
    }
    if (!isCurrentSourceState()) {
      return;
    }
    requeueUntrackedOutboxIds(pendingIds, deps);
  } catch (error) {
    deps.logWarn(
      `pending-outbox reconciliation failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

export type OutboxReconcileGate = {
  enabled: boolean;
  sourceKey: string | null;
  hasPendingChunks: boolean;
  inFlight: boolean;
  setInFlight: (value: boolean) => void;
  hasProbe: boolean;
  loadPendingIds: (sourceKey: string) => unknown;
};

export async function reconcilePendingOutboxIfIdle(
  gate: OutboxReconcileGate,
  deps: SessionDispositionDeps
): Promise<void> {
  const sizes = deps.queueSizes();
  const sourceKey = gate.sourceKey;
  if (
    !(gate.enabled && sourceKey && gate.hasProbe) ||
    gate.inFlight ||
    gate.hasPendingChunks ||
    sizes.incremental > 0 ||
    sizes.backfill > 0
  ) {
    return;
  }
  gate.setInFlight(true);
  try {
    await reconcilePendingOutbox(
      () => gate.loadPendingIds(sourceKey),
      () => deps.isCurrentSourceState() && deps.readSourceKey() === sourceKey,
      deps
    );
  } finally {
    gate.setInFlight(false);
  }
}

/**
 * ISS-6067: the FEA-3473 resume re-enqueue — read the durable outbox for the
 * identity just hydrated and feed the un-acked prefix onto the backfill lane —
 * guarded across its await.
 *
 * This is the THIRD call site of the use-after-reset class ISS-6031 fixed, and
 * the one it deliberately left alone. It is worse than the two that were fixed,
 * for two reasons. It is AWAITED rather than fire-and-forget, so it sits
 * directly in the resume path. And the queue it repopulates SURVIVES a `stop()`:
 * the next hydration clears source-derived state only when it had a previously
 * hydrated identity, and a stop nulls that, so ids read under the old identity
 * stay queued and upload under whatever resumes.
 *
 * Both halves of the guard are load-bearing, and neither subsumes the other:
 *
 *  - `isCurrentSourceState` carries the pass token AND the source-state
 *    generation, so it catches a `stop()` / `resetSourceState()`. The live
 *    identity is unchanged in that case, so the source-key half cannot see it.
 *  - `readLiveSourceKey` catches a compute-target/account switch, which changes
 *    the identity WITHOUT bumping the generation — nothing resets on a bare
 *    target flip. The generation half alone therefore lets exactly the
 *    wrong-account case through: ids selected under the previous target,
 *    enqueued against the newly-resolved one.
 *
 * `readLiveSourceKey` is passed in rather than reusing `deps.readSourceKey`, and
 * that difference is load-bearing: `deps.readSourceKey` reports the HYDRATED
 * identity, which this caller assigned earlier in this same pass, so comparing
 * it here compares `sourceKey` against itself and can never fire. The sibling
 * idle-tick guard can use it because its capture predates the hydration that
 * moves it. Substituting it here silently disables the account-switch half.
 *
 * Discarding never drops work, but ONLY because the caller re-arms it: this
 * answers a non-`Seeded` outcome so the caller can un-hydrate the identity. That
 * is load-bearing rather than tidy. The guard also closes over `shouldRun()` and
 * over a compute target that reads back `null` while the socket is down, so it
 * fires on a transient disconnect — no `stop()`, no identity change, nothing to
 * clear `hydratedSourceKey`. Left hydrated, the once-per-identity resume read
 * would never run again in this process, and the FEA-3473 un-acked prefix would
 * wait on `reconcilePendingOutboxIfIdle`, which is gated on
 * `historicalBackfillEnabled` and therefore absent under
 * `start({ historicalBackfill: false })`. The rows stay `pending` either way —
 * nothing here writes to the outbox — so re-arming is all that is required.
 *
 * ISS-9823 widened the answer from a boolean, because the caller could not tell
 * a FAULT from a RACE and both arrived as `false`. A superseded identity is an
 * ordinary account or compute-target switch; a thrown or unreadable reply is a
 * durable read that is failing. Reporting the second requires not reporting the
 * first, so the distinction has to survive this return rather than be inferred
 * downstream from a boolean that already lost it.
 *
 * @returns {@link OutboxResumeOutcome.Seeded} when the ids were fed under a
 * still-current identity (or there were none to feed);
 * {@link OutboxResumeOutcome.Discarded} when a superseded identity dropped the
 * read — including a read that threw or answered unreadably AFTER the identity
 * moved, since a switch can be what broke it;
 * {@link OutboxResumeOutcome.ReadFailed} when the read threw or answered a shape
 * this build cannot parse while the identity was still held. On EITHER
 * non-`Seeded` answer the caller MUST NOT treat this identity as hydrated.
 */
export async function requeueResumeOutboxIds(
  config: {
    sourceKey: string;
    loadPendingIds: () => unknown;
    readLiveSourceKey: () => string | null;
  },
  deps: SessionDispositionDeps
): Promise<OutboxResumeOutcome> {
  const identityHeld = () =>
    deps.isCurrentSourceState() &&
    config.readLiveSourceKey() === config.sourceKey;
  const answerFailedRead = (faultMessage: string): OutboxResumeOutcome => {
    if (identityHeld()) {
      deps.logWarn(faultMessage);
      return OutboxResumeOutcome.ReadFailed;
    }
    deps.logInfo(
      "dropped a failed pending-outbox resume read taken under a superseded source state; the identity is left un-hydrated so a later pass re-reads it"
    );
    return OutboxResumeOutcome.Discarded;
  };
  let reply: unknown;
  try {
    reply = await config.loadPendingIds();
  } catch (error) {
    return answerFailedRead(
      `failed to load pending outbox on resume: ${errorMessage(error)}`
    );
  }
  const pendingIds = readPendingOutboxIds(reply);
  if (pendingIds === undefined) {
    return answerFailedRead(
      "the durable pending outbox answered a shape this build cannot read on resume; the identity is left un-hydrated so a later pass re-reads it"
    );
  }
  if (!identityHeld()) {
    deps.logInfo(
      `discarded ${pendingIds.length} resumed outbox id(s) read under a superseded source state; the identity is left un-hydrated so a later pass re-reads them`
    );
    return OutboxResumeOutcome.Discarded;
  }
  const requeued = deps.feedIntoBackfillQueue(pendingIds);
  if (requeued === 0) {
    return OutboxResumeOutcome.Seeded;
  }
  deps.onDurableWorkQueued();
  deps.logInfo(
    `re-enqueued ${requeued} un-acked agent session(s) from the durable outbox on resume`
  );
  return OutboxResumeOutcome.Seeded;
}

export function deferSentinelRevisionCandidates(
  config: { sessions: SyncedAgentSession[] },
  deps: SessionDispositionDeps
): SyncedAgentSession[] {
  const deferredIds: string[] = [];
  const retained = config.sessions.filter((session) => {
    if (isSealedDataRevision(session.dataRevision)) {
      return true;
    }
    deferredIds.push(session.externalSessionId);
    return false;
  });
  deferCandidatesBehindDeadline(
    { ids: deferredIds, backoffMs: SENTINEL_REVISION_BACKOFF_MS },
    deps,
    () =>
      deps.logInfo(
        `deferred ${deferredIds.length} agent session(s) whose data_revision is a mid-derivation sentinel (< 1) — ` +
          "they stay queued (outbox pending) and re-send once the real revision is sealed; " +
          `ids: ${deferredIds.join(", ")}; ${remainingSuffix(deps)}`
      )
  );
  deps.noteSentinelDeferred(deferredIds);
  return retained;
}

export function screenUploadableCandidates(
  config: {
    syncMode: AgentSessionSyncMode;
    sessions: SyncedAgentSession[];
    identity: SignedInUserIdentity | null;
  },
  deps: SessionDispositionDeps
): SyncedAgentSession[] {
  const retained = withholdNonUploadableCandidates(config, deps);
  return deferSentinelRevisionCandidates({ sessions: retained }, deps);
}

function deferCandidatesBehindDeadline(
  config: { ids: string[]; backoffMs: number },
  deps: SessionDispositionDeps,
  log: () => void
): void {
  if (config.ids.length === 0) {
    return;
  }
  const retryDeadline = Date.now() + config.backoffMs;
  for (const id of config.ids) {
    deps.nextRetryAfterMs.set(id, retryDeadline);
  }
  log();
  deps.scheduleImmediateDrainIfReadyWorkRemains();
}

export type PendingChunkDiscardPersistence = Pick<
  SessionDispositionDeps,
  | "queueSizes"
  | "persistCursorIfCaughtUp"
  | "scheduleImmediateDrainIfReadyWorkRemains"
>;

export function applyPendingChunkDiscard(
  transition: PendingChunkDiscard,
  deps: ValidationFailureDeps,
  dispositions: PendingChunkDiscardPersistence
): void {
  if (transition.kind === "reject-oversized") {
    const deadLetteredBefore = dispositions.queueSizes().deadLettered;
    applyValidationFailure(
      {
        syncMode: transition.syncMode,
        ids: [transition.sessionId],
        payloadBytes: transition.chunkBytes,
        multiPartEnvelope: true,
      },
      deps
    );
    if (dispositions.queueSizes().deadLettered > deadLetteredBefore) {
      dispositions.persistCursorIfCaughtUp();
      dispositions.scheduleImmediateDrainIfReadyWorkRemains();
    }
    return;
  }
  deps.logInfo(
    `discarding ${transition.chunkCount} sized chunk(s) for session ${transition.sessionId} after a sync capability downgrade (compression/activity-chunking) or a data-sync level change; ` +
      "re-preparing under the current capabilities and level on the next tick"
  );
}
