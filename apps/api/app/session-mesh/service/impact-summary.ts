import { createHash } from "node:crypto";
import { stableUtcDayWindow } from "@closedloop-ai/loops-api/stable-utc-window";
import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import {
  SessionMeshImpactCoverage,
  SessionMeshImpactMethod,
  SessionMeshImpactMetric,
  type SessionMeshImpactSummary,
  sessionMeshImpactMeasurementValidator,
  sessionMeshImpactSummaryValidator,
} from "@repo/api/src/types/session-mesh-impact";
import { Prisma, type SessionMeshImpactState, withDb } from "@repo/database";
import { z } from "zod";
import { meshImpactSummaryQuery } from "./impact-summary-query";

const CACHE_TTL_MS = 30_000;
const aggregateValidator = z.array(
  sessionMeshImpactMeasurementValidator.safeExtend({
    metric: z.enum(SessionMeshImpactMetric),
    updatedAt: z.date(),
  })
);
const countMetrics = new Set<SessionMeshImpactMetric>([
  SessionMeshImpactMetric.Messages,
  SessionMeshImpactMetric.Collisions,
  SessionMeshImpactMetric.AvoidedWorkIncidents,
  SessionMeshImpactMetric.ReportedConflictsResolved,
]);

export const sessionMeshImpactService = {
  read(
    organizationId: string,
    window: { from: Date; to: Date },
    userId?: string
  ): Promise<SessionMeshImpactSummary> {
    const now = new Date();
    const cacheable = isCanonicalImpactWindow(window, now);
    const cacheKey = createHash("sha256")
      .update(JSON.stringify(["mesh-impact-async-v2", userId ?? "org", window]))
      .digest("hex");
    return withDb.tx(async (db) => {
      const [cached, state, pendingFact] = await Promise.all([
        cacheable
          ? db.sessionMeshImpactCache.findUnique({
              where: { organizationId_cacheKey: { organizationId, cacheKey } },
            })
          : Promise.resolve(null),
        db.sessionMeshImpactState.findUnique({ where: { organizationId } }),
        db.sessionMeshImpactDirtyFact.findFirst({
          where: { organizationId },
          select: { sourceKey: true },
        }),
      ]);
      if (
        cached &&
        cached.expiresAt > now &&
        cached.generation === state?.generation
      ) {
        const snapshot = sessionMeshImpactSummaryValidator.parse(
          cached.payload
        );
        return { ...snapshot, stale: Boolean(pendingFact) || snapshot.stale };
      }
      const locks = z.array(z.object({ acquired: z.boolean() })).parse(
        await db.$queryRaw(Prisma.sql`
          SELECT pg_try_advisory_xact_lock(hashtextextended(${organizationId + cacheKey},0)) AS acquired
        `)
      );
      if (!locks[0]?.acquired) {
        if (cached) {
          return {
            ...sessionMeshImpactSummaryValidator.parse(cached.payload),
            stale: true,
          };
        }
        return buildSummary(window, userId, null, [], null, true, null, null);
      }
      const [raw, conflictCoverage] = await Promise.all([
        db.$queryRaw(
          meshImpactSummaryQuery(organizationId, window.from, window.to, userId)
        ),
        db.sessionMeshTargetConflictObservation.aggregate({
          where: { organizationId },
          _min: { observedAt: true },
        }),
      ]);
      const rows = aggregateValidator.parse(raw);
      const summary = buildAppliedSummary(
        window,
        userId,
        state,
        rows,
        conflictCoverage._min.observedAt,
        Boolean(pendingFact)
      );
      if (cacheable && state) {
        await db.sessionMeshImpactCache.upsert({
          select: { organizationId: true },
          where: { organizationId_cacheKey: { organizationId, cacheKey } },
          create: {
            organizationId,
            cacheKey,
            payload: summary,
            generation: state.generation,
            expiresAt: new Date(now.getTime() + CACHE_TTL_MS),
          },
          update: {
            payload: summary,
            generation: state.generation,
            expiresAt: new Date(now.getTime() + CACHE_TTL_MS),
          },
        });
      }
      return summary;
    });
  },
};

