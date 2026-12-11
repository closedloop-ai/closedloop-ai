import {
  ArtifactSubtypeInput,
  type ArtifactSubtype as CanonicalArtifactSubtype,
  normalizeArtifactSubtype,
} from "@repo/api/src/types/artifact";
import {
  ArtifactDateField,
  type ArtifactDateWindow,
} from "@repo/api/src/types/artifact-date-filter";
import {
  HIDE_COMPLETED_DOCUMENT_STATUSES,
  HIDE_COMPLETED_ISSUE_STATUSES,
} from "@repo/api/src/types/artifact-hide-completed";
import type { Priority } from "@repo/api/src/types/common";
import type { ArtifactStatus } from "@repo/api/src/types/document";
import {
  type PriorityFilterValue,
  splitPriorityFilter,
} from "@repo/api/src/types/priority-filter";
import { PRIORITY_VALUES } from "@repo/api/src/types/search-query";
import { ArtifactSubtype, ArtifactType, Prisma, withDb } from "@repo/database";
import { sourceVisibleArtifactSql } from "@/lib/github/source-access";
import { toSqlContainsPattern } from "@/lib/sql-like";

export const MAX_TREE_ANCHORS = 500;

export type TreeAnchorFilters = {
  search?: string;
  status?: readonly ArtifactStatus[];
  priority?: readonly PriorityFilterValue[];
  tagIds?: readonly string[];
  projectIds?: readonly string[];
  favoritesOnly?: boolean;
  hideCompletedItems?: boolean;
  dateWindow?: ArtifactDateWindow;
  subtypes?: readonly CanonicalArtifactSubtype[];
};

export type TreeAnchors = {
  ids: string[];
  matchedAtLeast: number;
};

export async function resolveTreeAnchors(
  assigneeId: string,
  organizationId: string,
  viewerUserId: string,
  filters: TreeAnchorFilters = {}
): Promise<TreeAnchors> {
  const narrowing = buildAnchorNarrowingSql(viewerUserId, filters);
  const rows = await withDb((db) =>
    db.$queryRaw<Array<{ id: string }>>(
      assignedNonBranchAnchorsSql(assigneeId, organizationId, narrowing)
    )
  );

  if (rows.length <= MAX_TREE_ANCHORS) {
    return { ids: rows.map((row) => row.id), matchedAtLeast: rows.length };
  }
  return {
    ids: rows.slice(0, MAX_TREE_ANCHORS).map((row) => row.id),
    matchedAtLeast: rows.length,
  };
}

function assignedNonBranchAnchorsSql(
  assigneeId: string,
  organizationId: string,
  narrowing: Prisma.Sql
): Prisma.Sql {
  return Prisma.sql`
      SELECT a.id
      FROM artifacts a
      WHERE ${assignedAnchorScopeSql(assigneeId, organizationId)}
        ${narrowing}
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT ${MAX_TREE_ANCHORS + 1}
    `;
}

export function assignedAnchorScopeSql(
  assigneeId: string,
  organizationId: string
): Prisma.Sql {
  return Prisma.sql`a.organization_id = ${organizationId}::uuid
        AND a.assignee_id = ${assigneeId}::uuid
        AND a.type <> ${ArtifactType.BRANCH}::"ArtifactType"
        AND a.type <> ${SESSION_TYPE_LITERAL}
        AND ${sourceVisibleArtifactSql(Prisma.sql`a.id`, organizationId)}`;
}

export function buildAnchorNarrowingSql(
  viewerUserId: string,
  filters: TreeAnchorFilters
): Prisma.Sql {
  return Prisma.sql`${anchorSubtypeSql(filters.subtypes)} ${anchorStatusSql(filters.status)} ${anchorPrioritySql(filters.priority)} ${anchorTagsSql(filters.tagIds)} ${anchorProjectsSql(filters.projectIds)} ${anchorFavoritesSql(filters.favoritesOnly, viewerUserId)} ${anchorHideCompletedSql(filters.hideCompletedItems)} ${anchorDateSql(filters.dateWindow)} ${anchorSearchSql(filters.search)}`;
}

export function nonTaskTypeExclusionSql(alias: string): Prisma.Sql {
  const table = Prisma.raw(alias);
  return Prisma.sql`AND ${table}.type <> ${BRANCH_TYPE_LITERAL}
        AND ${table}.type <> ${SESSION_TYPE_LITERAL}`;
}

const BRANCH_TYPE_LITERAL = Prisma.raw(
  `'${ArtifactType.BRANCH}'::"ArtifactType"`
);

export const SESSION_TYPE_LITERAL = Prisma.raw(
  `'${ArtifactType.SESSION}'::"ArtifactType"`
);

const PRIORITY_LITERALS: ReadonlyMap<Priority, Prisma.Sql> = new Map(
  PRIORITY_VALUES.map((value) => [value, Prisma.raw(`'${value}'::"Priority"`)])
);

function anchorStatusSql(
  status: readonly ArtifactStatus[] | undefined
): Prisma.Sql {
  if (status === undefined || status.length === 0) {
    return Prisma.empty;
  }
  return Prisma.sql`AND a.status IN (${Prisma.join([...new Set(status)])})`;
}

