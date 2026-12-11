import { autonomyBandFor } from "@repo/api/src/types/session-activity-metrics";
import { msToIso } from "@repo/lib/harness/parser-utils";
import type { Harness } from "../collectors/types.js";
import { microCentsToUsd, usdToMicroCents } from "../cost/cost-math.js";
import {
  ACTIVITY_STATE_VALUES,
  ActivityState,
  ATTRIBUTION_METRIC_VERSION,
  attributeSegmentSpendUsd,
  type ClassifiedSegment,
  COVERAGE_EXCLUDED_STATES,
  ConfidenceBucket,
  type CoverageSession,
  computeCoverage,
  confidenceBucketFor,
  isConfident,
  type SessionCohort,
  type SpendSegmentSpan,
  sessionLengthBandFor,
  sessionTotalSpendUsd,
  type TokenSpendEvent,
} from "../telemetry/attribution-metrics.js";
import type { Prisma } from "./generated/client.js";
import type { DesktopPrisma } from "./prisma-client.js";
import {
  advanceSessionSyncWatermark,
  chunkWatermark,
} from "./session-sync-watermark.js";

export type CohortAnalyticsInput = {
  harness: string | null;
  humanTurns: number;
  agentTurns: number;
  runtimeMs: number | null;
};

export type CohortIdentityInput = {
  userId: string | null;
  organizationId: string | null;
};

const ACTIVITY_STATE_SET: ReadonlySet<string> = new Set(ACTIVITY_STATE_VALUES);

export function autonomyIndexFromTurns(
  humanTurns: number,
  agentTurns: number
): number {
  const total = humanTurns + agentTurns;
  if (total <= 0) {
    return 0;
  }
  return (agentTurns / total) * 100;
}

export function deriveCohorts(
  analytics: CohortAnalyticsInput,
  identity: CohortIdentityInput
): SessionCohort {
  return {
    harness: (analytics.harness as Harness | null) ?? null,
    autonomyBand: autonomyBandFor(
      autonomyIndexFromTurns(analytics.humanTurns, analytics.agentTurns)
    ),
    closedloopUser: isClosedloopUser(identity),
    lengthBand: sessionLengthBandFor(analytics.runtimeMs ?? 0),
  };
}

function isCoveredSegment(segment: ClassifiedSegment): boolean {
  return (
    isConfident(segment.confidence) &&
    !COVERAGE_EXCLUDED_STATES.has(segment.state)
  );
}

type SegmentRow = {
  phase: string;
  confidence: number;
  startMs: bigint;
  endMs: bigint;
  version: number;
};

function toNormalizedIso(value: string | number): string {
  const ms = typeof value === "number" ? value : Date.parse(value);
  return msToIso(ms) ?? (typeof value === "string" ? value : "");
}

type ActivityMetricsRow = {
  harness: string | null;
  autonomyBand: string;
  closedloopUser: number;
  lengthBand: string;
  startedDay: string | null;
  coverage: number;
  coveredSpendUsd: number;
  totalSpendUsd: number;
  spendLowConfUsd: number;
  spendMediumConfUsd: number;
  spendHighConfUsd: number;
  segmentCount: number;
  coveredSegmentCount: number;
  version: number;
  metricVersion: number;
  updatedAt: string;
};

