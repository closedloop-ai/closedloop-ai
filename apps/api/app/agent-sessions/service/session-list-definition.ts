import { SESSION_UNKNOWN_COST_BUCKET_ID } from "@repo/api/src/agent-session-filters";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import {
  ListSortDirection,
  type ListSortRule,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { ListQueryTextOrdering } from "@repo/api/src/types/list-query-ordering-semantics";
import { sessionSortsNarrowLastActivity } from "@repo/api/src/types/session-list-query-capabilities";
import {
  RETIRED_DISPLAY_FACET_SPELLINGS,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import {
  SessionStatusOrderingName,
  sessionStatusLabelRank,
  sessionStatusRootRankOrNull,
} from "@repo/api/src/types/session-status-root-order";
import { Prisma } from "@repo/database";
import { isUuid } from "@/lib/is-uuid";
import {
  type ListDefinition,
  type ListFieldDefinition,
  type ListSortComponent,
  ListSqlType,
} from "@/lib/list-compiler/list-definition";
import { listTimestampRangeFilter } from "@/lib/list-compiler/list-filter-sql";
import { rankCaseSql } from "@/lib/rank-case-sql";
import { logicalSessionExtraCostSql } from "./logical-session-usage";
import { anyOfFilter, priorityFilter } from "./session-list-field-filters";
import {
  sessionAutonomyFacetSql,
  sessionAutonomySql,
  sessionChangePresenceFacetSql,
  sessionChangePresenceSql,
  sessionCostBucketFacetSql,
  sessionCostBucketSql,
  sessionDurationMsSql,
  sessionPrAssociationFacetSql,
  sessionPrAssociationSql,
  sessionPriorityRankSql,
  sessionProjectFacetPairsSql,
  sessionProjectLinkSql,
  sessionQualityFacetSql,
  sessionQualitySql,
  sessionSearchSql,
  utcWallClockSql,
} from "./session-list-field-sql";

export const SESSION_LIST_ID = "agent-sessions";

export type SessionListScope = {
  organizationId: string;
  viewerId?: string;
  viewerScope?: AgentSessionViewerScope;
  teamId?: string;
  userId?: string;
  projectId?: string;
  completedAfter?: string;
  componentSlug?: string;
  statusOrdering: SessionStatusOrdering;
};

export type SessionStatusOrdering = {
  name: SessionStatusOrderingName;
  sort: readonly ListSortComponent[];
  trailingSorts: readonly ListSortRule[];
};

export type SessionListDefinitionOptions = {
  componentSessionIds: readonly string[] | undefined;
  customFieldGroups?: Readonly<Record<string, ListFieldDefinition>>;
};

const SESSION_IDENTITY_FIELD = "sessionIdentity";

const COLLATED = {
  kind: "text",
  ordering: ListQueryTextOrdering.Collated,
} as const;
const CODE_UNIT = {
  kind: "text",
  ordering: ListQueryTextOrdering.CodeUnit,
} as const;
const SCALAR = { kind: "scalar" } as const;
const RANK = { kind: "rank" } as const;

export function sessionListDefinition(
  scope: SessionListScope,
  now: Date,
  options: SessionListDefinitionOptions
): ListDefinition {
  return {
    id: SESSION_LIST_ID,
    fromSql: Prisma.sql`session_detail sd JOIN artifacts a ON a.id = sd.artifact_id`,
    populationSql: sessionListPopulationSql(scope, options),
    fields: { ...sessionListFields(scope, now), ...options.customFieldGroups },
    tiebreak: {
      sql: Prisma.sql`sd.artifact_id`,
      type: ListSqlType.Uuid,
      direction: ListSortDirection.Desc,
    },
    defaultSorts: SESSION_LIST_DEFAULT_SORTS,
    trailingSorts: [],
    searchSql: sessionSearchSql,
    rowIdSql: Prisma.sql`sd.artifact_id`,
  };
}

export const SESSION_LIST_DEFAULT_SORTS: readonly ListSortRule[] = [
  { field: SessionListField.LastActivity, direction: ListSortDirection.Desc },
  { field: SessionListField.Started, direction: ListSortDirection.Desc },
];

export function resolveSessionListSorts(
  sorts: readonly ListSortRule[] | undefined,
  statusOrdering: SessionStatusOrdering
): ListSortRule[] {
  const seen = new Set<string>();
  const rules: ListSortRule[] = [];
  for (const rule of sorts ?? []) {
    const field =
      rule.field === SessionListField.Assignee
        ? SessionListField.User
        : rule.field;
    if (seen.has(field)) {
      continue;
    }
    seen.add(field);
    rules.push({ field, direction: rule.direction });
  }
  if (rules.length === 0) {
    return [...SESSION_LIST_DEFAULT_SORTS];
  }
  if (sessionSortsNarrowLastActivity(rules.map((rule) => rule.field))) {
    rules.push({
      field: SessionListField.Started,
      direction: ListSortDirection.Desc,
    });
  }
  if (seen.has(SessionListField.Status)) {
    rules.push(...statusOrdering.trailingSorts);
  }
  return rules;
}

function sessionListPopulationSql(
  scope: SessionListScope,
  options: SessionListDefinitionOptions
): Prisma.Sql {
  const clauses: Prisma.Sql[] = [
    Prisma.sql`sd.organization_id = ${scope.organizationId}::uuid`,
    Prisma.sql`sd.canonical_copy_id IS NULL`,
  ];
  if (scope.viewerScope === AgentSessionViewerScope.Team) {
    clauses.push(
      scope.teamId === undefined
        ? Prisma.sql`FALSE`
        : Prisma.sql`EXISTS (
            SELECT 1 FROM team_members tm
            WHERE tm.user_id = a.created_by_id AND tm.team_id = ${scope.teamId}::uuid
          )`
    );
  }
  if (scope.viewerScope === AgentSessionViewerScope.Self) {
    clauses.push(
      scope.viewerId === undefined
        ? Prisma.sql`FALSE`
        : Prisma.sql`a.created_by_id = ${scope.viewerId}::uuid`
    );
  } else if (scope.userId !== undefined) {
    clauses.push(Prisma.sql`a.assignee_id = ${scope.userId}::uuid`);
  }
  if (scope.projectId !== undefined) {
    clauses.push(Prisma.sql`a.project_id = ${scope.projectId}::uuid`);
  }
  if (scope.completedAfter !== undefined) {
    clauses.push(
      Prisma.sql`sd.session_ended_at >= ${utcWallClockSql(new Date(scope.completedAfter))}`
    );
  }
  if (scope.componentSlug !== undefined) {
    if (options.componentSessionIds === undefined) {
      throw new Error(
        "sessionListDefinition: a componentSlug scope needs its resolved componentSessionIds"
      );
    }
    clauses.push(
      Prisma.sql`sd.artifact_id = ANY(${[...options.componentSessionIds]}::uuid[])`
    );
  }
  return Prisma.join(clauses, " AND ");
}

function sessionListFields(
  scope: SessionListScope,
  now: Date
): Record<string, ListFieldDefinition> {
  const owner: ListFieldDefinition = {
    sort: [
      component(
        Prisma.sql`sd.owner_sort_key`,
        ListSqlType.Text,
        true,
        COLLATED
      ),
    ],
  };
  const fields: Record<SessionListField, ListFieldDefinition> = {
    [SessionListField.User]: {
      ...owner,
      filter: (clause) =>
        anyOfFilter(clause, (values) => {
          const ids = values.filter(isUuid);
          return ids.length === 0
            ? Prisma.sql`FALSE`
            : Prisma.sql`a.assignee_id = ANY(${ids}::uuid[])`;
        }),
      facet: { valueSql: Prisma.sql`a.assignee_id::text` },
      group: { valueSql: Prisma.sql`a.assignee_id::text` },
    },
    [SessionListField.Assignee]: owner,
    [SessionListField.Status]: {
      sort: [...scope.statusOrdering.sort],
      filter: (clause) =>
        anyOfFilter(clause, (values) => {
          const persisted = values.filter(
            (value) =>
              !(RETIRED_DISPLAY_FACET_SPELLINGS as readonly string[]).includes(
                value
              )
          );
          return persisted.length === 0
            ? Prisma.sql`FALSE`
            : Prisma.sql`a.status IN (${Prisma.join(persisted)})`;
        }),
      facet: { valueSql: Prisma.sql`a.status` },
      group: {
        valueSql: SESSION_STATUS_GROUP_KEY_SQL,
        sort: statusOrderingSort(
          scope.statusOrdering.name,
          SESSION_STATUS_GROUP_KEY_SQL
        ),
      },
    },
    [SessionListField.Repo]: textField(
      Prisma.sql`sd.repository_full_name`,
      true
    ),
    [SessionListField.Harness]: {
      ...textField(Prisma.sql`sd.harness`, false),
      group: {
        valueSql: HARNESS_GROUP_KEY_SQL,
        sort: [
          component(HARNESS_GROUP_KEY_SQL, ListSqlType.Text, true, COLLATED),
        ],
      },
    },
    [SessionListField.Model]: {
      ...textField(Prisma.sql`sd.model`, true),
      group: {
        valueSql: MODEL_GROUP_KEY_SQL,
        sort: [
          component(MODEL_GROUP_KEY_SQL, ListSqlType.Text, true, COLLATED),
        ],
      },
    },
    [SessionListField.Autonomy]: {
      sort: [component(Prisma.sql`sd.autonomy`, ListSqlType.Int, true, SCALAR)],
      filter: (clause) =>
        anyOfFilter(clause, sessionAutonomySql, AUTONOMY_UNKNOWN_TIER),
      facet: { valueSql: sessionAutonomyFacetSql() },
    },
    [SessionListField.Duration]: {
      sort: [
        component(sessionDurationMsSql(now), ListSqlType.Float, true, SCALAR),
      ],
    },
    [SessionListField.Cost]: {
      sort: [
        component(
          Prisma.sql`(sd.estimated_cost + session_cost_sort.extra_cost)::float8`,
          ListSqlType.Float,
          true,
          SCALAR
        ),
      ],
      joinSql: Prisma.sql`LEFT JOIN LATERAL (
        SELECT ${logicalSessionExtraCostSql(scope.organizationId)} AS extra_cost
        OFFSET 0
      ) AS session_cost_sort ON TRUE`,
      filter: (clause) =>
        anyOfFilter(
          clause,
          sessionCostBucketSql,
          SESSION_UNKNOWN_COST_BUCKET_ID
        ),
      facet: { valueSql: sessionCostBucketFacetSql() },
    },
    [SessionListField.Started]: {
      sort: [
        component(
          Prisma.sql`sd.session_started_at`,
          ListSqlType.Timestamp,
          false,
          SCALAR
        ),
      ],
    },
    [SessionListField.Priority]: {
      sort: [component(sessionPriorityRankSql(), ListSqlType.Int, true, RANK)],
      filter: (clause) => priorityFilter(clause, Prisma.sql`a.priority`),
      facet: { valueSql: Prisma.sql`a.priority::text` },
      group: { valueSql: Prisma.sql`a.priority::text` },
    },
    [SessionListField.Updated]: {
      sort: [
        component(
          Prisma.sql`sd.record_updated_at`,
          ListSqlType.Timestamp,
          true,
          SCALAR
        ),
      ],
    },
    [SessionListField.LastActivity]: {
      sort: [
        component(
          LOGICAL_LAST_ACTIVITY_SQL,
          ListSqlType.Timestamp,
          false,
          SCALAR
        ),
      ],
      filter: (clause) =>
        listTimestampRangeFilter(clause, LOGICAL_LAST_ACTIVITY_SQL),
    },
    [SessionListField.ChangePresence]: {
      filter: (clause) => anyOfFilter(clause, sessionChangePresenceSql),
      facet: { valueSql: sessionChangePresenceFacetSql() },
    },
    [SessionListField.PrAssociation]: {
      filter: (clause) =>
        anyOfFilter(clause, (values) =>
          sessionPrAssociationSql(scope.organizationId, values)
        ),
      facet: { valueSql: sessionPrAssociationFacetSql(scope.organizationId) },
    },
    [SessionListField.Quality]: {
      filter: (clause) => anyOfFilter(clause, sessionQualitySql),
      facet: { valueSql: sessionQualityFacetSql() },
    },
    [SessionListField.ProjectIds]: {
      filter: (clause) =>
        anyOfFilter(clause, (values) =>
          sessionProjectLinkSql(scope.organizationId, values.filter(isUuid))
        ),
      facet: {
        pairsSql: sessionProjectFacetPairsSql(scope.organizationId),
        multiValued: true,
      },
    },
  };
  return {
    ...fields,
    [SESSION_IDENTITY_FIELD]: {
      sort: [
        component(
          Prisma.sql`sd.compute_target_id::text`,
          ListSqlType.Text,
          false,
          CODE_UNIT
        ),
        component(
          Prisma.sql`sd.external_session_id`,
          ListSqlType.Text,
          false,
          CODE_UNIT
        ),
      ],
    },
  };
}

const AUTONOMY_UNKNOWN_TIER = "unknown";

function component(
  valueSql: Prisma.Sql,
  type: ListSqlType,
  nullable: boolean,
  ordering: ListSortComponent["ordering"]
): ListSortComponent {
  return { valueSql, type, nullable, ordering };
}

function textField(column: Prisma.Sql, nullable: boolean): ListFieldDefinition {
  return {
    sort: [component(column, ListSqlType.Text, nullable, COLLATED)],
    filter: (clause) =>
      anyOfFilter(
        clause,
        (values) => Prisma.sql`${column} = ANY(${values}::text[])`
      ),
    facet: { valueSql: column },
  };
}

const SESSION_STATUS_LABEL_SORT: ListSortComponent[] = [
  component(
    rankCaseSql(
      Prisma.sql`a.status`,
      sessionStatusLabelRanks(),
      sessionStatusLabelRank(null)
    ),
    ListSqlType.Int,
    false,
    RANK
  ),
];

export const SESSION_STATUS_SORT_ORDERING_NAME = "label_az";

const SESSION_STATUS_SORT_TRAILING_RULES: ListSortRule[] = [
  { field: SESSION_IDENTITY_FIELD, direction: ListSortDirection.Desc },
];

export const SESSION_STATUS_RAW_ORDERING: SessionStatusOrdering = {
  name: SessionStatusOrderingName.Vocabulary,
  sort: SESSION_STATUS_LABEL_SORT,
  trailingSorts: SESSION_STATUS_SORT_TRAILING_RULES,
};

export const SESSION_STATUS_ROOT_FIRST_ORDERING: SessionStatusOrdering = {
  name: SessionStatusOrderingName.RootFirst,
  sort: SESSION_STATUS_LABEL_SORT,
  trailingSorts: SESSION_STATUS_SORT_TRAILING_RULES,
};

function statusOrderingSort(
  name: SessionStatusOrderingName,
  status: Prisma.Sql
): ListSortComponent[] {
  return name === SessionStatusOrderingName.RootFirst
    ? [
        component(
          rankCaseSql(status, sessionStatusRootRanks(), null),
          ListSqlType.Int,
          true,
          RANK
        ),
      ]
    : [component(status, ListSqlType.Text, false, CODE_UNIT)];
}

function sessionStatusRootRanks(): Map<string, number> {
  const ranks = new Map<string, number>();
  for (const status of Object.values(SESSION_STATUS)) {
    const rank = sessionStatusRootRankOrNull(status);
    if (rank !== null) {
      ranks.set(status, rank);
    }
  }
  return ranks;
}

function sessionStatusLabelRanks(): Map<string, number> {
  const ranks = new Map<string, number>();
  for (const status of Object.values(SESSION_STATUS)) {
    const rank = sessionStatusLabelRank(status);
    if (rank !== null) {
      ranks.set(status, rank);
    }
  }
  return ranks;
}

const LOGICAL_LAST_ACTIVITY_SQL = Prisma.sql`COALESCE(sd.merged_last_activity_at, sd.last_activity_at)`;

const HARNESS_GROUP_KEY_SQL = Prisma.sql`NULLIF(lower(btrim(sd.harness)), '')`;

const MODEL_GROUP_KEY_SQL = Prisma.sql`NULLIF(btrim(sd.model), '')`;

const SESSION_STATUS_GROUP_KEY_SQL = Prisma.sql`(CASE WHEN a.status IN (${Prisma.join(Object.values(SESSION_STATUS))}) THEN a.status ELSE ${SESSION_STATUS.ACTIVE} END)`;