function anchorPrioritySql(
  priority: readonly PriorityFilterValue[] | undefined
): Prisma.Sql {
  if (priority === undefined || priority.length === 0) {
    return Prisma.empty;
  }
  const { members, includesUnset } = splitPriorityFilter(priority);
  const arms: Prisma.Sql[] = [];
  if (members.length > 0) {
    const literals = members.flatMap((member) => {
      const literal = PRIORITY_LITERALS.get(member);
      return literal ? [literal] : [];
    });
    if (literals.length > 0) {
      arms.push(Prisma.sql`a.priority IN (${Prisma.join(literals)})`);
    }
  }
  if (includesUnset) {
    arms.push(Prisma.sql`a.priority IS NULL`);
  }
  if (arms.length === 0) {
    throw new Error(
      `anchorPrioritySql: ${priority.length} priority facet value(s) resolved to no SQL arm`
    );
  }
  return Prisma.sql`AND (${Prisma.join(arms, " OR ")})`;
}

function anchorTagsSql(tagIds: readonly string[] | undefined): Prisma.Sql {
  if (tagIds === undefined || tagIds.length === 0) {
    return Prisma.empty;
  }
  return Prisma.sql`AND EXISTS (
          SELECT 1
          FROM tag_artifacts ta
          WHERE ta.artifact_id = a.id
            AND ta.tag_id IN (${Prisma.join([...new Set(tagIds)].map((id) => Prisma.sql`${id}::uuid`))})
        )`;
}

function anchorProjectsSql(
  projectIds: readonly string[] | undefined
): Prisma.Sql {
  if (projectIds === undefined || projectIds.length === 0) {
    return Prisma.empty;
  }
  const ids = [...new Set(projectIds)].map((id) => Prisma.sql`${id}::uuid`);
  return Prisma.sql`AND a.project_id IN (${Prisma.join(ids)})`;
}

function anchorFavoritesSql(
  favoritesOnly: boolean | undefined,
  viewerUserId: string
): Prisma.Sql {
  if (favoritesOnly !== true) {
    return Prisma.empty;
  }
  return Prisma.sql`AND EXISTS (
          SELECT 1
          FROM favorite_artifacts fa
          WHERE fa.artifact_id = a.id
            AND fa.user_id = ${viewerUserId}::uuid
        )`;
}

function anchorHideCompletedSql(
  hideCompletedItems: boolean | undefined
): Prisma.Sql {
  if (hideCompletedItems !== true) {
    return Prisma.empty;
  }
  const issueSubtypes = Prisma.join(
    [ArtifactSubtype.FEATURE, ArtifactSubtype.ISSUE].map(
      (subtype) => Prisma.sql`${subtype}`
    )
  );
  return Prisma.sql`AND NOT (
          CASE
            WHEN a.type::text = ${ArtifactType.DOCUMENT}
              AND a.subtype::text IN (${issueSubtypes})
              THEN a.status IN (${statusList(HIDE_COMPLETED_ISSUE_STATUSES)})
            WHEN a.type::text = ${ArtifactType.DOCUMENT}
              THEN a.status IN (${statusList(HIDE_COMPLETED_DOCUMENT_STATUSES)})
            ELSE false
          END
        )`;
}

function anchorDateSql(window: ArtifactDateWindow | undefined): Prisma.Sql {
  if (window === undefined) {
    return Prisma.empty;
  }
  const column =
    window.field === ArtifactDateField.CreatedAt
      ? Prisma.sql`a.created_at`
      : Prisma.sql`a.updated_at`;
  return Prisma.sql`AND ${column} >= ${window.from} AND ${column} <= ${window.to}`;
}

function statusList(statuses: readonly [string, ...string[]]): Prisma.Sql {
  return Prisma.join(statuses.map((status) => Prisma.sql`${status}`));
}

function anchorSearchSql(search: string | undefined): Prisma.Sql {
  const term = search?.trim();
  if (!term) {
    return Prisma.empty;
  }
  const pattern = toSqlContainsPattern(term);
  return Prisma.sql`AND (a.name ILIKE ${pattern} ESCAPE '\\' OR a.slug ILIKE ${pattern} ESCAPE '\\')`;
}

const SUBTYPE_LITERALS: ReadonlyMap<string, Prisma.Sql> = new Map(
  Object.values(ArtifactSubtype).map((value) => [
    value,
    Prisma.raw(`'${value}'::"ArtifactSubtype"`),
  ])
);

function anchorSubtypeSql(
  subtypes: readonly CanonicalArtifactSubtype[] | undefined
): Prisma.Sql {
  if (subtypes === undefined || subtypes.length === 0) {
    return Prisma.empty;
  }
  const requested = new Set<string>(subtypes);
  const literals = Object.values(ArtifactSubtypeInput)
    .filter((spelling) => requested.has(normalizeArtifactSubtype(spelling)))
    .flatMap((spelling) => {
      const literal = SUBTYPE_LITERALS.get(spelling);
      return literal === undefined ? [] : [literal];
    });
  if (literals.length === 0) {
    return Prisma.sql`AND false`;
  }
  return Prisma.sql`AND a.subtype IN (${Prisma.join(literals)})`;
}