async function computeActivityMetricsRow(
  tx: Prisma.TransactionClient,
  sessionId: string,
  now: string
): Promise<ActivityMetricsRow | null> {
  const segments = (await tx.sessionActivitySegment.findMany({
    where: { sessionId },
    select: {
      phase: true,
      confidence: true,
      startMs: true,
      endMs: true,
      version: true,
    },
    orderBy: { startMs: "asc" },
  })) as SegmentRow[];
  if (segments.length === 0) {
    return null;
  }

  const analytics = await tx.sessionAnalytics.findUnique({
    where: { sessionId },
    select: {
      harness: true,
      humanTurns: true,
      agentTurns: true,
      runtimeMs: true,
      startedDay: true,
    },
  });
  if (analytics === null) {
    return null;
  }

  const identity = await tx.session.findUnique({
    where: { id: sessionId },
    select: { userId: true, organizationId: true },
  });

  const eventRows = await tx.$queryRawUnsafe<
    { created_at: string; cost_usd_estimated: number | null }[]
  >(
    `SELECT created_at, cost_usd_estimated FROM token_events
     WHERE session_id = $1
       AND created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'
     ORDER BY created_at`,
    sessionId
  );
  const events: TokenSpendEvent[] = eventRows.map((row) => ({
    createdAt: toNormalizedIso(row.created_at),
    costUsd: row.cost_usd_estimated ?? 0,
  }));

  const spans: SpendSegmentSpan[] = segments.map((segment) => ({
    startTs: toNormalizedIso(Number(segment.startMs)),
    endTs: toNormalizedIso(Number(segment.endMs)),
  }));
  const perSegmentSpendUsd = attributeSegmentSpendUsd(events, spans);
  const totalSpendUsd = sessionTotalSpendUsd(events);
  const attributedSpendUsd = perSegmentSpendUsd.reduce((sum, s) => sum + s, 0);
  const gapSpendUsd = Math.max(0, totalSpendUsd - attributedSpendUsd);

  let spendLowConfMicro = 0;
  let spendMediumConfMicro = 0;
  let spendHighConfMicro = 0;
  let coveredSegmentCount = 0;
  const classified: ClassifiedSegment[] = segments.map((segment, index) => {
    const spendUsd = perSegmentSpendUsd[index];
    const spendMicro = usdToMicroCents(spendUsd);
    const confidence = confidenceBucketFor(segment.confidence);
    if (confidence === ConfidenceBucket.Low) {
      spendLowConfMicro += spendMicro;
    } else if (confidence === ConfidenceBucket.Medium) {
      spendMediumConfMicro += spendMicro;
    } else {
      spendHighConfMicro += spendMicro;
    }
    const state = ACTIVITY_STATE_SET.has(segment.phase)
      ? (segment.phase as ActivityState)
      : ActivityState.Other;
    const item: ClassifiedSegment = { state, confidence, spendUsd };
    if (isCoveredSegment(item)) {
      coveredSegmentCount += 1;
    }
    return item;
  });

  const cohort = deriveCohorts(analytics, {
    userId: identity?.userId ?? null,
    organizationId: identity?.organizationId ?? null,
  });
  const session: CoverageSession = {
    sessionId,
    cohort,
    segments: classified,
    gapSpendUsd,
  };
  const { overall } = computeCoverage([session]);

  return {
    harness: cohort.harness ?? null,
    autonomyBand: cohort.autonomyBand,
    closedloopUser: cohort.closedloopUser ? 1 : 0,
    lengthBand: cohort.lengthBand,
    startedDay: analytics.startedDay ?? null,
    coverage: overall.coverage,
    coveredSpendUsd: overall.coveredSpendUsd,
    totalSpendUsd: overall.totalSpendUsd,
    spendLowConfUsd: microCentsToUsd(spendLowConfMicro),
    spendMediumConfUsd: microCentsToUsd(spendMediumConfMicro),
    spendHighConfUsd: microCentsToUsd(spendHighConfMicro),
    segmentCount: segments.length,
    coveredSegmentCount,
    version: segments.reduce((max, s) => Math.max(max, s.version), 0),
    metricVersion: ATTRIBUTION_METRIC_VERSION,
    updatedAt: now,
  };
}

export async function upsertActivityMetricsRollup(
  tx: Prisma.TransactionClient,
  sessionId: string,
  now: string
): Promise<void> {
  const row = await computeActivityMetricsRow(tx, sessionId, now);
  if (row === null) {
    await tx.sessionActivityMetrics.deleteMany({ where: { sessionId } });
    return;
  }
  await tx.sessionActivityMetrics.upsert({
    where: { sessionId },
    create: { sessionId, ...row },
    update: row,
    select: { sessionId: true },
  });
}

export async function upsertActivityMetricsRollupBatch(
  tx: Prisma.TransactionClient,
  sessionIds: string[],
  now: string
): Promise<void> {
  for (const sessionId of sessionIds) {
    await upsertActivityMetricsRollup(tx, sessionId, now);
  }
}

export const ACTIVITY_METRICS_BACKFILL_CHUNK = 50;

export async function backfillActivityMetrics(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = ACTIVITY_METRICS_BACKFILL_CHUNK
): Promise<void> {
  const missing = await prisma.client.$queryRawUnsafe<{ id: string }[]>(
    `SELECT seg.session_id AS id
     FROM (
       SELECT session_id, MAX(version) AS version
       FROM session_activity_segments
       GROUP BY session_id
     ) seg
     JOIN session_analytics sa ON sa.session_id = seg.session_id
     LEFT JOIN session_activity_metrics sam ON sam.session_id = seg.session_id
     WHERE sam.session_id IS NULL
        OR sam.version < seg.version
        OR sam.metric_version < $1`,
    ATTRIBUTION_METRIC_VERSION
  );
  if (missing.length === 0) {
    return;
  }
  const ids = missing.map((row) => row.id);
  const now = new Date().toISOString();
  const size = Math.max(1, Math.floor(chunkSize));
  let done = 0;
  for (let i = 0; i < ids.length; i += size) {
    const chunk = ids.slice(i, i + size);
    const watermark = chunkWatermark(now, Math.floor(i / size));
    try {
      await prisma.write((client) =>
        client.$transaction(async (tx) => {
          await upsertActivityMetricsRollupBatch(tx, chunk, watermark);
          for (const sessionId of chunk) {
            await advanceSessionSyncWatermark(tx, sessionId, watermark);
          }
        })
      );
      done += chunk.length;
    } catch (error) {
      log(
        `activity-metrics backfill failed for ${chunk.length} session(s): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  log(`activity-metrics backfill complete: ${done}/${ids.length}`);
}

export function isClosedloopUser(identity: CohortIdentityInput): boolean {
  return identity.userId != null || identity.organizationId != null;
}
