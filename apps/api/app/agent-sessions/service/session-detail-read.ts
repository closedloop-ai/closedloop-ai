import { deriveBilledModels } from "@repo/api/src/agent-session-billed-models";
import {
  buildUserColor,
  DEFAULT_HUMAN_ACTOR_COLOR_TOKEN,
} from "@repo/api/src/agent-session-user-color";
import type {
  AgentSessionDetail,
  SyncedActivitySegmentRow,
  SyncedAgentSessionEvent,
  TokenEventCostPoint,
} from "@repo/api/src/types/agent-session";
import { normalizeActivitySegmentEvidenceLayers } from "@repo/api/src/types/agent-session-activity-evidence";
import { reconcileCloudSyncState } from "@repo/api/src/types/agent-session-cloud-sync-reconcile";
import {
  isSessionActivityMetricsUnknown,
  normalizeSessionActivityMetrics,
} from "@repo/api/src/types/session-activity-metrics-normalize";
import type { ArtifactTagPermissions } from "@repo/api/src/types/tag";
import {
  locPerDollarFromLines,
  locPerDollarNumeratorLines,
} from "@repo/api/src/utils/loc-per-dollar";
import { type Prisma, withDb } from "@repo/database";
import { buildActivitySegments } from "@repo/lib/sessions/activity-segment-aggregation";
import { projectAgentSessionTurnItemsFromEvents } from "@repo/lib/sessions/agent-session-detail-projection";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { isOrgScopeOwned, resolveOrgScopeVia } from "@/lib/org-scope";
import { displayUserName } from "@/lib/user-display-name";
import { deriveTranscriptArchiveProgress } from "../transcript-archive-progress";
import {
  deriveTranscriptVerdict,
  hasMainTranscript,
  missingMainSummary,
  sessionTranscriptGroupKey,
  sessionTranscriptIdentitiesWhere,
  type TranscriptAvailabilityRow,
  toTranscriptAvailabilitySummary,
} from "../transcript-availability";
import {
  archiveFallbackGroup,
  readTranscriptCopyRows,
} from "../transcript-copy-read";
import { readStoredAuthoritativeCostUsd } from "./authoritative-cost";
import { readPersistedDataSyncLevel } from "./data-sync-level-integrity";
import {
  type LogicalSessionExtraUsage,
  readLogicalSessionExtraUsage,
  withLogicalSessionUsage,
} from "./logical-session-usage";
import { toSessionListItem } from "./projections";
import {
  type AgentSessionDetailRecord,
  agentSessionDetailSelectForOrganization,
  agentSessionDetailSelectWithoutActivitySegmentsForOrganization,
  type SessionDetailInput,
} from "./records";
import { deriveTouchedBranches } from "./session-branch-links";
import {
  reportSessionEvidenceCoverage,
  resolveSessionEvidenceCoverage,
} from "./session-evidence-coverage";
import { buildSessionEvidenceInput } from "./session-evidence-input";
import {
  readSessionTokenEventBuckets,
  type TokenEventBucket,
  tokenEventBucketRequest,
} from "./session-token-event-buckets";
import { readSessionTraceSources } from "./session-trace-source-reads";
import { readSessionUntrackedRepositoryTargets } from "./session-untracked-repositories";
import { reportCorruptAgentRoster } from "./synced-agent-roster-telemetry";
import {
  type DetailTurnSource,
  toAttribution,
  toDetailTurnSource,
  toRosterIntegrity,
  toTokenUsageBreakdown,
} from "./synced-payload";

export type SessionDetailReadOptions = {
  includeActivitySegments?: boolean;
  includeAuthoritativeCost?: boolean;

  signal?: AbortSignal;
};

type SessionDetailProjectionRecord = Omit<
  AgentSessionDetailRecord,
  "activitySegmentRows" | "activityMetrics"
> &
  Partial<
    Pick<AgentSessionDetailRecord, "activitySegmentRows" | "activityMetrics">
  >;

