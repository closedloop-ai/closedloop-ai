import "server-only";

import {
  artifactStatusLabelRankOrNull,
  artifactStatusLabelRanksFor,
} from "@repo/api/src/types/artifact-status-label-order";
import {
  BRANCH_STATUS_MAPPING,
  DOCUMENT_STATUS_MAPPING,
  ISSUE_STATUS_MAPPING,
  toArtifactStatusFromSession,
} from "@repo/api/src/types/artifact-status-mapping";
import { BranchStatus } from "@repo/api/src/types/branch";
import {
  ProjectArtifactBoardSort,
  ProjectArtifactBoardSortDirection,
} from "@repo/api/src/types/project-artifact-board-page";
import { PRIORITY_ORDINAL } from "@repo/api/src/types/search-query";
import {
  LEGACY_WAITING_WIRE_STATUS,
  normalizeSessionStatus,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { ArtifactSubtype, ArtifactType, Prisma } from "@repo/database";
import { IS_ISSUE_LIFECYCLE_SQL } from "@/lib/artifact-section-order-sql";
import { rankCaseSql } from "@/lib/rank-case-sql";
import { projectArtifactBoardStatusSql } from "./project-artifact-branch-status-sql";

export type BoardRootSort = {
  by: ProjectArtifactBoardSort;
  direction: ProjectArtifactBoardSortDirection;
};

export const BOARD_STACK_RANK_ORDER_SQL = Prisma.sql`a.sort_order ASC NULLS LAST, a.created_at DESC, a.id ASC`;

export function boardRootOrderSql(sort: BoardRootSort | undefined): Prisma.Sql {
  if (!sort || sort.by === ProjectArtifactBoardSort.StackRank) {
    return BOARD_STACK_RANK_ORDER_SQL;
  }
  const descending = sort.direction === ProjectArtifactBoardSortDirection.Desc;
  return Prisma.sql`${Prisma.join(
    boardSortTerms(sort, {
      direction: descending ? Prisma.sql`DESC` : Prisma.sql`ASC`,
      opposite: descending ? Prisma.sql`ASC` : Prisma.sql`DESC`,
    }),
    ", "
  )}, ${BOARD_STACK_RANK_ORDER_SQL}`;
}

export function boardSortIdentitySql(
  sort: BoardRootSort | undefined
): Prisma.Sql {
  switch (sort?.by) {
    case ProjectArtifactBoardSort.Title:
      return Prisma.sql`a.name`;
    case ProjectArtifactBoardSort.Updated:
      return Prisma.sql`a.updated_at::text`;
    case ProjectArtifactBoardSort.Slug:
      return Prisma.sql`COALESCE(a.slug, '')`;
    case ProjectArtifactBoardSort.Type:
      return Prisma.sql`COALESCE(a.subtype::text, '')`;
    case ProjectArtifactBoardSort.Assignee:
      return Prisma.sql`COALESCE(${ASSIGNEE_NAME_SQL}, '')`;
    default:
      return Prisma.sql`''`;
  }
}

function boardSortTerms(
  sort: BoardRootSort,
  { direction, opposite }: { direction: Prisma.Sql; opposite: Prisma.Sql }
): Prisma.Sql[] {
  switch (sort.by) {
    case ProjectArtifactBoardSort.Title:
      return localeTextTerms(Prisma.sql`a.name`, direction, opposite);
    case ProjectArtifactBoardSort.Updated:
      return [Prisma.sql`a.updated_at ${direction}`];
    case ProjectArtifactBoardSort.Slug:
      return [
        Prisma.sql`lower(substring(a.slug from '^[^0-9]*')) ${direction}`,
        Prisma.sql`substring(a.slug from '[0-9]+')::numeric ${direction}`,
        Prisma.sql`lower(a.slug) ${direction}`,
      ];
    case ProjectArtifactBoardSort.Priority:
      return [
        Prisma.sql`${rankCaseSql(Prisma.sql`a.priority::text`, URGENT_FIRST_PRIORITY_RANKS, null)} ${direction} NULLS LAST`,
      ];
    case ProjectArtifactBoardSort.Assignee:
      return localeTextTerms(ASSIGNEE_NAME_SQL, direction, opposite);
    case ProjectArtifactBoardSort.Type:
      return [Prisma.sql`${ROW_TYPE_SQL} COLLATE "C" ${direction}`];
    case ProjectArtifactBoardSort.Status:
      return [
        Prisma.sql`${mixedArtifactStatusLabelRankSql(projectArtifactBoardStatusSql(Prisma.sql`a`))} ${direction} NULLS LAST`,
      ];
    case ProjectArtifactBoardSort.StackRank:
      return [];
    default: {
      const exhaustive: never = sort.by;
      return exhaustive;
    }
  }
}

function localeTextTerms(
  text: Prisma.Sql,
  direction: Prisma.Sql,
  opposite: Prisma.Sql
): Prisma.Sql[] {
  return [
    Prisma.sql`lower(${text}) ${direction}`,
    Prisma.sql`${text} COLLATE "C" ${opposite}`,
  ];
}

const DOCUMENT_TYPE_SQL = Prisma.sql`${ArtifactType.DOCUMENT}::"ArtifactType"`;

const URGENT_FIRST_PRIORITY_RANKS: ReadonlyMap<string, number> = new Map(
  Object.entries(PRIORITY_ORDINAL).map(([priority, ordinal]) => [
    priority,
    -ordinal,
  ])
);

const ASSIGNEE_NAME_SQL = Prisma.sql`(
  SELECT ${userDisplayNameSql(Prisma.raw("assignee"))}
  FROM users assignee
  WHERE assignee.id = a.assignee_id
)`;

const ROW_TYPE_SQL = Prisma.sql`(CASE
  WHEN a.type = ${DOCUMENT_TYPE_SQL} THEN
    CASE WHEN a.subtype::text = ${ArtifactSubtype.ISSUE} THEN ${ArtifactSubtype.FEATURE} ELSE a.subtype::text END
  ELSE a.type::text
END)`;

export function mixedArtifactStatusLabelRankSql(
  branchStatus: Prisma.Sql
): Prisma.Sql {
  return Prisma.sql`(CASE
  WHEN a.type = ${DOCUMENT_TYPE_SQL} AND ${IS_ISSUE_LIFECYCLE_SQL}
    THEN ${rankCaseSql(Prisma.sql`a.status`, ISSUE_LABEL_RANKS, null)}
  WHEN a.type = ${DOCUMENT_TYPE_SQL}
    THEN ${rankCaseSql(Prisma.sql`a.status`, DOCUMENT_LABEL_RANKS, null)}
  WHEN a.type = ${ArtifactType.BRANCH}::"ArtifactType"
    THEN ${rankCaseSql(Prisma.sql`lower(${branchStatus})`, BRANCH_LABEL_RANKS, null)}
  WHEN a.type = ${ArtifactType.SESSION}::"ArtifactType"
    THEN ${rankCaseSql(Prisma.sql`lower(a.status)`, SESSION_LABEL_RANKS, SESSION_MISS_LABEL_RANK)}
END)`;
}

const ISSUE_LABEL_RANKS = artifactStatusLabelRanksFor(ISSUE_STATUS_MAPPING);

const DOCUMENT_LABEL_RANKS = artifactStatusLabelRanksFor(
  DOCUMENT_STATUS_MAPPING
);

const BRANCH_LABEL_RANKS = artifactStatusLabelRanksFor(
  Object.fromEntries(
    Object.values(BranchStatus).map((status) => [
      status,
      BRANCH_STATUS_MAPPING[status],
    ])
  )
);

const SESSION_LABEL_RANKS = artifactStatusLabelRanksFor(
  Object.fromEntries(
    [...Object.values(SESSION_STATUS), LEGACY_WAITING_WIRE_STATUS].map(
      (status) => [status, toArtifactStatusFromSession(status)]
    )
  )
);
const SESSION_MISS_LABEL_RANK = artifactStatusLabelRankOrNull(
  toArtifactStatusFromSession(normalizeSessionStatus(""))
);

export function userDisplayNameSql(user: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`COALESCE(
    NULLIF(trim(concat(COALESCE(${user}.first_name, ''), ' ', COALESCE(${user}.last_name, ''))), ''),
    NULLIF(${user}.email, ''),
    'Unknown user'
  )`;
}
