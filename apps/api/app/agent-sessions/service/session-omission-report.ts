import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import type { UpsertSessionsContext } from "./records";
import { boundSampledIdentifier } from "./sampled-identifier";
import type { UpsertSessionSliceResult } from "./session-slice-result";
import { SessionSyncMetric } from "./session-sync-metrics";
import {
  SessionGateHoldReason,
  type SessionHoldReason,
  WireDataRevisionSkipReason,
} from "./wire-data-revision";

export const SessionOmissionCause = {
  ForeignChunk: "foreign_chunk",
  RevisionPending: "revision_pending",
  RevisionTooNew: "revision_too_new",
  SequenceAssembling: "sequence_assembling",
  SliceThrew: "slice_threw",
  MonitoredActivityRetryRequired: "monitored_activity_retry_required",
  BudgetDeferred: "budget_deferred",
  Unattributed: "unattributed",
} as const;
export type SessionOmissionCause =
  (typeof SessionOmissionCause)[keyof typeof SessionOmissionCause];

export const MAX_OMITTED_SESSION_IDS_PER_CAUSE = 20;

const OMISSION_LOG_MESSAGE =
  "Desktop agent sessions withheld from the ack echo";

const OmissionLogLevel = {
  Warn: "warn",
  Debug: "debug",
} as const;
type OmissionLogLevel =
  (typeof OmissionLogLevel)[keyof typeof OmissionLogLevel];

const OMISSION_CAUSE_LOG_LEVEL: Record<SessionOmissionCause, OmissionLogLevel> =
  {
    [SessionOmissionCause.ForeignChunk]: OmissionLogLevel.Debug,
    [SessionOmissionCause.RevisionPending]: OmissionLogLevel.Debug,
    [SessionOmissionCause.RevisionTooNew]: OmissionLogLevel.Debug,
    [SessionOmissionCause.SequenceAssembling]: OmissionLogLevel.Debug,
    [SessionOmissionCause.BudgetDeferred]: OmissionLogLevel.Debug,
    [SessionOmissionCause.SliceThrew]: OmissionLogLevel.Warn,
    [SessionOmissionCause.MonitoredActivityRetryRequired]:
      OmissionLogLevel.Warn,
    [SessionOmissionCause.Unattributed]: OmissionLogLevel.Warn,
  };

type SessionOmissionBucket = {
  cause: SessionOmissionCause;
  count: number;
  sessionIds: string[];
  sampleTruncated: boolean;
};

export type SessionOmissionTally = {
  record(externalSessionId: string, cause: SessionOmissionCause | null): void;
  readonly attributions: ReadonlyMap<string, SessionOmissionCause>;
};

export function createSessionOmissionTally(): SessionOmissionTally {
  const attributions = new Map<string, SessionOmissionCause>();
  return {
    attributions,
    record(externalSessionId, cause) {
      if (cause === null) {
        return;
      }
      attributions.set(externalSessionId, cause);
    },
  };
}

export function resolveOmissionCause(
  outcome: Pick<
    UpsertSessionSliceResult,
    "heldRevisionReason" | "persisted" | "retryRequired"
  >
): SessionOmissionCause | null {
  if (outcome.persisted) {
    return outcome.retryRequired
      ? SessionOmissionCause.MonitoredActivityRetryRequired
      : null;
  }
  return resolveHoldCause(outcome.heldRevisionReason);
}

export function reportSessionOmissions(
  context: UpsertSessionsContext,
  tally: SessionOmissionTally,
  input: {
    attemptedSessionCount: number;
    batchSucceeded: boolean;
    persistedSessionIds: readonly string[];
    rowLevelAck: boolean;
    sessions: readonly { externalSessionId: string }[];
  }
): void {
  if (!(input.rowLevelAck && input.batchSucceeded)) {
    return;
  }
  const buckets = collectOmissionBuckets(tally, input);
  if (buckets.length === 0) {
    return;
  }
  logOmissionsAtLevel(context, OmissionLogLevel.Warn, buckets);
  logOmissionsAtLevel(context, OmissionLogLevel.Debug, buckets);
  for (const bucket of buckets) {
    emitOmissionCount(context, bucket);
  }
}