export type AgentSessionDetailProjectionInput = {
  organizationId: string;
  record: SessionDetailProjectionRecord;
  transcriptRows: TranscriptAvailabilityRow[];
  /** Read once per session; the token-event buckets were cut from the same one. */
  turnSource: DetailTurnSource;
  /** Every token event of the session, summed between the projection's breakpoints. */
  tokenEventBuckets: TokenEventBucket[];
  authoritativeCostUsd: number | null;

  tagPermissions?: ArtifactTagPermissions;
};

export async function findAgentSessionDetail(
  input: SessionDetailInput,
  options?: SessionDetailReadOptions
): Promise<AgentSessionDetail | null> {
  const [[projectionInput], untrackedRepositoryTargets, extraUsageById] =
    await Promise.all([
      readAgentSessionDetailInputs(
        {
          organizationId: input.organizationId,
          ids: [input.id],
          ...(input.tagPermissions === undefined
            ? {}
            : { tagPermissions: input.tagPermissions }),
        },
        options
      ),
      readSessionUntrackedRepositoryTargets({
        organizationId: input.organizationId,
        sessionArtifactId: input.id,
      }),

      readDetailLogicalSessionExtraUsage(input.organizationId, input.id),
    ]);
  if (!projectionInput) {
    return null;
  }
  const detail = projectAgentSessionDetail({
    ...projectionInput,
    record: withLogicalSessionUsage(
      projectionInput.record,
      extraUsageById.get(projectionInput.record.artifactId)
    ),
  });
  return untrackedRepositoryTargets === undefined
    ? detail
    : { ...detail, untrackedRepositoryTargets };
}

/**
 * Read everything the detail projection needs for a set of Session artifact ids.
 * Ids the org does not own are simply absent from the result, so a caller cannot
 * mistake "not visible" for "read failed".
 *
 * Every read here is chunked, and none of the chunk widths is a cap — no session
 * is dropped at any of them. They differ because what they bound differs:
 * {@link SESSION_DETAIL_READ_BATCH_SIZE} bounds MATERIALIZED ROWS (the stored-row
 * select carries per-session `events` bounded PER PARENT, so an
 * unchunked `in` would materialize `population x 10k` relation rows at once),
 * while {@link SESSION_IDENTITY_READ_BATCH_SIZE} bounds BIND PARAMETERS for the
 * two companion reads, whose predicates spend one or two placeholders per session
 * and would otherwise walk past PostgreSQL's 65,535-parameter ceiling on a wide
 * enough branch — turning the whole population unavailable rather than serving it.
 */
export async function readAgentSessionDetailInputs(
  input: {
    organizationId: string;
    ids: readonly string[];
    tagPermissions?: ArtifactTagPermissions;
  },
  options?: SessionDetailReadOptions
): Promise<AgentSessionDetailProjectionInput[]> {
  const includeAuthoritativeCost = options?.includeAuthoritativeCost ?? true;

  const includeActivitySegments = options?.includeActivitySegments ?? true;
  const signal = options?.signal;
  signal?.throwIfAborted();
  const ids = [...new Set(input.ids)];
  if (ids.length === 0) {
    return [];
  }

  const records = await readStoredSessionRows(
    input.organizationId,
    ids,
    includeActivitySegments,
    signal
  );

  const scopedRecords = records.flatMap((record) => {
    const scoped = resolveOrgScopeVia(
      input.organizationId,
      record.artifact,
      record
    );
    return isOrgScopeOwned(scoped) ? [scoped.value] : [];
  });
  if (scopedRecords.length === 0) {
    return [];
  }

  const transcriptRowsBySession = await readTranscriptRowsBySession(
    input.organizationId,
    scopedRecords,
    signal
  );
  const sessions = scopedRecords.map((record) => ({
    record,
    turnSource: toDetailTurnSource(record),
  }));
  const tokenEventBucketsBySession = new Map<string, TokenEventBucket[]>();
  for (const chunk of chunkForRead(sessions, SESSION_DETAIL_READ_BATCH_SIZE)) {
    signal?.throwIfAborted();
    const buckets = await readSessionTokenEventBuckets({
      organizationId: input.organizationId,
      sessions: chunk.map(({ record, turnSource }) =>
        tokenEventBucketRequest({
          sessionId: record.artifactId,
          turnSource,
          activitySegmentRows: record.activitySegmentRows,
        })
      ),
    });
    for (const [sessionId, sessionBuckets] of buckets) {
      tokenEventBucketsBySession.set(sessionId, sessionBuckets);
    }
  }

  signal?.throwIfAborted();
  const authoritativeCostBySession = includeAuthoritativeCost
    ? readAuthoritativeCostsBySession(scopedRecords)
    : new Map<string, number | null>();

  return sessions.map(({ record, turnSource }) => ({
    organizationId: input.organizationId,
    record,
    transcriptRows: transcriptRowsBySession.get(record.artifactId) ?? [],
    turnSource,
    tokenEventBuckets: tokenEventBucketsBySession.get(record.artifactId) ?? [],
    authoritativeCostUsd:
      authoritativeCostBySession.get(record.artifactId) ?? null,
    ...(input.tagPermissions === undefined
      ? {}
      : { tagPermissions: input.tagPermissions }),
  }));
}

