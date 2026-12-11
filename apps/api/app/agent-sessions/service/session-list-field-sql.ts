import {
  costBucketRawBounds,
  costFilterIncludesUnknown,
  getSessionCostBucket,
  isExhaustiveCostFilter,
  SESSION_COST_BUCKETS,
  SESSION_UNKNOWN_COST_BUCKET_ID,
  SessionChangePresenceId,
  SessionPrAssociationId,
} from "@repo/api/src/agent-session-filters";
import {
  autonomyTierRange,
  SESSION_AUTONOMY_TIER_FILTER_OPTIONS,
} from "@repo/api/src/session-autonomy-tiers";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { SUBSCRIPTION_BILLING_MODES } from "@repo/api/src/types/billing-mode";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Prisma } from "@repo/database";
import { artifactPriorityRankUrgentFirstSql } from "@/lib/artifact-section-order-sql";
import { metricSessionPrLinkSql } from "@/lib/session-pr-links-sql";
import { toSqlContainsPattern } from "@/lib/sql-like";
import { sessionSubstantiveSql } from "./session-substantive-predicate";

function substantiveSql(): Prisma.Sql {
  return sessionSubstantiveSql("sd");
}

function subscriptionSql(): Prisma.Sql {
  return Prisma.sql`sd.billing_mode IN (${Prisma.join([
    ...SUBSCRIPTION_BILLING_MODES,
  ])})`;
}

function costKnownSql(): Prisma.Sql {
  return Prisma.sql`(sd.estimated_cost > 0 OR (${subscriptionSql()} AND ${substantiveSql()}))`;
}

function costUnknownSql(): Prisma.Sql {
  return Prisma.sql`(
  COALESCE(sd.estimated_cost, 0) <= 0
  AND (
    sd.billing_mode IS NULL
    OR NOT ${subscriptionSql()}
    OR (${subscriptionSql()} AND NOT ${substantiveSql()})
  )
)`;
}

function hasChangesSql(): Prisma.Sql {
  return Prisma.sql`(
  COALESCE(sd.files_changed, 0) > 0
  OR COALESCE(sd.lines_added, 0) > 0
  OR COALESCE(sd.lines_removed, 0) > 0
  OR COALESCE(sd.branch_files_changed, 0) > 0
  OR COALESCE(sd.branch_lines_added, 0) > 0
  OR COALESCE(sd.branch_lines_removed, 0) > 0
)`;
}

function hasPrSql(organizationId: string): Prisma.Sql {
  return Prisma.sql`(
  (sd.pull_requests IS NOT NULL AND sd.pull_requests <> '[]'::jsonb)
  OR sd.artifact_id IN (
    SELECT prl.source_id
    FROM artifact_links prl
    WHERE prl.organization_id = ${organizationId}::uuid
      AND ${metricSessionPrLinkSql(Prisma.sql`prl`)}
  )
)`;
}

export function sessionQualitySql(values: readonly string[]): Prisma.Sql {
  const arms: Prisma.Sql[] = [];
  for (const value of new Set(values)) {
    if (value === "substantive") {
      arms.push(substantiveSql());
    } else if (value === "idle") {
      arms.push(Prisma.sql`NOT ${substantiveSql()}`);
    } else if (value === "all") {
      return Prisma.sql`TRUE`;
    }
  }
  return orArms(arms, Prisma.sql`FALSE`);
}

export function sessionQualityFacetSql(): Prisma.Sql {
  return Prisma.sql`CASE WHEN ${substantiveSql()} THEN 'substantive' ELSE 'idle' END`;
}

export function sessionAutonomySql(tiers: readonly string[]): Prisma.Sql {
  const arms = tiers.flatMap((tier) => {
    const range = autonomyTierRange(tier);
    return range ? [autonomyRangeSql(range)] : [];
  });
  return orArms(arms, Prisma.sql`TRUE`);
}

export function sessionAutonomyFacetSql(): Prisma.Sql {
  return Prisma.sql`CASE ${Prisma.join(
    SESSION_AUTONOMY_TIER_FILTER_OPTIONS.flatMap((option) => {
      const range = autonomyTierRange(option.value);
      return range
        ? [Prisma.sql`WHEN ${autonomyRangeSql(range)} THEN ${option.value}`]
        : [];
    }),
    " "
  )} END`;
}

export function sessionCostBucketSql(buckets: readonly string[]): Prisma.Sql {
  if (buckets.length === 0 || isExhaustiveCostFilter(buckets)) {
    return Prisma.sql`TRUE`;
  }
  const numeric = buckets.flatMap((id) => {
    const bucket = getSessionCostBucket(id);
    return bucket ? [costRangeSql(bucket)] : [];
  });
  const arms: Prisma.Sql[] = [];
  if (numeric.length > 0) {
    arms.push(
      Prisma.sql`((${Prisma.join(numeric, " OR ")}) AND ${costKnownSql()})`
    );
  }
  if (costFilterIncludesUnknown(buckets)) {
    arms.push(costUnknownSql());
  }
  return orArms(arms, Prisma.sql`TRUE`);
}

export function sessionCostBucketFacetSql(): Prisma.Sql {
  return Prisma.sql`CASE
  WHEN ${costUnknownSql()} THEN ${SESSION_UNKNOWN_COST_BUCKET_ID}
  WHEN ${costKnownSql()} THEN CASE ${Prisma.join(
    SESSION_COST_BUCKETS.map(
      (bucket) => Prisma.sql`WHEN ${costRangeSql(bucket)} THEN ${bucket.id}`
    ),
    " "
  )} END
END`;
}

