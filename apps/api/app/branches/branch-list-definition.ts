import {
  BranchListGroupField,
  BranchListPullRequestPresence,
} from "@repo/api/src/types/branch-list-contract";
import type { BranchStatusOrdering } from "@repo/api/src/types/branch-status-order";
import {
  type ListFilterClause,
  ListFilterOperator,
  type ListFilterScalar,
  type ListQueryExpression,
  type ListQueryRefused,
  ListSortDirection,
  type ListSortRule,
} from "@repo/api/src/types/list-query-expression";
import {
  BRANCH_LIST_FIELD_BY_FILTER_FACET,
  BranchListField,
} from "@repo/api/src/types/list-query-fields";
import { malformed } from "@repo/api/src/types/list-query-lowering";
import {
  ListQueryTextOrdering,
  listQueryWindowBoundMs,
} from "@repo/api/src/types/list-query-ordering-semantics";
import { ArtifactType, Prisma } from "@repo/database";
import {
  anyOfFilter,
  priorityFilter,
} from "@/app/agent-sessions/service/session-list-field-filters";
import {
  type ListDefinition,
  type ListFieldDefinition,
  type ListFilterResult,
  type ListSortComponent,
  ListSqlType,
} from "@/lib/list-compiler/list-definition";
import { refusedListOperator } from "@/lib/list-compiler/list-filter-sql";
import { branchCandidateSearchTermSql } from "./branch-candidate-read";
import { appendBranchCandidateLocRangePredicate } from "./branch-contribution-sql";
import { BRANCH_LOC_MAX_VALUE } from "./branch-list-query";
import {
  branchListOwnerJoinSql,
  branchListOwnerKeySql,
  branchListOwnerLabelSql,
  branchListRepositoryJoinSql,
  branchListRepositorySql,
} from "./branch-list-sql/branch-list-dimension-sql";
import {
  branchListDateWindowSql,
  branchListLocRangeSql,
  branchListPriorityRankSql,
  branchListSearchTermSql,
  branchListStatusRankSql,
} from "./branch-list-sql/branch-list-filter-sql";
import {
  branchListLastActiveAtSql,
  branchListLastActiveRangeSql,
  branchListLocChangeSql,
  branchListPullRequestPresenceSql,
} from "./branch-list-sql/branch-list-stored-dimension-sql";
import { cloudBranchProductEligibilitySetSql } from "./branch-stored-gate-sql";

export const BRANCH_LIST_ID = "branches";

export type BranchListDateWindow = { startDate?: string; endDate?: string };

export type BranchListScope = {
  organizationId: string;
  statusOrdering: BranchStatusOrdering;
  windows: readonly BranchListDateWindow[];
};

export type BranchListWindowSplit =
  | {
      ok: true;
      expression: ListQueryExpression;
      windows: BranchListDateWindow[];
    }
  | { ok: false; refused: ListQueryRefused };

export const BRANCH_LIST_DEFAULT_SORTS: readonly ListSortRule[] = [
  { field: BranchListField.LastActivity, direction: ListSortDirection.Desc },
];

export function branchListDefinition(
  scope: BranchListScope,
  now: Date
): ListDefinition {
  return {
    id: BRANCH_LIST_ID,
    fromSql: Prisma.sql`artifacts a
      INNER JOIN branch_detail b ON b.artifact_id = a.id
      LEFT JOIN pull_request_detail list_pull_request
        ON list_pull_request.id = b.list_pull_request_detail_id
      ${branchListRepositoryJoinSql()}
      ${branchListOwnerJoinSql()}`,
    populationSql: branchListPopulationSql(scope, now),
    fields: branchListFields(scope, now),
    tiebreak: {
      sql: Prisma.sql`a.id`,
      type: ListSqlType.Uuid,
      direction: ListSortDirection.Asc,
    },
    defaultSorts: BRANCH_LIST_DEFAULT_SORTS,
    trailingSorts: [],
    searchSql: branchListDefinitionSearchSql,
    rowIdSql: Prisma.sql`a.id`,
  };
}