async function readStoredSessionRows(
  organizationId: string,
  ids: readonly string[],
  includeActivitySegments: boolean,
  signal?: AbortSignal
): Promise<SessionDetailProjectionRecord[]> {
  const records: SessionDetailProjectionRecord[] = [];
  for (const chunk of chunkForRead(ids, SESSION_DETAIL_READ_BATCH_SIZE)) {
    signal?.throwIfAborted();

    const where = {
      artifactId: { in: chunk },
      artifact: { is: { organizationId } },
    };
    records.push(
      ...(includeActivitySegments
        ? await withDb((db) =>
            db.sessionDetail.findMany({
              where,
              select: agentSessionDetailSelectForOrganization(organizationId),
            })
          )
        : await withDb((db) =>
            db.sessionDetail.findMany({
              where,
              select:
                agentSessionDetailSelectWithoutActivitySegmentsForOrganization(
                  organizationId
                ),
            })
          ))
    );
  }
  return records;
}

function chunkForRead<Value>(
  values: readonly Value[],
  size: number
): Value[][] {
  const chunks: Value[][] = [];
  for (let offset = 0; offset < values.length; offset += size) {
    chunks.push(values.slice(offset, offset + size));
  }
  return chunks;
}

async function readTranscriptRowsBySession(
  organizationId: string,
  records: readonly SessionDetailProjectionRecord[],
  signal?: AbortSignal
): Promise<Map<string, TranscriptAvailabilityRow[]>> {
  const rowsBySession = new Map<string, TranscriptAvailabilityRow[]>();
  for (const chunk of chunkForRead(records, SESSION_IDENTITY_READ_BATCH_SIZE)) {
    signal?.throwIfAborted();
    const groups = chunk.map((record) => ({
      artifactId: record.artifactId,
      canonicalId: archiveFallbackGroup(organizationId, {
        ...record,
        ownerId: record.artifact.createdBy?.id ?? null,
      }),
    }));
    if (groups.some(({ canonicalId }) => canonicalId !== null)) {
      const rows = await readTranscriptCopyRows(organizationId, groups);
      for (const [id, archives] of rows) {
        rowsBySession.set(id, archives);
      }
      continue;
    }
    const identities = chunk.map((record) => ({
      artifactId: record.artifactId,
      computeTargetId: record.computeTarget.id,
      externalSessionId: record.externalSessionId,
    }));
    const idsByIdentity = new Map(
      identities.map((identity) => [
        sessionTranscriptGroupKey(identity),
        identity.artifactId,
      ])
    );
    const rows = await withDb((db) =>
      db.sessionTranscript.findMany({
        where: sessionTranscriptIdentitiesWhere(organizationId, identities),
        select: {
          fileKey: true,
          uploadStatus: true,
          uploadedAt: true,
          lastObservedAt: true,

          permanentFailureReason: true,

          syncedByteOffset: true,
          rawByteSize: true,
          computeTargetId: true,
          externalSessionId: true,
        },
        orderBy: { fileKey: "asc" },
      })
    );
    for (const row of rows) {
      const id = idsByIdentity.get(sessionTranscriptGroupKey(row));
      if (id) {
        const group = rowsBySession.get(id) ?? [];
        group.push(row);
        rowsBySession.set(id, group);
      }
    }
  }
  return rowsBySession;
}