export function buildSummary(
  window: { from: Date; to: Date },
  userId: string | undefined,
  coverageFrom: Date | null,
  rows: z.infer<typeof aggregateValidator>,
  updatedAt: Date | null,
  stale: boolean,
  conflictCoverageFrom: Date | null,
  producerStartedAt: Date | null
): SessionMeshImpactSummary {
  const measurement = (metric: SessionMeshImpactMetric) => {
    const row = rows.find((entry) => entry.metric === metric);
    const { observations = 0, completeObservations = 0 } = row ?? {};
    const metricCoverage = metricCoverageFrom(
      metric,
      coverageFrom,
      conflictCoverageFrom,
      producerStartedAt
    );
    const fullyCovered =
      metricCoverage !== null && metricCoverage <= window.from;
    const value = projectedMetricValue(metric, row, fullyCovered);
    const metadata = metricMetadata(
      metric,
      value,
      fullyCovered && observations === completeObservations
    );
    return {
      value,
      observations,
      completeObservations,
      coverageFrom: metricCoverage?.toISOString() ?? null,
      ...metadata,
    };
  };
  return sessionMeshImpactSummaryValidator.parse({
    scope: userId
      ? { kind: InsightsScope.Me, userId }
      : { kind: InsightsScope.Org },
    window: { from: window.from.toISOString(), to: window.to.toISOString() },
    updatedAt: updatedAt?.toISOString() ?? null,
    coverageFrom: coverageFrom?.toISOString() ?? null,
    stale,
    method: "mesh-impact-v1",
    metrics: {
      messages: measurement(SessionMeshImpactMetric.Messages),
      collisions: measurement(SessionMeshImpactMetric.Collisions),
      avoidedWorkIncidents: measurement(
        SessionMeshImpactMetric.AvoidedWorkIncidents
      ),
      estimatedAvoidedTokens: measurement(
        SessionMeshImpactMetric.EstimatedAvoidedTokens
      ),
      estimatedAvoidedCostUsd: measurement(
        SessionMeshImpactMetric.EstimatedAvoidedCostUsd
      ),
      reportedConflictsResolved: measurement(
        SessionMeshImpactMetric.ReportedConflictsResolved
      ),
      targetConflictEpisodes: measurement(
        SessionMeshImpactMetric.TargetConflictEpisodes
      ),
      estimatedConflictsPrevented: measurement(
        SessionMeshImpactMetric.EstimatedConflictsPrevented
      ),
      estimatedTimeSavedMinutes: measurement(
        SessionMeshImpactMetric.EstimatedTimeSavedMinutes
      ),
    },
  });
}

function isAvoidanceMetric(metric: SessionMeshImpactMetric) {
  return (
    metric === SessionMeshImpactMetric.AvoidedWorkIncidents ||
    metric === SessionMeshImpactMetric.EstimatedAvoidedTokens ||
    metric === SessionMeshImpactMetric.EstimatedAvoidedCostUsd ||
    metric === SessionMeshImpactMetric.EstimatedConflictsPrevented
  );
}

function isCanonicalImpactWindow(window: { from: Date; to: Date }, now: Date) {
  return Object.values(InsightsPeriod).some((period) => {
    if (period === InsightsPeriod.All) {
      return false;
    }
    const canonical = stableUtcDayWindow(Number(period), now);
    return (
      window.from.getTime() === canonical.start.getTime() &&
      window.to.getTime() === canonical.end.getTime()
    );
  });
}

function metricCoverageFrom(
  metric: SessionMeshImpactMetric,
  historical: Date | null,
  conflicts: Date | null,
  producer: Date | null
) {
  if (metric === SessionMeshImpactMetric.TargetConflictEpisodes) {
    return conflicts;
  }
  return isAvoidanceMetric(metric) ? producer : historical;
}

function metricMetadata(
  metric: SessionMeshImpactMetric,
  value: number | null,
  fullyCovered: boolean
) {
  if (metric === SessionMeshImpactMetric.TargetConflictEpisodes) {
    return {
      method: SessionMeshImpactMethod.SampledProviderEpisodeStarts,
      coverage: SessionMeshImpactCoverage.Sampled,
    };
  }
  let coverage: SessionMeshImpactCoverage =
    SessionMeshImpactCoverage.Unavailable;
  if (value !== null) {
    coverage = fullyCovered
      ? SessionMeshImpactCoverage.Complete
      : SessionMeshImpactCoverage.Partial;
  }
  if (isAvoidanceMetric(metric)) {
    return {
      method: SessionMeshImpactMethod.StopDeliveryProvenAllocation,
      coverage,
    };
  }
  return {
    method:
      metric === SessionMeshImpactMetric.EstimatedTimeSavedMinutes
        ? SessionMeshImpactMethod.RecipientAttributedTime
        : SessionMeshImpactMethod.ObservedEvents,
    coverage,
  };
}

function projectedMetricValue(
  metric: SessionMeshImpactMetric,
  row: z.infer<typeof aggregateValidator>[number] | undefined,
  fullyCovered: boolean
) {
  if (metric === SessionMeshImpactMetric.TargetConflictEpisodes) {
    return row && row.completeObservations > 0 ? row.value : null;
  }
  if (!row) {
    return fullyCovered && countMetrics.has(metric) ? 0 : null;
  }
  if (row.completeObservations === 0 && row.observations > 0) {
    return null;
  }
  if (row.observations === 0) {
    return fullyCovered && countMetrics.has(metric) ? row.value : null;
  }
  return row.value;
}

function buildAppliedSummary(
  window: { from: Date; to: Date },
  userId: string | undefined,
  state: SessionMeshImpactState | null,
  rows: z.infer<typeof aggregateValidator>,
  conflictCoverage: Date | null,
  pending: boolean
) {
  const ready = Boolean(state?.appliedBackfillAt && state.rolledUpAt);
  return buildSummary(
    window,
    userId,
    ready ? (state?.coverageFrom ?? null) : null,
    rows,
    state?.rolledUpAt ?? null,
    pending || !ready,
    conflictCoverage,
    ready ? (state?.producerStartedAt ?? null) : null
  );
}
