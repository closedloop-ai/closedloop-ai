import { upsertActivityMetricsRollupBatch } from "./activity-metrics.js";
import type { DesktopPrisma } from "./prisma-client.js";
import {
  chunkSessionIdsByMetadataBudget,
  SESSION_ANALYTICS_BACKFILL_CHUNK,
  SESSION_ANALYTICS_ROLLUP_METADATA_BUDGET_BYTES,
  upsertSessionAnalyticsRollupBatch,
} from "./session-analytics-rollup.js";

export type AnalyticsRollupRecomputeResult = {
  attempted: number;
  committed: number;
  failed: number;
  failedSessionIds?: readonly string[];
};

/**
 * FEA-2273: refresh the activity-metrics rollup for a just-recomputed chunk of
 * sessions, in a SEPARATE best-effort transaction. `recomputeAnalyticsRollups`
 * rewrites `session_analytics` cohort inputs (human/agent turns → autonomy band,
 * runtimeMs → length band, harness) WITHOUT bumping `session_activity_segments.
 * version`, so the version-gated boot backfill (`backfillActivityMetrics`) would
 * never re-select these sessions and their cohort keys would go permanently
 * stale. Refreshing here closes that gap.
 *
 * ISS-5071: this REPORTS its outcome instead of swallowing it. It stays
 * best-effort in the sense that matters — a metrics failure never rolls back
 * the (already committed) analytics recompute — but the caller must be able to
 * see it, because the data-revision rebuild gates its `data_revision` stamp on
 * `failed` and a silent failure got a session SEALED with stale cohort keys.
 *
 * The old docstring claimed "the boot backfill remains the safety net on the
 * next open". It is not: every disjunct of `backfillActivityMetrics`'s predicate
 * is a VERSION comparison — missing row, `sam.version < seg.version`, or
 * (ISS-6759) `sam.metric_version < ATTRIBUTION_METRIC_VERSION` — and this
 * recompute bumps neither version while changing the cohort INPUTS, so an
 * existing metrics row at the same versions is never re-selected. Withholding the
 * stamp is the heal path — the session stays retryable.
 *
 * @returns true when the metrics rollup committed; false when it failed (logged).
 */
async function refreshMetricsAfterRecompute(
  prisma: DesktopPrisma,
  chunk: string[],
  now: string,
  log: (message: string) => void
): Promise<boolean> {
  try {
    await prisma.write((client) =>
      client.$transaction((tx) =>
        upsertActivityMetricsRollupBatch(tx, chunk, now)
      )
    );
    return true;
  } catch (error) {
    log(
      `recomputeAnalyticsRollups metrics refresh failed for ${chunk.length} session(s): ${error instanceof Error ? error.message : String(error)}`
    );
    return false;
  }
}

export async function recomputeAnalyticsRollupsFor(
  prisma: DesktopPrisma,
  sessionIds: string[],
  now: () => string,
  log: (message: string) => void
): Promise<AnalyticsRollupRecomputeResult> {
  if (sessionIds.length === 0) {
    return { attempted: 0, committed: 0, failed: 0, failedSessionIds: [] };
  }
  const chunks = await chunkSessionIdsByMetadataBudget(
    prisma,
    sessionIds,
    SESSION_ANALYTICS_ROLLUP_METADATA_BUDGET_BYTES,
    SESSION_ANALYTICS_BACKFILL_CHUNK
  );
  let offset = 0;
  let failed = 0;
  let committed = 0;
  const failedSessionIds: string[] = [];
  for (const chunk of chunks) {
    try {
      await prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollupBatch(tx, chunk, now(), { log })
        )
      );
      committed += chunk.length;
      if (!(await refreshMetricsAfterRecompute(prisma, chunk, now(), log))) {
        failed += chunk.length;
        failedSessionIds.push(...chunk);
      }
    } catch (error) {
      failed += chunk.length;
      failedSessionIds.push(...chunk);
      log(
        `recomputeAnalyticsRollups failed for chunk [${offset}, ${offset + chunk.length}): ${error instanceof Error ? error.message : String(error)}`
      );
    }
    offset += chunk.length;
  }
  return { attempted: sessionIds.length, committed, failed, failedSessionIds };
}
