import {
  HIDE_COMPLETED_DOCUMENT_STATUSES,
  HIDE_COMPLETED_ISSUE_STATUSES,
} from "@repo/api/src/types/artifact-hide-completed";
import {
  ASSIGNED_TREE_SORT_TEXT_ORDERING,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import type {
  DocumentListRecency,
  DocumentTypeInput,
} from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  type ListFilterClause,
  ListFilterOperator,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { ListQueryTextOrdering } from "@repo/api/src/types/list-query-ordering-semantics";
import {
  PRIORITY_FILTER_VALUES,
  type PriorityFilterValue,
  splitPriorityFilter,
} from "@repo/api/src/types/priority-filter";
import { ProjectStatus } from "@repo/api/src/types/project";
import { ArtifactType, Prisma } from "@repo/database";
import {
  artifactPriorityRankUrgentFirstSql,
  artifactStatusFacetKeysSql,
  artifactStatusLabelRankOrNullSql,
  artifactStatusRootRankOrNullSql,
  artifactStatusRootSql,
  IS_ISSUE_LIFECYCLE_SQL,
} from "@/lib/artifact-section-order-sql";
import {
  artifactAssigneeDisplayNameSql,
  artifactAssigneeSortJoinSql,
  artifactRowTypeSql,
} from "@/lib/artifact-sort-key-sql";
import { sourceVisibleArtifactSql } from "@/lib/github/source-access";
import {
  type ListDefinition,
  type ListFieldDefinition,
  type ListFilterResult,
  type ListSortComponent,
  ListSqlType,
} from "@/lib/list-compiler/list-definition";
import {
  listAnyOfFilter,
  listNullableIdFilter,
  listRelationFilter,
  listTimestampRangeFilter,
  refusedListOperator,
} from "@/lib/list-compiler/list-filter-sql";
import { collatedTextSql } from "@/lib/list-compiler/list-order-sql";
import { escapeSqlLikeLiteral } from "@/lib/sql-like";
import {
  buildDocumentTypeFilter,
  resolveDocumentListRecencyDays,
} from "./document-list-query";

export const DOCUMENT_LIST_ID = "documents";

export type DocumentListScope = {
  organizationId: string;
  viewerUserId?: string;
  artifactIds?: readonly string[];
  type?: DocumentTypeInput;
  types?: DocumentTypeInput[];
  projectId?: string;
  unassignedProject?: boolean;
  assigneeId?: string;
  createdById?: string;
  recencyDays?: number | typeof DocumentListRecency.All;
  includeArchivedProjects?: boolean;
  hideCompletedItems?: boolean;
};

const MILLISECONDS_PER_DAY = 86_400_000;

const DOCUMENT_TYPE_LITERAL = Prisma.raw(
  `'${ArtifactType.DOCUMENT}'::"ArtifactType"`
);

export function documentListDefinition(
  scope: DocumentListScope,
  now: Date,
  customFields: Readonly<Record<string, ListFieldDefinition>>
): ListDefinition {
  return {
    id: DOCUMENT_LIST_ID,
    fromSql: Prisma.sql`artifacts a`,
    populationSql: documentListPopulationSql(scope, now),
    fields: {
      ...documentListFields(scope.viewerUserId),
      ...customFields,
    },
    tiebreak: {
      sql: Prisma.sql`a.id`,
      type: ListSqlType.Uuid,
      direction: ListSortDirection.Desc,
    },
    defaultSorts: [
      { field: DocumentListField.Created, direction: ListSortDirection.Desc },
    ],
    trailingSorts: [
      { field: DocumentListField.Created, direction: ListSortDirection.Desc },
    ],
    searchSql: documentSearchSql,
    rowIdSql: Prisma.sql`a.id`,
  };
}

export function documentListPopulationSql(
  scope: DocumentListScope,
  now: Date
): Prisma.Sql {
  const clauses: Prisma.Sql[] = [
    Prisma.sql`a.organization_id = ${scope.organizationId}::uuid`,
    Prisma.sql`a.type = ${DOCUMENT_TYPE_LITERAL}`,
    sourceVisibleArtifactSql(Prisma.sql`a.id`, scope.organizationId),
  ];
  const subtypes = storedSubtypes(scope);
  if (subtypes !== undefined) {
    clauses.push(
      subtypes.length === 0
        ? Prisma.sql`FALSE`
        : Prisma.sql`a.subtype IN (${Prisma.join(
            subtypes.map((subtype) => Prisma.sql`${subtype}::"ArtifactSubtype"`)
          )})`
    );
  }
  if (scope.artifactIds !== undefined) {
    clauses.push(Prisma.sql`a.id = ANY(${[...scope.artifactIds]}::uuid[])`);
  }
  if (scope.projectId) {
    clauses.push(Prisma.sql`a.project_id = ${scope.projectId}::uuid`);
  } else if (scope.unassignedProject) {
    clauses.push(Prisma.sql`a.project_id IS NULL`);
  }
  if (scope.assigneeId) {
    clauses.push(Prisma.sql`a.assignee_id = ${scope.assigneeId}::uuid`);
  }
  if (scope.createdById) {
    clauses.push(Prisma.sql`a.created_by_id = ${scope.createdById}::uuid`);
  }
  const days = resolveDocumentListRecencyDays(scope);
  if (days !== undefined) {
    const since = new Date(now.getTime() - days * MILLISECONDS_PER_DAY);
    clauses.push(
      Prisma.sql`a.updated_at >= ${since.toISOString()}::timestamp(3)`
    );
  }
  if (
    scope.includeArchivedProjects === false &&
    scope.projectId === undefined
  ) {
    clauses.push(Prisma.sql`(a.project_id IS NULL OR EXISTS (
      SELECT 1 FROM projects p
      WHERE p.id = a.project_id
        AND p.status <> ${ProjectStatus.Archived}::"ProjectStatus"
    ))`);
  }
  if (scope.hideCompletedItems === true) {
    clauses.push(hideCompletedSql());
  }
  return Prisma.join(clauses, " AND ");
}

function storedSubtypes(scope: DocumentListScope): string[] | undefined {
  const { subtype } = buildDocumentTypeFilter(scope);
  if (subtype === undefined) {
    return undefined;
  }
  return typeof subtype === "string" ? [subtype] : [...subtype.in];
}

function hideCompletedSql(): Prisma.Sql {
  const isIssue = Prisma.sql`COALESCE(${IS_ISSUE_LIFECYCLE_SQL}, FALSE)`;
  return Prisma.sql`NOT (
    (${isIssue} AND a.status IN (${Prisma.join([...HIDE_COMPLETED_ISSUE_STATUSES])}))
    OR (NOT ${isIssue} AND a.status IN (${Prisma.join([...HIDE_COMPLETED_DOCUMENT_STATUSES])}))
  )`;
}

function documentSearchSql(term: string): Prisma.Sql {
  const pattern = `%${escapeSqlLikeLiteral(term)}%`;
  return Prisma.sql`(a.name ILIKE ${pattern} OR a.slug ILIKE ${pattern})`;
}

function documentListFields(
  viewerUserId: string | undefined
): Record<DocumentListField, ListFieldDefinition> {
  const text = (ordering: ListQueryTextOrdering) =>
    ({ kind: "text", ordering }) as const;
  const rank = { kind: "rank" } as const;
  const scalar = { kind: "scalar" } as const;
  return {
    [DocumentListField.Title]: {
      sort: [
        {
          valueSql: Prisma.sql`a.name`,
          type: ListSqlType.Text,
          nullable: false,
          ordering: text(
            ASSIGNED_TREE_SORT_TEXT_ORDERING[AssignedTreeSortKey.Title]
          ),
        },
      ],
    },
    [DocumentListField.Slug]: {
      sort: [
        {
          valueSql: Prisma.sql`NULLIF(a.slug, '')`,
          type: ListSqlType.Text,
          nullable: true,
          ordering: text(
            ASSIGNED_TREE_SORT_TEXT_ORDERING[AssignedTreeSortKey.Slug]
          ),
        },
      ],
    },
    [DocumentListField.Type]: {
      sort: [
        {
          valueSql: artifactRowTypeSql(),
          type: ListSqlType.Text,
          nullable: true,
          ordering: text(
            ASSIGNED_TREE_SORT_TEXT_ORDERING[AssignedTreeSortKey.Type]
          ),
        },
      ],
    },
    [DocumentListField.Status]: {
      sort: [...STATUS_SORT_COMPONENTS],
      filter: (clause) =>
        listAnyOfFilter(
          clause,
          (values) => Prisma.sql`a.status IN (${Prisma.join(values)})`
        ),
      facet: { valueSql: Prisma.sql`a.status` },
      group: { valueSql: Prisma.sql`a.status` },
    },
    [DocumentListField.StatusKey]: {
      filter: (clause) =>
        listAnyOfFilter(
          clause,
          (values) =>
            Prisma.sql`${artifactStatusFacetKeysSql()} && ARRAY[${Prisma.join(values)}]::text[]`
        ),
      facet: { valueSql: artifactStatusFacetKeysSql(), multiValued: true },
    },
    [DocumentListField.StatusRoot]: {
      sort: [
        {
          valueSql: artifactStatusRootRankOrNullSql(),
          type: ListSqlType.Int,
          nullable: true,
          ordering: rank,
        },
      ],
      filter: (clause) =>
        listAnyOfFilter(
          clause,
          (values) =>
            Prisma.sql`${artifactStatusRootSql()} IN (${Prisma.join(values)})`
        ),
      facet: { valueSql: artifactStatusRootSql() },
      group: { valueSql: artifactStatusRootSql() },
    },
    [DocumentListField.CurrentVersion]: {
      sort: [
        {
          valueSql: Prisma.sql`(SELECT dd.latest_version FROM document_detail dd WHERE dd.artifact_id = a.id)`,
          type: ListSqlType.Int,
          nullable: true,
          ordering: scalar,
        },
      ],
    },
    [DocumentListField.Priority]: {
      sort: [
        {
          valueSql: artifactPriorityRankUrgentFirstSql(),
          type: ListSqlType.Int,
          nullable: true,
          ordering: rank,
        },
      ],
      filter: priorityFilter,
      facet: { valueSql: Prisma.sql`a.priority::text` },
      group: { valueSql: Prisma.sql`a.priority::text` },
    },
    [DocumentListField.Owner]: {
      sort: [
        {
          valueSql: artifactAssigneeDisplayNameSql(),
          type: ListSqlType.Text,
          nullable: true,
          ordering: text(
            ASSIGNED_TREE_SORT_TEXT_ORDERING[AssignedTreeSortKey.Assignee]
          ),
        },
      ],
      joinSql: artifactAssigneeSortJoinSql(true),
      filter: (clause) =>
        listNullableIdFilter(clause, Prisma.sql`a.assignee_id`),
      facet: { valueSql: Prisma.sql`a.assignee_id::text` },
      group: {
        valueSql: Prisma.sql`a.assignee_id::text`,
        labelSql: OWNER_NAME_SQL,
      },
    },
    [DocumentListField.CreatedBy]: {
      filter: (clause) =>
        listNullableIdFilter(clause, Prisma.sql`a.created_by_id`),
    },
    [DocumentListField.Updated]: {
      sort: [
        {
          valueSql: Prisma.sql`a.updated_at`,
          type: ListSqlType.Timestamp,
          nullable: false,
          ordering: scalar,
        },
      ],
      filter: (clause) =>
        listTimestampRangeFilter(clause, Prisma.sql`a.updated_at`),
    },
    [DocumentListField.Created]: {
      sort: [
        {
          valueSql: Prisma.sql`a.created_at`,
          type: ListSqlType.Timestamp,
          nullable: false,
          ordering: scalar,
        },
      ],
      filter: (clause) =>
        listTimestampRangeFilter(clause, Prisma.sql`a.created_at`),
    },
    [DocumentListField.StackRank]: {
      sort: [
        {
          valueSql: Prisma.sql`a.sort_order`,
          type: ListSqlType.Int,
          nullable: true,
          ordering: scalar,
        },
        {
          valueSql: Prisma.sql`a.created_at`,
          type: ListSqlType.Timestamp,
          nullable: false,
          ordering: scalar,
          inverted: true,
        },
        {
          valueSql: Prisma.sql`a.id`,
          type: ListSqlType.Uuid,
          nullable: false,
          ordering: scalar,
        },
      ],
    },
    [DocumentListField.Tags]: {
      sort: [
        {
          valueSql: Prisma.sql`sort_tags.names`,
          type: ListSqlType.Text,
          nullable: true,
          ordering: text(ListQueryTextOrdering.Collated),
        },
      ],
      joinSql: TAG_NAMES_SORT_JOIN_SQL,
      filter: (clause) =>
        listRelationFilter(clause, (ids) =>
          ids === undefined
            ? Prisma.sql`EXISTS (SELECT 1 FROM tag_artifacts t WHERE t.artifact_id = a.id)`
            : Prisma.sql`EXISTS (SELECT 1 FROM tag_artifacts t WHERE t.artifact_id = a.id AND t.tag_id = ANY(${ids}::uuid[]))`
        ),
      facet: {
        valueSql: Prisma.sql`ARRAY(SELECT t.tag_id::text FROM tag_artifacts t WHERE t.artifact_id = a.id)`,
        multiValued: true,
      },
    },
    [DocumentListField.Favorites]: {
      filter: (clause) =>
        listRelationFilter(clause, () => {
          if (viewerUserId === undefined) {
            throw new Error(
              "documentListDefinition: the favorites field needs viewerUserId, which the server supplies from the caller"
            );
          }
          return Prisma.sql`EXISTS (SELECT 1 FROM favorite_artifacts f WHERE f.artifact_id = a.id AND f.user_id = ${viewerUserId}::uuid)`;
        }),
    },
    [DocumentListField.Project]: {
      sort: [
        {
          valueSql: Prisma.sql`sort_project.name`,
          type: ListSqlType.Text,
          nullable: true,
          ordering: text(ListQueryTextOrdering.Collated),
        },
      ],
      joinSql: Prisma.sql`LEFT JOIN projects sort_project
        ON sort_project.id = a.project_id
       AND sort_project.organization_id = a.organization_id`,
      filter: (clause) =>
        listNullableIdFilter(clause, Prisma.sql`a.project_id`),
      facet: { valueSql: Prisma.sql`a.project_id::text` },
      group: {
        valueSql: Prisma.sql`a.project_id::text`,
        sort: [
          {
            valueSql: PROJECT_NAME_SQL,
            type: ListSqlType.Text,
            nullable: true,
            ordering: text(ListQueryTextOrdering.Collated),
          },
        ],
        labelSql: PROJECT_NAME_SQL,
      },
    },
  };
}

function priorityFilter(clause: ListFilterClause): ListFilterResult {
  switch (clause.operator) {
    case ListFilterOperator.IsAnyOf: {
      const { members, includesUnset } = splitPriorityFilter(
        clause.values.map(String).filter(isPriorityFilterValue)
      );
      const arms: Prisma.Sql[] = [];
      if (members.length > 0) {
        arms.push(
          Prisma.sql`a.priority IN (${Prisma.join(
            members.map((member) => Prisma.sql`${member}::"Priority"`)
          )})`
        );
      }
      if (includesUnset || clause.includeEmpty === true) {
        arms.push(Prisma.sql`a.priority IS NULL`);
      }
      return {
        ok: true,
        sql:
          arms.length === 0
            ? Prisma.sql`FALSE`
            : Prisma.sql`(${Prisma.join(arms, " OR ")})`,
      };
    }
    case ListFilterOperator.IsEmpty:
      return { ok: true, sql: Prisma.sql`a.priority IS NULL` };
    case ListFilterOperator.IsNotEmpty:
      return { ok: true, sql: Prisma.sql`a.priority IS NOT NULL` };
    default:
      return refusedListOperator(clause);
  }
}

function isPriorityFilterValue(value: string): value is PriorityFilterValue {
  return PRIORITY_FILTER_VALUES.some((member) => member === value);
}

const STATUS_SORT_COMPONENTS: readonly ListSortComponent[] = [
  {
    valueSql: artifactStatusLabelRankOrNullSql(),
    type: ListSqlType.Int,
    nullable: true,
    ordering: { kind: "rank" },
  },
  {
    valueSql: Prisma.sql`a.status`,
    type: ListSqlType.Text,
    nullable: false,
    ordering: { kind: "text", ordering: ListQueryTextOrdering.CodeUnit },
  },
];

const OWNER_NAME_SQL = Prisma.sql`NULLIF(${artifactAssigneeDisplayNameSql()}, '')`;

const TAG_NAMES_SORT_JOIN_SQL = Prisma.sql`LEFT JOIN LATERAL (
  SELECT string_agg(
    sort_tag.name,
    ' ' ORDER BY ${collatedTextSql(Prisma.sql`sort_tag.name`, ListQueryTextOrdering.Collated)}, sort_tag.id
  ) AS names
  FROM tag_artifacts sort_tag_link
  JOIN tags sort_tag ON sort_tag.id = sort_tag_link.tag_id
  WHERE sort_tag_link.artifact_id = a.id
) sort_tags ON TRUE`;

const PROJECT_NAME_SQL = Prisma.sql`(SELECT p.name FROM projects p WHERE p.id = a.project_id)`;