export function splitBranchListDateWindows(
  expression: ListQueryExpression
): BranchListWindowSplit {
  const windows: BranchListDateWindow[] = [];
  const filters: ListFilterClause[] = [];
  for (const clause of expression.filters ?? []) {
    if (
      clause.field !== BranchListField.LastActivity ||
      clause.operator !== ListFilterOperator.IsBetween
    ) {
      filters.push(clause);
      continue;
    }
    const startDate = windowBound(clause.min);
    const endDate = windowBound(clause.max);
    if (startDate === null || endDate === null) {
      return malformedClause(clause);
    }
    windows.push({
      ...(startDate === undefined ? {} : { startDate }),
      ...(endDate === undefined ? {} : { endDate }),
    });
  }
  return {
    ok: true,
    expression:
      expression.filters === undefined
        ? expression
        : { ...expression, filters },
    windows,
  };
}

const COLLATED = {
  kind: "text",
  ordering: ListQueryTextOrdering.Collated,
} as const;
const SCALAR = { kind: "scalar" } as const;
const RANK = { kind: "rank" } as const;

function branchListPopulationSql(
  scope: BranchListScope,
  now: Date
): Prisma.Sql {
  const lastActiveAt = branchListLastActiveAtSql(now);
  return Prisma.join(
    [
      Prisma.sql`a.organization_id = ${scope.organizationId}::uuid`,
      Prisma.sql`a.type = ${ArtifactType.BRANCH}::"ArtifactType"`,
      cloudBranchProductEligibilitySetSql(),
      Prisma.sql`b.organization_id = ${scope.organizationId}::uuid`,
      ...scope.windows.map((window) =>
        branchListDateWindowSql(window, lastActiveAt)
      ),
    ],
    " AND "
  );
}

function branchListDefinitionSearchSql(term: string): Prisma.Sql {
  return Prisma.sql`(${branchCandidateSearchTermSql(term)} AND ${branchListSearchTermSql(
    term,
    {
      branchName: Prisma.sql`b.branch_name`,
      repository: branchListRepositorySql(),
    }
  )})`;
}

function branchListFields(
  scope: BranchListScope,
  now: Date
): Record<BranchListField, ListFieldDefinition> {
  const branchName = Prisma.sql`b.branch_name`;
  const repository = branchListRepositorySql();
  const ownerKey = branchListOwnerKeySql();
  const status = Prisma.sql`b.list_status`;
  const presence = branchListPullRequestPresenceSql();
  const pullRequestNumber = Prisma.sql`list_pull_request.number`;
  const lastActiveRange = branchListLastActiveRangeSql(now);
  const priority = Prisma.sql`a.priority`;
  const ownerLabel = branchListOwnerLabelSql();
  const priorityValue = Prisma.sql`${priority}::text`;
  const groups: Record<BranchListGroupField, BranchListGroup> = {
    [BranchListGroupField.Owner]: {
      valueSql: ownerKey,
      sort: HEADERS_ORDERED_BY_KEY,
      labelSql: ownerLabel,
    },
    [BranchListGroupField.Repository]: {
      valueSql: repository,
      sort: HEADERS_ORDERED_BY_KEY,
    },
    [BranchListGroupField.Status]: { valueSql: status },
    [BranchListGroupField.Priority]: {
      valueSql: priorityValue,
      sort: HEADERS_ORDERED_BY_KEY,
    },
  };
  const fields: Record<BranchListField, ListFieldDefinition> = {
    [BranchListField.Name]: textField(branchName, branchName),
    [BranchListField.Owner]: textField(ownerKey, ownerLabel),
    [BranchListField.Sessions]: {
      sort: [
        component(Prisma.sql`b.session_count`, ListSqlType.Int, false, SCALAR),
      ],
    },
    [BranchListField.Changes]: {
      sort: [
        component(branchListLocChangeSql(), ListSqlType.Int, true, SCALAR),
      ],
      filter: locRangeFilter,
    },
    [BranchListField.Status]: {
      sort: [
        component(
          branchListStatusRankSql(scope.statusOrdering, status),
          ListSqlType.Int,
          true,
          RANK
        ),
      ],
      filter: (clause) =>
        anyOfFilter(clause, (values) => anyOfSql(status, values)),
      facet: { valueSql: status },
    },
    [BranchListField.PullRequest]: {
      sort: [
        component(
          Prisma.sql`CASE WHEN ${pullRequestNumber} IS NOT NULL THEN ${repository} END`,
          ListSqlType.Text,
          true,
          COLLATED
        ),
        component(pullRequestNumber, ListSqlType.Int, true, SCALAR),
      ],
      filter: (clause) =>
        anyOfFilter(
          clause,
          (values) => anyOfSql(presence, values),
          BranchListPullRequestPresence.None
        ),
      facet: { valueSql: presence },
    },
    [BranchListField.LastActivity]: {
      sort: [
        component(
          branchListLastActiveAtSql(now),
          ListSqlType.Timestamp,
          true,
          SCALAR
        ),
      ],
      filter: (clause) =>
        anyOfFilter(clause, (values) =>
          anyOfSql(Prisma.sql`COALESCE(${lastActiveRange}, '')`, values)
        ),
      facet: { valueSql: lastActiveRange },
    },
    [BranchListField.Repo]: textField(repository, repository),
    [BranchListField.Priority]: {
      sort: [
        component(
          branchListPriorityRankSql(priority),
          ListSqlType.Int,
          true,
          RANK
        ),
      ],
      filter: (clause) => priorityFilter(clause, priority),
      facet: { valueSql: priorityValue },
    },
    [BranchListField.Tags]: {
      filter: (clause) =>
        anyOfFilter(
          clause,
          (values) => Prisma.sql`EXISTS (
            SELECT 1
            FROM tag_artifacts ta
            INNER JOIN tags t ON t.id = ta.tag_id
            WHERE ta.artifact_id = a.id
              AND t.organization_id = a.organization_id
              AND t.id::text = ANY(${values}::text[])
          )`
        ),
      facet: {
        pairsSql: Prisma.sql`
          SELECT ta.artifact_id AS row_id, t.id::text AS v
          FROM tag_artifacts ta
          INNER JOIN tags t ON t.id = ta.tag_id
          WHERE t.organization_id = ${scope.organizationId}::uuid`,
        multiValued: true,
      },
    },
  };
  for (const groupField of Object.values(BranchListGroupField)) {
    const field = BRANCH_LIST_FIELD_BY_FILTER_FACET[groupField];
    fields[field] = { ...fields[field], group: groups[groupField] };
  }
  return fields;
}

