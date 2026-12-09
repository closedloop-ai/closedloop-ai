import type { DeliveryInsightsResponse } from "@closedloop-ai/loops-api/insights";
import {
  COST_KPI_SUB,
  comparableKpi,
  KpiFormat,
  kpi,
  lifespanHistogram,
  pctDelta,
  ttmHistogram,
} from "@closedloop-ai/loops-api/insights";
import { MERGED_LOC_LABEL } from "@repo/api/src/types/insights-loc-terminology-flag";
import { median } from "@repo/api/src/utils/math";
import {
  createdArtifactLinksSubquery,
  localDay,
  numberOrZero as num,
} from "./db-helpers.js";
import {
  capturedLocKpis,
  unsizedCapturedPrLocTotals,
} from "./local-insights-loc.js";
import type { Range } from "./local-insights-range.js";
import { prSplitSeries } from "./local-insights-series.js";
import { buildDeliveryTileAvailability } from "./local-insights-tiles.js";
import {
  currentWindowCostSql,
  priorWindowCostSql,
} from "./local-insights-window-sql.js";
import {
  excludeNonDeliveryOnlyArtifacts,
  resolveNonDeliveryOnlyArtifactIds,
} from "./non-delivery-artifacts.js";
import type { DesktopPrisma } from "./prisma-client.js";

