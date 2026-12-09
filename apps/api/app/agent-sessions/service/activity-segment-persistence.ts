import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { Prisma } from "@repo/database";
import { log } from "@repo/observability/log";
import { isAttributionEvidenceReadOnForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { recordSessionAllocationInvalidation } from "./attribution/allocation-invalidation-sink";
import type { AgentSessionUpsertTx } from "./records";
import { bindParameterChunkSize } from "./write-chunking";

export const ACTIVITY_SEGMENT_BIND_PARAMETERS_PER_ROW = 11;

export const ACTIVITY_SEGMENT_FIXED_BIND_PARAMETERS = 0;

type ActivityTilingValidation = { ok: true } | { ok: false; reason: string };

function validateActivityTiling(
  rows: NonNullable<SyncedAgentSession["activitySegmentRows"]>
): ActivityTilingValidation {
  const sorted = [...rows].sort((left, right) => left.startMs - right.startMs);
  let previousEndMs = Number.NEGATIVE_INFINITY;
  for (const row of sorted) {
    if (
      !(Number.isInteger(row.startMs) && Number.isInteger(row.endMs)) ||
      row.startMs < 0 ||
      row.endMs <= row.startMs
    ) {
      return { ok: false, reason: "segment_bounds_invalid" };
    }
    if (row.startMs < previousEndMs) {
      return { ok: false, reason: "segment_overlap" };
    }
    previousEndMs = row.endMs;
  }
  return { ok: true };
}

export async function persistSessionActivitySegments(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  organizationId: string,
  session: SyncedAgentSession,
  shouldReplace = true,
  skips?: ActivityTilingSkipReport
): Promise<boolean> {
  const tilingFieldPresent = session.activitySegmentRows != null;
  const rows = session.activitySegmentRows ?? [];
  const isMultiPartOpening =
    shouldReplace && tilingFieldPresent && (session.chunk?.total ?? 1) > 1;
  if (rows.length === 0 && !isMultiPartOpening) {
    return false;
  }

  if (rows.length > 0) {
    const sanity = validateActivityTiling(rows);
    if (!sanity.ok) {
      log.warn(
        "activity-segment tiling failed sanity validation; skipping segment persistence for this session",
        {
          agentSessionId: artifactId,
          reason: sanity.reason,
          rowCount: rows.length,
        }
      );
      return false;
    }
  }

  const isLaterChunk = (session.chunk?.index ?? 0) > 0;
  if (!isLaterChunk) {
    return await replaceStoredActivityTiling(
      tx,
      artifactId,
      organizationId,
      rows
    );
  }

  return await appendActivityTilingSlice(
    tx,
    artifactId,
    organizationId,
    rows,
    skips
  );
}

async function appendActivityTilingSlice(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  organizationId: string,
  rows: NonNullable<SyncedAgentSession["activitySegmentRows"]>,
  skips?: ActivityTilingSkipReport
): Promise<boolean> {
  const stored = await tx.agentSessionActivitySegment.findFirst({
    where: {
      agentSessionId: artifactId,
      session: { artifact: { organizationId } },
    },
    select: { classifierVersion: true },
    orderBy: { classifierVersion: "desc" },
  });
  const incomingVersion = maxClassifierVersion(rows);
  if (stored && incomingVersion !== stored.classifierVersion) {
    if (skips) {
      skips.refusalReason = ActivityTilingSkipReason.VersionMismatch;
    }
    log.warn(
      "activity-segment append slice does not match the stored tiling classifier version; skipping to avoid a mixed-version tiling",
      {
        agentSessionId: artifactId,
        incomingVersion,
        storedVersion: stored.classifierVersion,
      }
    );
    return false;
  }
  const inserted = await createActivitySegmentRows(tx, artifactId, rows, {
    skipDuplicates: true,
  });
  if (inserted > 0) {
    await recordSessionAllocationInvalidation({
      organizationId,
      sessionIds: [artifactId],
    });
  }
  return true;
}

async function replaceStoredActivityTiling(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  organizationId: string,
  rows: NonNullable<SyncedAgentSession["activitySegmentRows"]>
): Promise<boolean> {
  let storedDigest: string | null = null;
  if (rows.length > 0) {
    const incomingVersion = maxClassifierVersion(rows);
    const stored = await tx.agentSessionActivitySegment.findFirst({
      where: {
        agentSessionId: artifactId,
        session: { artifact: { organizationId } },
      },
      select: { classifierVersion: true },
      orderBy: { classifierVersion: "desc" },
    });
    if (stored && incomingVersion < stored.classifierVersion) {
      log.warn(
        "activity-segment tiling is older than the stored tiling; skipping stale replace",
        {
          agentSessionId: artifactId,
          incomingVersion,
          storedVersion: stored.classifierVersion,
        }
      );
      return false;
    }
    if (stored && isAttributionEvidenceReadOnForOrganization(organizationId)) {
      storedDigest = await storedTilingDigest(tx, artifactId, organizationId);
    }
  }

  const { count: deleted } = await tx.agentSessionActivitySegment.deleteMany({
    where: {
      agentSessionId: artifactId,
      session: { artifact: { organizationId } },
    },
  });
  if (rows.length === 0) {
    if (deleted > 0) {
      await recordSessionAllocationInvalidation({
        organizationId,
        sessionIds: [artifactId],
      });
    }
    return false;
  }
  await createActivitySegmentRows(tx, artifactId, rows, {});
  if (
    storedDigest === null ||
    storedDigest !== (await storedTilingDigest(tx, artifactId, organizationId))
  ) {
    await recordSessionAllocationInvalidation({
      organizationId,
      sessionIds: [artifactId],
    });
  }
  return true;
}

async function createActivitySegmentRows(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  rows: NonNullable<SyncedAgentSession["activitySegmentRows"]>,
  options: { skipDuplicates?: true }
): Promise<number> {
  const chunkSize = bindParameterChunkSize(
    ACTIVITY_SEGMENT_BIND_PARAMETERS_PER_ROW,
    ACTIVITY_SEGMENT_FIXED_BIND_PARAMETERS
  );
  let inserted = 0;
  for (let start = 0; start < rows.length; start += chunkSize) {
    const { count } = await tx.agentSessionActivitySegment.createMany({
      data: rows
        .slice(start, start + chunkSize)
        .map((row) => toActivitySegmentCreateRow(artifactId, row)),
      ...options,
    });
    inserted += count;
  }
  return inserted;
}

function toActivitySegmentCreateRow(
  artifactId: string,
  row: NonNullable<SyncedAgentSession["activitySegmentRows"]>[number]
) {
  return {
    agentSessionId: artifactId,
    phase: row.phase,
    startMs: BigInt(row.startMs),
    endMs: BigInt(row.endMs),
    confidence: row.confidence,
    evidenceLayers: row.evidenceLayers,
    classifierVersion: row.version,
    workItemRef: row.workItemRef ?? null,
    subagentId: row.subagentId ?? null,
  };
}

function maxClassifierVersion(
  rows: NonNullable<SyncedAgentSession["activitySegmentRows"]>
): number {
  let max = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    if (row.version > max) {
      max = row.version;
    }
  }
  return max;
}

export const ActivityTilingSkipReason = {
  VersionMismatch: "version_mismatch",
} as const;

export type ActivityTilingSkipReason =
  (typeof ActivityTilingSkipReason)[keyof typeof ActivityTilingSkipReason];

export type ActivityTilingSkipReport = {
  refusalReason: ActivityTilingSkipReason | null;
};

async function storedTilingDigest(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  organizationId: string
): Promise<string | null> {
  const [row] = await tx.$queryRaw<{ digest: string | null }[]>(Prisma.sql`
    SELECT md5(
             string_agg(
               (to_jsonb(s) - 'id' - 'created_at')::text,
               ',' ORDER BY s.start_ms
             )
           ) AS digest
    FROM agent_session_activity_segments AS s
    JOIN artifacts AS a ON a.id = s.agent_session_id
    WHERE s.agent_session_id = ${artifactId}::uuid
      AND a.organization_id = ${organizationId}::uuid
  `);
  return row?.digest ?? null;
}