function collectOmissionBuckets(
  tally: SessionOmissionTally,
  input: {
    attemptedSessionCount: number;
    persistedSessionIds: readonly string[];
    sessions: readonly { externalSessionId: string }[];
  }
): SessionOmissionBucket[] {
  const persisted = new Set(input.persistedSessionIds);
  const buckets = new Map<SessionOmissionCause, SessionOmissionBucket>();
  const counted = new Set<string>();
  let index = 0;
  for (const session of input.sessions) {
    const externalSessionId = session.externalSessionId;
    const position = index;
    index += 1;
    if (persisted.has(externalSessionId) || counted.has(externalSessionId)) {
      continue;
    }
    counted.add(externalSessionId);
    foldOmission(
      buckets,
      externalSessionId,
      resolveWithheldCause(tally, {
        attemptedSessionCount: input.attemptedSessionCount,
        externalSessionId,
        position,
      })
    );
  }
  return [...buckets.values()];
}

function resolveWithheldCause(
  tally: SessionOmissionTally,
  input: {
    attemptedSessionCount: number;
    externalSessionId: string;
    position: number;
  }
): SessionOmissionCause {
  const recorded = tally.attributions.get(input.externalSessionId);
  if (recorded) {
    return recorded;
  }
  return input.position >= input.attemptedSessionCount
    ? SessionOmissionCause.BudgetDeferred
    : SessionOmissionCause.Unattributed;
}

function foldOmission(
  buckets: Map<SessionOmissionCause, SessionOmissionBucket>,
  externalSessionId: string,
  cause: SessionOmissionCause
): void {
  const bucket = buckets.get(cause) ?? {
    cause,
    count: 0,
    sessionIds: [],
    sampleTruncated: false,
  };
  bucket.count += 1;
  if (bucket.sessionIds.length < MAX_OMITTED_SESSION_IDS_PER_CAUSE) {
    bucket.sessionIds.push(boundSampledIdentifier(externalSessionId));
  } else {
    bucket.sampleTruncated = true;
  }
  buckets.set(cause, bucket);
}

function resolveHoldCause(
  reason: SessionHoldReason | null | undefined
): SessionOmissionCause {
  if (!reason) {
    return SessionOmissionCause.Unattributed;
  }
  switch (reason) {
    case SessionGateHoldReason.ForeignChunk:
      return SessionOmissionCause.ForeignChunk;
    case SessionGateHoldReason.SequenceAssembling:
      return SessionOmissionCause.SequenceAssembling;
    case WireDataRevisionSkipReason.RevisionPending:
      return SessionOmissionCause.RevisionPending;
    case WireDataRevisionSkipReason.RevisionTooNew:
      return SessionOmissionCause.RevisionTooNew;
    default:
      return reportUnmappedHoldReason(reason);
  }
}

function reportUnmappedHoldReason(reason: never): SessionOmissionCause {
  log.warn("Unmapped desktop agent session hold reason", { reason });
  return SessionOmissionCause.Unattributed;
}

function logOmissionsAtLevel(
  context: UpsertSessionsContext,
  level: OmissionLogLevel,
  buckets: readonly SessionOmissionBucket[]
): void {
  const causes = buckets.filter(
    (bucket) => OMISSION_CAUSE_LOG_LEVEL[bucket.cause] === level
  );
  if (causes.length === 0) {
    return;
  }
  const fields = {
    causes,
    computeTargetId: context.computeTargetId,
    organizationId: context.organizationId,
    withheldCount: causes.reduce((sum, bucket) => sum + bucket.count, 0),
  };
  reportBestEffort(level, () => {
    if (level === OmissionLogLevel.Warn) {
      log.warn(OMISSION_LOG_MESSAGE, fields);
      return;
    }
    log.debug(OMISSION_LOG_MESSAGE, fields);
  });
}

function emitOmissionCount(
  context: UpsertSessionsContext,
  bucket: SessionOmissionBucket
): void {
  reportBestEffort(bucket.cause, () => {
    emitTelemetryMetric({
      metric: SessionSyncMetric.SessionWithheldFromAck,
      organizationId: context.organizationId,
      computeTargetId: context.computeTargetId,
      cause: bucket.cause,
      count: bucket.count,
    });
  });
}

function reportBestEffort(step: string, emit: () => void): void {
  try {
    emit();
  } catch (error) {
    log.error("Failed to report withheld desktop agent sessions", {
      step,
      error: parseError(error),
    });
  }
}
