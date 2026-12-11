import type { PersistedLaneRunRead } from "../sync/lane-run-policy.js";
import { reportLaneStallClockAnomaly } from "../telemetry/sync-lane-stall-clock-telemetry.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import { adoptStrandedOutboxRows } from "./adopt-stranded-outbox-rows.js";
import {
  requeueResumeOutboxIds,
  type SessionDispositionDeps,
} from "./agent-session-sync-dispositions.js";
import type {
  AgentSessionSyncSource,
  PersistedSyncState,
  SessionOutboxEngineState,
  SyncContractCapabilities,
} from "./agent-session-sync-source.js";
import { readPersistedSyncState } from "./persisted-sync-state-reply-boundary.js";
import {
  OutboxResumeOutcome,
  resumeSessionOutboxEngineState,
  type SessionOutboxEngineCounters,
} from "./session-outbox-engine-state.js";

export type HydrationRetryCounters = SessionOutboxEngineCounters & {
  nextRetryAfterMs: Map<string, number>;
  laneStalledSinceMsById: Map<string, number>;
  deadLetterRecoveryCountById: Map<string, number>;
  ackOmittedCycleById: Map<string, number>;
};

export type PersistedCursorHydrationDeps = {
  source: AgentSessionSyncSource;
  isCurrentSourceState: () => boolean;
  resolveLiveSourceKey: () => string | null;
  readContract: () => SyncContractCapabilities;
  readHydratedSourceKey: () => string | null;
  setHydratedSourceKey: (sourceKey: string | null) => void;
  readSourceDerivedStateKey: () => string | null;
  setSourceDerivedStateKey: (sourceKey: string | null) => void;
  clearSourceDerivedState: () => void;
  syncOptions: {
    getSyncIdentity?: () => SignedInUserIdentity | null;
    getActiveEnvironmentKey?: () => string | null;
    onResumeOutcome?: (outcome: OutboxResumeOutcome) => void;
  };
  applyResumedCursor: (
    observedTopUpdatedAt: string,
    observedIdsAtTopUpdatedAt: readonly string[]
  ) => void;
  adoptLaneRun: (persisted: PersistedLaneRunRead | null | undefined) => void;
  deadLetteredIds: Map<string, number>;
  enforceDeadLetterCap: () => void;
  dispositionDeps: () => SessionDispositionDeps;
  retryCounters: HydrationRetryCounters;
  logInfo: (message: string) => void;
  logWarn: (message: string) => void;
};

export async function hydratePersistedCursor(
  deps: PersistedCursorHydrationDeps
): Promise<OutboxResumeOutcome> {
  const { source } = deps;
  const sourceKey = deps.resolveLiveSourceKey();
  const hydratedOnEntry = deps.readHydratedSourceKey();
  if (sourceKey === hydratedOnEntry) {
    return OutboxResumeOutcome.Seeded;
  }
  let ownedMarker = hydratedOnEntry;
  const reArm = () => {
    if (deps.readHydratedSourceKey() === ownedMarker) {
      deps.setHydratedSourceKey(null);
    }
  };
  const derivedStateKey = deps.readSourceDerivedStateKey();
  if (derivedStateKey !== null && derivedStateKey !== sourceKey) {
    deps.clearSourceDerivedState();
  }
  await adoptStrandedOutboxRows(source, sourceKey, deps.syncOptions);
  if (!deps.isCurrentSourceState()) {
    reArm();
    return OutboxResumeOutcome.Discarded;
  }
  if (!(sourceKey && source.loadSyncState)) {
    deps.setHydratedSourceKey(sourceKey);
    deps.setSourceDerivedStateKey(sourceKey);
    return OutboxResumeOutcome.Seeded;
  }
  const persisted = readPersistedSyncState(
    await source.loadSyncState(sourceKey, deps.readContract())
  );
  if (!deps.isCurrentSourceState()) {
    reArm();
    return OutboxResumeOutcome.Discarded;
  }
  deps.setHydratedSourceKey(sourceKey);
  ownedMarker = sourceKey;
  deps.setSourceDerivedStateKey(sourceKey);
  deps.adoptLaneRun(persisted);
  if (persisted?.observedTopUpdatedAt) {
    applyResumedCursor(deps, persisted, persisted.observedTopUpdatedAt);
  }

  return await resumeDurableOutboxState(deps, sourceKey, reArm);
}