export async function computeDelivery(
  prisma: DesktopPrisma,
  range: Range
): Promise<DeliveryInsightsResponse> {
  const nonDeliveryOnlyIds = await prisma.read((reader) =>
    resolveNonDeliveryOnlyArtifactIds(reader)
  );
  const [current, trend, latencyRows, costRow, priorCostRow, earliestRow] =
    await Promise.all([
      prisma.read((reader) =>
        reader.$queryRawUnsafe<{ n: bigint }[]>(
          `SELECT COUNT(*) AS n
         FROM artifacts
         WHERE kind = 'pull_request'
           -- FEA-3585: a reviewed-ONLY PR (examined via a gh pr review command,
           -- never authored/worked) is not this corpus's delivery — exclude it so
           -- it can't inflate captured/merged/merge-rate.
           AND ${excludeNonDeliveryOnlyArtifacts("artifacts.id", nonDeliveryOnlyIds)}
           AND COALESCE(observed_at, created_at) BETWEEN $1 AND $2`,
          range.startIso,
          range.endIso
        )
      ),
      prisma.read((reader) =>
        reader.$queryRawUnsafe<{ day: string; n: bigint; agent_n: bigint }[]>(
          `SELECT ${localDay("COALESCE(observed_at, created_at)")} AS day,
                COUNT(*) AS n,
                SUM(CASE WHEN cl.artifact_id IS NOT NULL THEN 1 ELSE 0 END) AS agent_n
         FROM artifacts
         LEFT JOIN ${createdArtifactLinksSubquery()} cl
           ON cl.artifact_id = artifacts.id
         WHERE kind = 'pull_request'
           AND ${excludeNonDeliveryOnlyArtifacts("artifacts.id", nonDeliveryOnlyIds)}
           AND COALESCE(observed_at, created_at) BETWEEN $1 AND $2
         GROUP BY day`,
          range.trendStartIso,
          range.elapsedEndIso
        )
      ),
      prisma.read((reader) =>
        reader.$queryRawUnsafe<{ latency_ms: number }[]>(
          `SELECT latency_ms FROM (
           SELECT latency_ms,
             ROW_NUMBER() OVER (
               PARTITION BY artifact_id
               ORDER BY created_rank, started_at ASC
             ) AS rn
           FROM (
             SELECT a.id AS artifact_id,
               (unixepoch(COALESCE(a.observed_at, a.created_at), 'subsec')
                 - unixepoch(s.started_at, 'subsec')) * 1000 AS latency_ms,
               CASE WHEN sal.relation = 'created' THEN 0 ELSE 1 END AS created_rank,
               s.started_at AS started_at
             FROM artifacts a
             JOIN session_artifact_links sal ON sal.artifact_id = a.id
             JOIN sessions s ON s.id = sal.session_id
             WHERE a.kind = 'pull_request'
               -- FEA-3585: a reviewed-only PR is not a delivered PR — its
               -- artifact→session-start delta is not a real time-to-merge and
               -- must not enter the latency percentile.
               AND ${excludeNonDeliveryOnlyArtifacts("a.id", nonDeliveryOnlyIds)}
               AND s.started_at IS NOT NULL
               AND COALESCE(a.observed_at, a.created_at) BETWEEN $1 AND $2
               -- ISS-5427: compare the two stored columns as INSTANTS, not bytes.
               -- Both sides are TEXT, so a bare >= was a byte comparison, and that
               -- is only chronologically correct while both spellings match — and
               -- they no longer do. artifacts.observed_at is now written canonical
               -- UTC 'Z' at the point of derivation (write-core-pull-requests.ts),
               -- while sessions.started_at is still stored VERBATIM from the
               -- harness by write-core.ts's new-row INSERT. The boot heal
               -- re-spells that column, but only for the rows present when it
               -- ran, so a session imported since is still carrying whatever the
               -- harness handed over. sessions.ended_at is not healed at all.
               -- An EAST-of-UTC offset form carries LARGER wall-clock digits than
               -- the same instant in UTC (15:00:00+05:00 is 10:00:00Z), so a
               -- canonical observed_at that is genuinely LATER sorted byte-wise
               -- BEFORE the session start: the row was dropped from the ttm
               -- percentile outright, and — because this predicate runs BEFORE the
               -- FEA-1899 ROW_NUMBER window below — its loss could also hand
               -- rn = 1 to a merely-referencing session instead of the creating
               -- one. unixepoch(..., 'subsec') is exactly the expression latency_ms
               -- already applies to both operands, so the gate now states
               -- precisely latency_ms >= 0 (the same rule the JS-side filter uses)
               -- and is immune to either column's spelling. A fixed-width
               -- canonical GLOB guard would not work here: sessions.started_at has
               -- no canonical-form guarantee to guard on.
               AND unixepoch(COALESCE(a.observed_at, a.created_at), 'subsec')
                   >= unixepoch(s.started_at, 'subsec')
           ) ranked
         ) one_per_pr
         WHERE rn = 1`,
          range.startIso,
          range.endIso
        )
      ),
      prisma.read((reader) => {
        const cost = currentWindowCostSql(
          range.dateWindowField,
          range.sessionsWindow
        );
        return reader.$queryRawUnsafe<{ cost: number }[]>(
          cost.sql,
          ...cost.params
        );
      }),
      prisma.read((reader) =>
        reader.$queryRawUnsafe<{ cost: number }[]>(
          priorWindowCostSql(range.dateWindowField),
          range.priorStartIso,
          range.priorEndIso
        )
      ),
      prisma.read((reader) =>
        reader.$queryRawUnsafe<{ earliest: string | null }[]>(
          `SELECT MIN(ts) AS earliest FROM (
           SELECT MIN(COALESCE(observed_at, created_at)) AS ts
             FROM artifacts WHERE kind = 'pull_request'
               AND ${excludeNonDeliveryOnlyArtifacts("artifacts.id", nonDeliveryOnlyIds)}
           UNION ALL
           SELECT MIN(started_at) AS ts
             FROM session_analytics WHERE started_at IS NOT NULL
         )`
        )
      ),
    ]);

  const captured = num(current[0]?.n);
  const latencies = latencyRows
    .map((row) => num(row.latency_ms))
    .filter((value) => value >= 0);
  const trendByDay = new Map(
    trend.map((row) => [
      row.day,
      { total: num(row.n), agent: num(row.agent_n) },
    ])
  );
  const totalCost = num(costRow[0]?.cost);
  const priorCost = num(priorCostRow[0]?.cost);
  const earliestRecordIso = earliestRow[0]?.earliest ?? null;
  const hasFullPriorPeriod =
    earliestRecordIso !== null && earliestRecordIso <= range.priorStartIso;
  const reportDelta = (current: number, prior: number): number | null =>
    hasFullPriorPeriod ? pctDelta(current, prior) : null;

  const { kloc, loc, prsWithoutLoc, prsScanned, prSize } = capturedLocKpis(
    unsizedCapturedPrLocTotals(captured),
    { klocDeltaPct: null, prSizeDeltaPct: null }
  );

  return {
    kpis: [
      kpi(
        "merged",
        "Captured PRs",
        null,
        KpiFormat.Number,
        "PRs found in local sessions"
      ),
      kpi(
        "mergedCount",
        "Merged PRs",
        null,
        KpiFormat.Number,
        "PRs merged in range",
        true
      ),
      kpi(
        "ttm",
        "Median time to PR",
        median(latencies) ?? 0,
        KpiFormat.Duration,
        "session start → PR"
      ),
      kloc,
      loc,
      prsWithoutLoc,
      prsScanned,
      kpi(
        "mergedKloc",
        "KLOC merged",
        null,
        KpiFormat.Number,
        "thousand lines landed",
        true
      ),
      kpi(
        "mergedLoc",
        MERGED_LOC_LABEL,
        null,
        KpiFormat.Number,
        "lines landed",
        true
      ),
      comparableKpi(
        "cost",
        "Cost",
        totalCost,
        KpiFormat.Currency,
        COST_KPI_SUB,
        reportDelta(totalCost, priorCost)
      ),
      kpi(
        "merge-rate",
        "Merge rate",
        null,
        KpiFormat.Percent,
        "of decided PRs (merged or closed)"
      ),
      prSize,
    ],
    tileAvailability: buildDeliveryTileAvailability({
      hasDecidedPrCohort: false,
      hasTtmEvidence: latencies.length > 0,
    }),
    charts: {
      prTrend: prSplitSeries(trendByDay, range),
      prByRepo: [],
      meanTimeToMerge: ttmHistogram(latencies),
      prByState: [],
      branchLifespan: lifespanHistogram(latencies),
      branchesWithoutPr: [],
    },
  };
}
