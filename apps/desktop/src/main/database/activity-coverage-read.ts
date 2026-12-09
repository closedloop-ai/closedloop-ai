import { AutonomyBand } from "@repo/api/src/types/session-activity-metrics";
import type {
  ActivityCoverageAxis,
  ActivityCoverageBucket,
  ActivityCoverageCell,
  ActivityCoverageData,
} from "../../shared/diagnostics-contract.js";
import type { Harness } from "../collectors/types.js";
import { microCentsToUsd, usdToMicroCents } from "../cost/cost-math.js";
import {
  ATTRIBUTION_METRIC_VERSION,
  COHORT_AXIS_VALUES,
  CohortAxis,
  cohortValue,
  coverageCellFromMicro,
  LengthBand,
  type SessionCohort,
} from "../telemetry/attribution-metrics.js";
import type { DesktopPrisma } from "./prisma-client.js";

export type ActivityCoverageRawRead = <T>(
  sql: string,
  ...values: unknown[]
) => Promise<T>;

export function activityCoverageRawRead(
  prisma: DesktopPrisma
): ActivityCoverageRawRead {
  return <T>(sql: string, ...values: unknown[]) =>
    prisma.read((reader) => reader.$queryRawUnsafe<T>(sql, ...values));
}

type CohortGroupRow = {
  harness: string | null;
  autonomy_band: string;
  closedloop_user: number | bigint;
  formula_offset: number | bigint;
  length_band: string;
  covered_spend_usd: number | null;
  total_spend_usd: number | null;
  spend_low_conf_usd: number | null;
  spend_medium_conf_usd: number | null;
  spend_high_conf_usd: number | null;
  session_count: number | bigint;
};

type CoverageAccum = {
  coveredMicro: number;
  totalMicro: number;
  lowMicro: number;
  mediumMicro: number;
  highMicro: number;
  sessions: number;
};

function emptyAccum(): CoverageAccum {
  return {
    coveredMicro: 0,
    totalMicro: 0,
    lowMicro: 0,
    mediumMicro: 0,
    highMicro: 0,
    sessions: 0,
  };
}

function addAccum(target: CoverageAccum, source: CoverageAccum): void {
  target.coveredMicro += source.coveredMicro;
  target.totalMicro += source.totalMicro;
  target.lowMicro += source.lowMicro;
  target.mediumMicro += source.mediumMicro;
  target.highMicro += source.highMicro;
  target.sessions += source.sessions;
}

function sumToMicro(value: number | null): number {
  return usdToMicroCents(value ?? 0);
}

function groupRowToAccum(row: CohortGroupRow): CoverageAccum {
  return {
    coveredMicro: sumToMicro(row.covered_spend_usd),
    totalMicro: sumToMicro(row.total_spend_usd),
    lowMicro: sumToMicro(row.spend_low_conf_usd),
    mediumMicro: sumToMicro(row.spend_medium_conf_usd),
    highMicro: sumToMicro(row.spend_high_conf_usd),
    sessions: Number(row.session_count),
  };
}

function rowCohort(row: CohortGroupRow): SessionCohort {
  return {
    harness: (row.harness as Harness | null) ?? null,
    autonomyBand: row.autonomy_band as AutonomyBand,
    closedloopUser: Number(row.closedloop_user) !== 0,
    lengthBand: row.length_band as LengthBand,
  };
}

function finalizeCell(accum: CoverageAccum): ActivityCoverageCell {
  const cell = coverageCellFromMicro(
    accum.coveredMicro,
    accum.totalMicro,
    accum.sessions
  );
  return {
    ...cell,
    spendLowConfUsd: microCentsToUsd(accum.lowMicro),
    spendMediumConfUsd: microCentsToUsd(accum.mediumMicro),
    spendHighConfUsd: microCentsToUsd(accum.highMicro),
  };
}