function component(
  valueSql: Prisma.Sql,
  type: ListSqlType,
  nullable: boolean,
  ordering: ListSortComponent["ordering"]
): ListSortComponent {
  return { valueSql, type, nullable, ordering };
}

function textField(
  value: Prisma.Sql,
  sortValue: Prisma.Sql
): ListFieldDefinition {
  return {
    sort: [component(sortValue, ListSqlType.Text, false, COLLATED)],
    filter: (clause) =>
      anyOfFilter(clause, (values) => anyOfSql(value, values)),
    facet: { valueSql: value },
  };
}

function anyOfSql(value: Prisma.Sql, values: readonly string[]): Prisma.Sql {
  return Prisma.sql`${value} = ANY(${[...values]}::text[])`;
}

function locRangeFilter(clause: ListFilterClause): ListFilterResult {
  if (clause.operator !== ListFilterOperator.IsBetween) {
    return refusedListOperator(clause);
  }
  const locMin = locBound(clause.min);
  const locMax = locBound(clause.max);
  if (locMin === null || locMax === null) {
    return malformedClause(clause);
  }
  const parts: Prisma.Sql[] = [];
  appendBranchCandidateLocRangePredicate(parts, locMin, locMax);
  parts.push(
    branchListLocRangeSql({ locMin, locMax }, branchListLocChangeSql())
  );
  return { ok: true, sql: Prisma.join(parts, " AND ") };
}

function locBound(
  bound: ListFilterScalar | undefined
): number | undefined | null {
  if (bound === undefined) {
    return;
  }
  const value =
    typeof bound === "number" ? bound : Number(bound.trim() || Number.NaN);
  return Number.isInteger(value) && value >= 0 && value <= BRANCH_LOC_MAX_VALUE
    ? value
    : null;
}

function windowBound(
  bound: ListFilterScalar | undefined
): string | undefined | null {
  if (bound === undefined) {
    return;
  }
  if (typeof bound === "number") {
    const instant = new Date(bound);
    return Number.isNaN(instant.getTime()) ? null : instant.toISOString();
  }
  return Number.isFinite(listQueryWindowBoundMs(bound)) ? bound : null;
}

function malformedClause(clause: ListFilterClause): {
  ok: false;
  refused: ListQueryRefused;
} {
  return {
    ok: false,
    refused: malformed({ field: clause.field, operator: clause.operator }),
  };
}

type BranchListGroup = NonNullable<ListFieldDefinition["group"]>;

const HEADERS_ORDERED_BY_KEY: readonly ListSortComponent[] = [];
