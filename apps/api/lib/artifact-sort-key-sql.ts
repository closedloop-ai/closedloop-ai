import { ArtifactSubtypeInput } from "@repo/api/src/types/artifact";
import {
  ASSIGNED_TREE_SORT_TEXT_ORDERING,
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import { normalizeDocumentType } from "@repo/api/src/types/document";
import { ArtifactType, Prisma } from "@repo/database";
import {
  artifactPriorityRankUrgentFirstSql,
  artifactStatusLabelRankOrNullSql,
} from "@/lib/artifact-section-order-sql";
import { collatedTextSql } from "@/lib/list-compiler/list-order-sql";

const DOCUMENT_TYPE_LITERAL = Prisma.raw(
  `'${ArtifactType.DOCUMENT}'::"ArtifactType"`
);

function artifactSortKeyExpressionSql(
  key: SingleExpressionSortKey
): Prisma.Sql {
  switch (key) {
    case AssignedTreeSortKey.Title:
      return collatedSql(Prisma.sql`a.name`, key);
    case AssignedTreeSortKey.Type:
      return collatedSql(artifactRowTypeSql(), key);
    case AssignedTreeSortKey.Updated:
      return Prisma.sql`a.updated_at`;
    case AssignedTreeSortKey.Assignee:
      return collatedSql(artifactAssigneeDisplayNameSql(), key);
    case AssignedTreeSortKey.Slug:
      return collatedSql(Prisma.sql`NULLIF(a.slug, '')`, key);
    default:
      return unsupportedSortKey(key);
  }
}

export function artifactSortTermsSql(
  key: AssignedTreeSortKey,
  direction: AssignedTreeSortDirection
): Prisma.Sql {
  const dir = artifactSortDirectionSql(direction);
  if (key === AssignedTreeSortKey.Priority) {
    return Prisma.sql`${artifactPriorityRankUrgentFirstSql()} ${dir} NULLS LAST`;
  }
  if (key === AssignedTreeSortKey.Status) {
    return Prisma.sql`${artifactStatusLabelRankOrNullSql()} ${dir} NULLS LAST`;
  }
  return Prisma.sql`${artifactSortKeyExpressionSql(key)} ${dir}`;
}

function unsupportedSortKey(key: never): Prisma.Sql {
  throw new TypeError(`Unsupported assigned-tree sort key: ${String(key)}`);
}

export function artifactRowTypeSql(): Prisma.Sql {
  const arms = Object.values(ArtifactSubtypeInput).map(
    (subtype) =>
      Prisma.sql`WHEN ${subtype} THEN ${normalizeDocumentType(subtype)}`
  );
  return Prisma.sql`CASE
      WHEN a.type = ${DOCUMENT_TYPE_LITERAL}
        THEN CASE a.subtype::text ${Prisma.join(arms, " ")} END
      ELSE a.type::text
    END`;
}

export function artifactAssigneeDisplayNameSql(): Prisma.Sql {
  return Prisma.sql`CASE
      WHEN a.assignee_id IS NULL THEN NULL
      ELSE COALESCE(
        NULLIF(btrim(concat_ws(' ', assignee.first_name, assignee.last_name)), ''),
        assignee.email
      )
    END`;
}

export function artifactAssigneeSortJoinSql(needed: boolean): Prisma.Sql {
  if (needed) {
    return Prisma.sql`LEFT JOIN users assignee
      ON assignee.id = a.assignee_id
     AND assignee.organization_id = a.organization_id`;
  }
  return Prisma.empty;
}

export function artifactSortDirectionSql(
  direction: AssignedTreeSortDirection
): Prisma.Sql {
  return direction === AssignedTreeSortDirection.Asc
    ? Prisma.raw("ASC")
    : Prisma.raw("DESC");
}

function collatedSql(
  expression: Prisma.Sql,
  key: keyof typeof ASSIGNED_TREE_SORT_TEXT_ORDERING
): Prisma.Sql {
  return collatedTextSql(expression, ASSIGNED_TREE_SORT_TEXT_ORDERING[key]);
}

type SingleExpressionSortKey = Exclude<
  AssignedTreeSortKey,
  typeof AssignedTreeSortKey.Status | typeof AssignedTreeSortKey.Priority
>;