function readAuthoritativeCostsBySession(
  records: readonly Pick<
    AgentSessionDetailRecord,
    "artifactId" | "authoritativeCostUsd"
  >[]
): Map<string, number | null> {
  return new Map(
    records.map((record) => [
      record.artifactId,
      readStoredAuthoritativeCostUsd(record.authoritativeCostUsd),
    ])
  );
}

export function projectAgentSessionDetail(
  input: AgentSessionDetailProjectionInput
): AgentSessionDetail {
  const { organizationId, record } = input;
  const listItem = toSessionListItem(
    record,
    undefined,
    undefined,
    undefined,

    input.tagPermissions === undefined
      ? undefined
      : { organizationId, permissions: input.tagPermissions }
  );
  const tokenUsageByModel = toTokenUsageBreakdown(record.tokenUsageByModel);
  const {
    turnInput: { events, metadata, agents },
    truncation,
    roster,
  } = input.turnSource;
  const models = deriveBilledModels(tokenUsageByModel);
  reportCorruptAgentRoster(roster, {
    sessionId: record.artifactId,
    organizationId,
    agentCount: record.agentCount,
  });
  const rosterIntegrity = toRosterIntegrity(roster);
  const traceSources = readSessionTraceSources(record, {
    organizationId,
    sessionId: record.artifactId,
  });

  const tokenEvents: TokenEventCostPoint[] = input.tokenEventBuckets.map(
    ({ tMs, costUsd }) => ({ tMs, costUsd })
  );

  const activitySegmentRows: SyncedActivitySegmentRow[] = (
    record.activitySegmentRows ?? []
  ).map((segment) => ({
    phase: segment.phase,
    startMs: Number(segment.startMs),
    endMs: Number(segment.endMs),
    confidence: segment.confidence,
    evidenceLayers: normalizeActivitySegmentEvidenceLayers(
      segment.evidenceLayers
    ),
    version: segment.classifierVersion,
    workItemRef: segment.workItemRef,
    subagentId: segment.subagentId,
  }));

  // come from `tokenEventBuckets`, every token event summed in Postgres. A

  // token event, so turns ending at the event-stream cap pile later spend onto
  // the last.
  const costPointsUnreliable = truncation.eventsTruncated;
  const activitySegments = buildActivitySegments(
    activitySegmentRows,
    input.tokenEventBuckets
  );

  const reconciledEstimatedCost = listItem.estimatedCost;

  const transcripts = input.transcriptRows.map(toTranscriptAvailabilitySummary);
  if (!hasMainTranscript(input.transcriptRows)) {
    transcripts.unshift(missingMainSummary());
  }

  const transcriptVerdict = deriveTranscriptVerdict(transcripts);
  const transcriptDisposition = transcriptVerdict.disposition;

  const transcriptArchiveProgress = deriveTranscriptArchiveProgress(
    input.transcriptRows
  );

  const activityMetrics = normalizeSessionActivityMetrics(
    record.activityMetrics
      ? {
          ...record.activityMetrics,
          spendLowConfUsd: decimalToNumber(
            record.activityMetrics.spendLowConfUsd
          ),
          spendMediumConfUsd: decimalToNumber(
            record.activityMetrics.spendMediumConfUsd
          ),
          spendHighConfUsd: decimalToNumber(
            record.activityMetrics.spendHighConfUsd
          ),
        }
      : null
  );
  const turnItems = projectAgentSessionTurnItemsFromEvents({
    sessionId: record.artifactId,
    harness: record.harness,
    primaryModel: listItem.primaryModel ?? null,

    humanActor: {
      name: listItem.createdBy ? displayUserName(listItem.createdBy) : null,
      color:
        buildUserColor(listItem.createdBy ?? null) ??
        DEFAULT_HUMAN_ACTOR_COLOR_TOKEN,
    },
    agents,
    events,
    metadata,
    tokenUsageByModel,

    tokenEvents: costPointsUnreliable ? [] : tokenEvents,

    ...truncation,
  });

  const evidenceInput = buildSessionEvidenceInput({
    transcriptDisposition,
    turnItemCount: turnItems.length,
    eventsTruncated: truncation.eventsTruncated === true,
    transcripts,
    rollup: listItem,
    estimatedCostUsd: reconciledEstimatedCost,
  });

  const evidenceCoverage = resolveSessionEvidenceCoverage(evidenceInput);
  const dataSyncLevel = readPersistedDataSyncLevel(record.dataSyncLevel, {
    organizationId,
    sessionId: record.artifactId,
  });
  reportSessionEvidenceCoverage(
    evidenceCoverage,
    {
      organizationId,
      sessionId: record.artifactId,
      harness: record.harness,
    },
    evidenceInput
  );
  return {
    ...listItem,

    branches: deriveTouchedBranches(record),

    cloudSyncState: reconcileCloudSyncState(transcriptDisposition),

    locPerDollar: locPerDollarFromLines(
      locPerDollarNumeratorLines(listItem),
      reconciledEstimatedCost
    ),
    models,
    metadata,
    evidenceCoverage,

    ...(dataSyncLevel === undefined ? {} : { dataSyncLevel }),

    sourceArtifactId: null,

    sourceLoopId: null,
    authoritativeCostUsd: input.authoritativeCostUsd,
    tokenUsageByModel,
    attribution: toAttribution(record),
    agents,
    ...rosterIntegrity,
    events,

    ...truncation,
    ...prefixTokenEventCostBuckets(truncation, events, tokenEvents),

    ...traceSources,
    activitySegmentRows,

    // tiling) so the field's presence tracks real per-phase cost.
    ...(activitySegments.length > 0 ? { activitySegments } : {}),
    turnItems,
    transcripts,
    transcriptDisposition,

    ...(transcriptVerdict.reason
      ? { transcriptDispositionReason: transcriptVerdict.reason }
      : {}),

    ...(isSessionActivityMetricsUnknown(activityMetrics)
      ? {}
      : { activityMetrics }),
    ...(transcriptArchiveProgress ? { transcriptArchiveProgress } : {}),
  };
}

