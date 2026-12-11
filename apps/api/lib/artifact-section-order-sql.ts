import {
  ArtifactGroupByMode,
  ArtifactSectionOrdering,
} from "@repo/api/src/types/artifact-group-by-mode";
import {
  type NormalizedArtifactStatus,
  UNKNOWN_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import { STATUS_DISPLAY_ORDER } from "@repo/api/src/types/artifact-status-display-order";
import {
  artifactStatusKey,
  documentStatusFacetKeys,
} from "@repo/api/src/types/artifact-status-keys";
import { artifactStatusLabelRanksFor } from "@repo/api/src/types/artifact-status-label-order";
import {
  DOCUMENT_STATUS_MAPPING,
  ISSUE_STATUS_MAPPING,
} from "@repo/api/src/types/artifact-status-mapping";
import { artifactStatusRootRank } from "@repo/api/src/types/artifact-status-rank";
import {
  PRIORITY_ORDINAL,
  PRIORITY_VALUES,
} from "@repo/api/src/types/search-query";
import { ArtifactSubtype, Prisma } from "@repo/database";
import { rankCaseSql } from "@/lib/rank-case-sql";

const ISSUE_LIFECYCLE_SUBTYPES = [
  ArtifactSubtype.FEATURE,
  ArtifactSubtype.ISSUE,
] as const;

export const IS_ISSUE_LIFECYCLE_SQL = Prisma.sql`a.subtype IN (${Prisma.join(
  ISSUE_LIFECYCLE_SUBTYPES.map(
    (subtype) => Prisma.sql`${subtype}::"ArtifactSubtype"`
  )
)})`;

const STATUS_DISPLAY_RANKS = new Map(
  STATUS_DISPLAY_ORDER.map((status, index) => [status, index])
);

function statusDisplayRankSql(subject: Prisma.Sql): Prisma.Sql {
  return rankCaseSql(
    subject,
    STATUS_DISPLAY_RANKS,
    STATUS_DISPLAY_ORDER.length
  );
}

const COERCED_STATUS_SQL = Prisma.sql`
  CASE
    WHEN ${IS_ISSUE_LIFECYCLE_SQL} THEN
      CASE WHEN a.status IN (${Prisma.join(
        Object.keys(ISSUE_STATUS_MAPPING)
      )}) THEN a.status ELSE ${issueFallbackStatus()} END
    ELSE
      CASE WHEN a.status IN (${Prisma.join(
        Object.keys(DOCUMENT_STATUS_MAPPING)
      )}) THEN a.status ELSE ${documentFallbackStatus()} END
  END`;

const ROOT_RANK_SQL = Prisma.sql`
  CASE
    WHEN ${IS_ISSUE_LIFECYCLE_SQL}
      THEN ${rankCaseSql(Prisma.sql`a.status`, rootRanksFor(ISSUE_STATUS_MAPPING), artifactStatusRootRank(null))}
    ELSE ${rankCaseSql(Prisma.sql`a.status`, rootRanksFor(DOCUMENT_STATUS_MAPPING), artifactStatusRootRank(null))}
  END`;

export function sectionValueSql(
  mode: ArtifactGroupByMode,
  ordering: ArtifactSectionOrdering
): Prisma.Sql {
  if (mode === ArtifactGroupByMode.Priority) {
    return Prisma.sql`a.priority::text`;
  }
  if (mode === ArtifactGroupByMode.Assignee) {
    return Prisma.sql`a.assignee_id::text`;
  }
  return ordering === ArtifactSectionOrdering.Vocabulary
    ? COERCED_STATUS_SQL
    : Prisma.sql`a.status`;
}

export function sectionOrderColumnsSql(mode: ArtifactGroupByMode): Prisma.Sql {
  if (mode === ArtifactGroupByMode.Priority) {
    return Prisma.sql`, ${rankCaseSql(Prisma.sql`a.priority::text`, new Map(Object.entries(PRIORITY_ORDINAL)), -1)} AS priority_rank`;
  }
  if (mode === ArtifactGroupByMode.Assignee) {
    return Prisma.sql`, assignee.first_name AS assignee_first_name, assignee.last_name AS assignee_last_name, assignee.email AS assignee_email`;
  }
  return Prisma.sql`, ${ROOT_RANK_SQL} AS root_rank, ${statusDisplayRankSql(Prisma.sql`a.status`)} AS raw_status_rank, ${statusDisplayRankSql(COERCED_STATUS_SQL)} AS coerced_status_rank`;
}

export function sectionOrderBySql(
  mode: ArtifactGroupByMode,
  ordering: ArtifactSectionOrdering
): Prisma.Sql {
  if (mode === ArtifactGroupByMode.Priority) {
    return Prisma.sql`min(priority_rank) DESC, section_value ASC NULLS LAST`;
  }
  if (mode === ArtifactGroupByMode.Assignee) {
    return Prisma.sql`min(assignee_first_name) ASC NULLS LAST, min(assignee_last_name) ASC NULLS LAST, min(assignee_email) ASC NULLS LAST, section_value ASC NULLS LAST`;
  }
  if (ordering === ArtifactSectionOrdering.RootFirst) {
    return Prisma.sql`min(root_rank) ASC, min(raw_status_rank) ASC, section_value COLLATE "C" ASC`;
  }
  const rank =
    ordering === ArtifactSectionOrdering.Vocabulary
      ? Prisma.sql`min(coerced_status_rank)`
      : Prisma.sql`min(raw_status_rank)`;
  return Prisma.sql`${rank} ASC, min(row_ord) ASC`;
}

function issueFallbackStatus(): string {
  return fallbackFor(ISSUE_STATUS_MAPPING, "BACKLOG");
}

function documentFallbackStatus(): string {
  return fallbackFor(DOCUMENT_STATUS_MAPPING, "DRAFT");
}

function fallbackFor(
  mapping: Readonly<Record<string, unknown>>,
  expected: string
): string {
  if (!Object.hasOwn(mapping, expected)) {
    throw new Error(
      `artifact-section-order-sql: ${expected} is not in its lifecycle vocabulary`
    );
  }
  return expected;
}

function rootRanksFor(
  mapping: Readonly<Record<string, { root: string }>>
): ReadonlyMap<string, number> {
  return new Map(
    Object.entries(mapping).map(([status, { root }]) => [
      status,
      artifactStatusRootRank(root),
    ])
  );
}

export function artifactStatusLabelRankOrNullSql(): Prisma.Sql {
  return Prisma.sql`(CASE WHEN COALESCE(${IS_ISSUE_LIFECYCLE_SQL}, FALSE)
    THEN ${rankCaseSql(Prisma.sql`a.status`, ISSUE_STATUS_LABEL_RANKS, null)}
    ELSE ${rankCaseSql(Prisma.sql`a.status`, DOCUMENT_STATUS_LABEL_RANKS, null)}
  END)`;
}

const ISSUE_STATUS_LABEL_RANKS =
  artifactStatusLabelRanksFor(ISSUE_STATUS_MAPPING);

const DOCUMENT_STATUS_LABEL_RANKS = artifactStatusLabelRanksFor(
  DOCUMENT_STATUS_MAPPING
);

export function artifactStatusRootRankOrNullSql(): Prisma.Sql {
  return Prisma.sql`NULLIF(${ROOT_RANK_SQL}, ${artifactStatusRootRank(null)})`;
}

export function artifactPriorityRankUrgentFirstSql(): Prisma.Sql {
  const ranks = new Map(
    [...PRIORITY_VALUES]
      .reverse()
      .map((priority, index) => [String(priority), index])
  );
  const miss = ranks.size;
  return Prisma.sql`NULLIF(${rankCaseSql(Prisma.sql`a.priority::text`, ranks, miss)}, ${miss})`;
}

export function artifactStatusRootSql(): Prisma.Sql {
  return statusFoldSql((normalized) => normalized.root);
}

function statusFoldSql(
  pick: (normalized: NormalizedArtifactStatus) => string
): Prisma.Sql {
  const arm = (
    mapping: Readonly<Record<string, NormalizedArtifactStatus>>
  ): Prisma.Sql => {
    const arms = Object.entries(mapping).map(
      ([status, normalized]) =>
        Prisma.sql`WHEN ${status} THEN ${pick(normalized)}`
    );
    return Prisma.sql`(CASE a.status ${Prisma.join(arms, " ")} ELSE ${UNKNOWN_ARTIFACT_STATUS.root} END)::text`;
  };
  return Prisma.sql`(CASE WHEN COALESCE(${IS_ISSUE_LIFECYCLE_SQL}, FALSE) THEN ${arm(ISSUE_STATUS_MAPPING)} ELSE ${arm(DOCUMENT_STATUS_MAPPING)} END)`;
}

export function artifactStatusFacetKeysSql(): Prisma.Sql {
  const arm = (
    mapping: Readonly<Record<string, NormalizedArtifactStatus>>,
    keys: (normalized: NormalizedArtifactStatus) => readonly string[]
  ): Prisma.Sql => {
    const arms = Object.entries(mapping).map(
      ([status, normalized]) =>
        Prisma.sql`WHEN ${status} THEN ${textArraySql(keys(normalized))}`
    );
    return Prisma.sql`(CASE a.status ${Prisma.join(arms, " ")} ELSE ${textArraySql([UNKNOWN_ARTIFACT_STATUS.root])} END)`;
  };
  return Prisma.sql`(CASE WHEN COALESCE(${IS_ISSUE_LIFECYCLE_SQL}, FALSE) THEN ${arm(ISSUE_STATUS_MAPPING, (normalized) => [artifactStatusKey(normalized)])} ELSE ${arm(DOCUMENT_STATUS_MAPPING, documentStatusFacetKeys)} END)`;
}

function textArraySql(values: readonly string[]): Prisma.Sql {
  return Prisma.sql`ARRAY[${Prisma.join(values)}]::text[]`;
}