function applyResumedCursor(
  deps: PersistedCursorHydrationDeps,
  persisted: PersistedSyncState,
  observedTopUpdatedAt: string
): void {
  deps.applyResumedCursor(
    observedTopUpdatedAt,
    persisted.observedIdsAtTopUpdatedAt
  );
  const deadLetteredIds = persisted.deadLetteredIds ?? [];
  for (const id of deadLetteredIds) {
    if (!deps.deadLetteredIds.has(id)) {
      deps.deadLetteredIds.set(id, Number.POSITIVE_INFINITY);
    }
  }
  deps.enforceDeadLetterCap();
  const deadLetterSuffix =
    deadLetteredIds.length > 0
      ? ` and set ${deadLetteredIds.length} dead-lettered session(s) aside for later`
      : "";
  deps.logInfo(
    `resumed agent-session sync from persisted cursor (${persisted.observedIdsAtTopUpdatedAt.length} id(s) at top) — skipping full backfill${deadLetterSuffix}`
  );
}

async function resumeDurableOutboxState(
  deps: PersistedCursorHydrationDeps,
  sourceKey: string,
  reArm: () => void
): Promise<OutboxResumeOutcome> {
  const { source } = deps;
  if (source.loadPendingOutboxIds) {
    const resumed = await requeueResumeOutboxIds(
      {
        sourceKey,
        loadPendingIds: () => source.loadPendingOutboxIds?.(sourceKey),
        readLiveSourceKey: deps.resolveLiveSourceKey,
      },
      deps.dispositionDeps()
    );
    if (resumed !== OutboxResumeOutcome.Seeded) {
      reArm();
      return resumed;
    }
  }

  const loadPendingSessionOutboxEngineState =
    selectPendingSessionOutboxEngineStateLoader(source);
  if (!loadPendingSessionOutboxEngineState) {
    return OutboxResumeOutcome.Seeded;
  }
  const counters = deps.retryCounters;
  const { outcome } = await resumeSessionOutboxEngineState(
    () => loadPendingSessionOutboxEngineState(sourceKey),
    {
      counters,
      nextRetryAfterMs: counters.nextRetryAfterMs,
      laneStalledSinceMsById: counters.laneStalledSinceMsById,
      deadLetterRecoveryCountById: counters.deadLetterRecoveryCountById,
      ackOmittedCycleById: counters.ackOmittedCycleById,
      deadLetteredIds: deps.deadLetteredIds,
      logInfo: deps.logInfo,
      logWarn: deps.logWarn,
      reportInvalidStallClock: reportLaneStallClockAnomaly,
    },
    deps.isCurrentSourceState
  );
  if (RESUME_OUTCOME_ABANDONS_THE_PASS[outcome]) {
    reArm();
    return outcome;
  }
  if (!deps.isCurrentSourceState()) {
    reArm();
    return OutboxResumeOutcome.Discarded;
  }
  return OutboxResumeOutcome.Seeded;
}

const RESUME_OUTCOME_ABANDONS_THE_PASS: Record<OutboxResumeOutcome, boolean> = {
  [OutboxResumeOutcome.Seeded]: false,
  [OutboxResumeOutcome.Discarded]: false,
  [OutboxResumeOutcome.ReadFailed]: true,
};

export async function hydratePersistedCursorForPass(
  deps: PersistedCursorHydrationDeps
): Promise<boolean> {
  let outcome: OutboxResumeOutcome;
  try {
    outcome = await hydratePersistedCursor(deps);
  } catch (error) {
    deps.syncOptions.onResumeOutcome?.(answerThrownHydration(deps));
    throw error;
  }
  deps.syncOptions.onResumeOutcome?.(outcome);
  return outcome === OutboxResumeOutcome.Seeded;
}

function answerThrownHydration(
  deps: PersistedCursorHydrationDeps
): OutboxResumeOutcome {
  if (deps.isCurrentSourceState()) {
    return OutboxResumeOutcome.ReadFailed;
  }
  return OutboxResumeOutcome.Discarded;
}

type LoadPendingSessionOutboxEngineState = (
  sourceKey: string
) => SessionOutboxEngineState[] | Promise<SessionOutboxEngineState[]>;

function selectPendingSessionOutboxEngineStateLoader(
  source: AgentSessionSyncSource
): LoadPendingSessionOutboxEngineState | null {
  if (source.loadPendingOutboxRetryState) {
    return (sourceKey) => source.loadPendingOutboxRetryState?.(sourceKey) ?? [];
  }
  return source.loadPendingSessionOutboxEngineState
    ? (sourceKey) =>
        source.loadPendingSessionOutboxEngineState?.(sourceKey) ?? []
    : null;
}