function decimalToNumber(value: Prisma.Decimal | null): number | null {
  return value === null ? null : value.toNumber();
}

/**
 * Sessions whose stored rows one query may carry. The select is wide — `events`
 * is bounded per session, not per query — so this is what
 * keeps the read's materialized row count off the population size.
 */
export const SESSION_DETAIL_READ_BATCH_SIZE = 20;

export const SESSION_IDENTITY_READ_BATCH_SIZE = 500;

async function readDetailLogicalSessionExtraUsage(
  organizationId: string,
  sessionId: string
): Promise<Map<string, LogicalSessionExtraUsage>> {
  try {
    return await readLogicalSessionExtraUsage(organizationId, [sessionId]);
  } catch (error) {
    log.error(SESSION_DETAIL_LOGICAL_USAGE_READ_FAILED_EVENT, {
      organizationId,
      sessionId,
      error: parseError(error),
    });
    return new Map();
  }
}

export const SESSION_DETAIL_LOGICAL_USAGE_READ_FAILED_EVENT =
  "agent_session_detail_logical_usage_read_failed";

/**
 * The buckets a client needs to price the prefix once it has paged the rest
 * of the stream. The last prefix event is a breakpoint, so no bucket before it
 * holds a later token event; the first events page starts from that event.
 */
function prefixTokenEventCostBuckets(
  truncation: { eventsTruncated?: true },
  events: readonly SyncedAgentSessionEvent[],
  tokenEvents: readonly TokenEventCostPoint[]
): Pick<AgentSessionDetail, "tokenEventCostBuckets"> {
  const last = events.at(-1);
  if (!(truncation.eventsTruncated && last)) {
    return {};
  }
  const boundaryMs = Date.parse(last.createdAt);
  return {
    tokenEventCostBuckets: tokenEvents.filter(
      (bucket) => bucket.tMs < boundaryMs
    ),
  };
}