export function sessionChangePresenceSql(
  options: readonly string[]
): Prisma.Sql {
  const arms = options.flatMap((option) => {
    if (option === SessionChangePresenceId.HasChanges) {
      return [hasChangesSql()];
    }
    if (option === SessionChangePresenceId.NoChanges) {
      return [Prisma.sql`NOT ${hasChangesSql()}`];
    }
    return [];
  });
  return orArms(arms, Prisma.sql`TRUE`);
}

export function sessionChangePresenceFacetSql(): Prisma.Sql {
  return Prisma.sql`CASE WHEN ${hasChangesSql()} THEN ${SessionChangePresenceId.HasChanges} ELSE ${SessionChangePresenceId.NoChanges} END`;
}

export function sessionPrAssociationSql(
  organizationId: string,
  options: readonly string[]
): Prisma.Sql {
  const arms = options.flatMap((option) => {
    if (option === SessionPrAssociationId.HasPr) {
      return [hasPrSql(organizationId)];
    }
    if (option === SessionPrAssociationId.NoPr) {
      return [Prisma.sql`NOT ${hasPrSql(organizationId)}`];
    }
    return [];
  });
  return orArms(arms, Prisma.sql`TRUE`);
}

export function sessionPrAssociationFacetSql(
  organizationId: string
): Prisma.Sql {
  return Prisma.sql`CASE WHEN ${hasPrSql(organizationId)} THEN ${SessionPrAssociationId.HasPr} ELSE ${SessionPrAssociationId.NoPr} END`;
}

export function sessionProjectLinkSql(
  organizationId: string,
  projectIds: readonly string[] | undefined
): Prisma.Sql {
  const projectClause =
    projectIds === undefined
      ? Prisma.sql`pd.project_id IS NOT NULL`
      : Prisma.sql`pd.project_id = ANY(${[...projectIds]}::uuid[])`;
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM artifact_links pl
    JOIN artifacts pd
      ON pd.id = pl.target_id
     AND pd.organization_id = ${organizationId}::uuid
    WHERE pl.source_id = sd.artifact_id
      AND pl.organization_id = ${organizationId}::uuid
      AND pl.link_type = ${LinkType.RelatesTo}::"LinkType"
      AND pd.type = ${ArtifactType.Document}::"ArtifactType"
      AND ${projectClause}
  )`;
}

export function sessionProjectFacetPairsSql(
  organizationId: string
): Prisma.Sql {
  return Prisma.sql`
    SELECT pl.source_id AS row_id, pd.project_id::text AS v
    FROM artifact_links pl
    JOIN artifacts pd
      ON pd.id = pl.target_id
     AND pd.organization_id = ${organizationId}::uuid
    WHERE pl.organization_id = ${organizationId}::uuid
      AND pl.link_type = ${LinkType.RelatesTo}::"LinkType"
      AND pd.type = ${ArtifactType.Document}::"ArtifactType"
      AND pd.project_id IS NOT NULL`;
}

function autonomyRangeSql(range: {
  gte?: number;
  lt?: number;
  isNull?: boolean;
}): Prisma.Sql {
  if (range.isNull) {
    return Prisma.sql`sd.autonomy IS NULL`;
  }
  const bounds: Prisma.Sql[] = [];
  if (range.gte !== undefined) {
    bounds.push(Prisma.sql`sd.autonomy >= ${range.gte}`);
  }
  if (range.lt !== undefined) {
    bounds.push(Prisma.sql`sd.autonomy < ${range.lt}`);
  }
  return bounds.length === 0
    ? Prisma.sql`sd.autonomy IS NOT NULL`
    : Prisma.sql`(${Prisma.join(bounds, " AND ")})`;
}

function costRangeSql(
  bucket: (typeof SESSION_COST_BUCKETS)[number]
): Prisma.Sql {
  const { gte, lt } = costBucketRawBounds(bucket);
  return lt === null
    ? Prisma.sql`sd.estimated_cost >= ${gte}`
    : Prisma.sql`(sd.estimated_cost >= ${gte} AND sd.estimated_cost < ${lt})`;
}

function orArms(arms: readonly Prisma.Sql[], empty: Prisma.Sql): Prisma.Sql {
  return arms.length === 0 ? empty : Prisma.sql`(${Prisma.join(arms, " OR ")})`;
}

export function sessionSearchSql(term: string): Prisma.Sql {
  const pattern = toSqlContainsPattern(term);
  return Prisma.sql`(
    sd.name_override ILIKE ${pattern} ESCAPE '\\'
    OR a.name ILIKE ${pattern} ESCAPE '\\'
    OR sd.external_session_id ILIKE ${pattern} ESCAPE '\\'
    OR sd.harness ILIKE ${pattern} ESCAPE '\\'
    OR sd.repository_full_name ILIKE ${pattern} ESCAPE '\\'
    OR sd.model ILIKE ${pattern} ESCAPE '\\'
  )`;
}

export function sessionDurationMsSql(now: Date): Prisma.Sql {
  const end = Prisma.sql`(CASE
    WHEN a.status IN (${SESSION_STATUS.INACTIVE}, ${SESSION_STATUS.ERROR}) THEN sd.session_ended_at
    ELSE ${utcWallClockSql(now)}
  END)`;
  return Prisma.sql`(CASE
    WHEN ${end} > sd.session_started_at
    THEN (EXTRACT(EPOCH FROM (${end} - sd.session_started_at)) * 1000)::float8
  END)`;
}

export function utcWallClockSql(instant: Date): Prisma.Sql {
  return Prisma.sql`(${instant.toISOString()}::timestamptz AT TIME ZONE 'UTC')::timestamp(3)`;
}

export function sessionPriorityRankSql(): Prisma.Sql {
  return artifactPriorityRankUrgentFirstSql();
}

export const SESSION_PRIORITY_ORDERING_NAME = "urgent_first";