const ORDINAL_AXIS_BUCKETS: Partial<Record<CohortAxis, readonly string[]>> = {
  [CohortAxis.AutonomyBand]: Object.values(AutonomyBand),
  [CohortAxis.LengthBand]: Object.values(LengthBand),
};

function bucketComparator(
  axis: CohortAxis
): (a: ActivityCoverageBucket, b: ActivityCoverageBucket) => number {
  const order = ORDINAL_AXIS_BUCKETS[axis];
  return (a, b) => {
    if (order) {
      const ai = order.indexOf(a.bucket);
      const bi = order.indexOf(b.bucket);
      const rank = (ai < 0 ? order.length : ai) - (bi < 0 ? order.length : bi);
      if (rank !== 0) {
        return rank;
      }
    }
    if (a.bucket < b.bucket) {
      return -1;
    }
    if (a.bucket > b.bucket) {
      return 1;
    }
    return 0;
  };
}

export function foldCohortGroups(
  rows: readonly CohortGroupRow[]
): ActivityCoverageData {
  const overall = emptyAccum();
  let staleSessionCount = 0;
  let unrecognizedFormulaSessionCount = 0;
  const byAxis = new Map<CohortAxis, Map<string, CoverageAccum>>();
  for (const axis of COHORT_AXIS_VALUES) {
    byAxis.set(axis, new Map<string, CoverageAccum>());
  }

  for (const row of rows) {
    const accum = groupRowToAccum(row);
    const formulaOffset = Number(row.formula_offset);
    if (formulaOffset < 0) {
      staleSessionCount += accum.sessions;
      continue;
    }
    if (formulaOffset > 0) {
      unrecognizedFormulaSessionCount += accum.sessions;
      continue;
    }
    addAccum(overall, accum);
    const cohort = rowCohort(row);
    for (const axis of COHORT_AXIS_VALUES) {
      const buckets = byAxis.get(axis);
      if (!buckets) {
        continue;
      }
      const key = cohortValue(axis, cohort);
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = emptyAccum();
        buckets.set(key, bucket);
      }
      addAccum(bucket, accum);
    }
  }

  const axes: ActivityCoverageAxis[] = COHORT_AXIS_VALUES.map((axis) => ({
    axis,
    buckets: [...(byAxis.get(axis)?.entries() ?? [])]
      .map(([bucket, accum]) => ({ bucket, cell: finalizeCell(accum) }))
      .sort(bucketComparator(axis)),
  }));

  return {
    overall: finalizeCell(overall),
    axes,
    staleSessionCount,
    unrecognizedFormulaSessionCount,
  };
}

export async function getActivityCoverage(
  queryRaw: ActivityCoverageRawRead
): Promise<ActivityCoverageData> {
  const rows = await queryRaw<CohortGroupRow[]>(
    `SELECT harness,
            autonomy_band,
            closedloop_user,
            length_band,
            CASE
              WHEN metric_version < $1 THEN -1
              WHEN metric_version > $1 THEN 1
              ELSE 0
            END                        AS formula_offset,
            SUM(covered_spend_usd)     AS covered_spend_usd,
            SUM(total_spend_usd)       AS total_spend_usd,
            SUM(spend_low_conf_usd)    AS spend_low_conf_usd,
            SUM(spend_medium_conf_usd) AS spend_medium_conf_usd,
            SUM(spend_high_conf_usd)   AS spend_high_conf_usd,
            COUNT(*)                   AS session_count
     FROM session_activity_metrics
     GROUP BY harness, autonomy_band, closedloop_user, length_band, formula_offset`,
    ATTRIBUTION_METRIC_VERSION
  );
  return foldCohortGroups(rows);
}

export async function readActivityCoverageOrUnknown(
  queryRaw: ActivityCoverageRawRead,
  log: (message: string) => void
): Promise<ActivityCoverageData | undefined> {
  try {
    return await getActivityCoverage(queryRaw);
  } catch (error) {
    log(
      `activity-coverage read failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return;
  }
}
