import "server-only";

import { createHash } from "node:crypto";
import {
  ArtifactDateField,
  type ArtifactDateWindow,
} from "@repo/api/src/types/artifact-date-filter";
import {
  HIDE_COMPLETED_BRANCH_STATUSES,
  HIDE_COMPLETED_DOCUMENT_STATUSES,
  HIDE_COMPLETED_ISSUE_STATUSES,
} from "@repo/api/src/types/artifact-hide-completed";
import { DISPLAYED_ARTIFACT_STATUS } from "@repo/api/src/types/artifact-status";
import {
  DOCUMENT_STATUS_OPTIONS,
  DocumentStatus,
  ISSUE_STATUS_OPTIONS,
  IssueStatus,
} from "@repo/api/src/types/document";
import { LIST_PAGE_EMPTY_GROUP_KEY } from "@repo/api/src/types/list-page-contract";
import {
  PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
  PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID,
} from "@repo/api/src/types/project-artifact-board-move";
import {
  PROJECT_ARTIFACT_BOARD_UNASSIGNED_FILTER,
  type ProjectArtifactBoardFilters,
  ProjectArtifactBoardGroup,
} from "@repo/api/src/types/project-artifact-board-page";
import { PROJECT_TREE_MAX_VISIBLE_LEVELS } from "@repo/api/src/types/project-tree";
import { TERMINAL_SESSION_STATUSES } from "@repo/api/src/types/session-status";
import {
  ArtifactSubtype,
  ArtifactType,
  LinkType as DatabaseLinkType,
  Prisma,
  type TransactionClient,
} from "@repo/database";
import { z } from "zod";
import { toSqlContainsPattern } from "@/lib/sql-like";
import {
  boardListToolbarFilterSql,
  boardRelatedSessionTargetsSql,
  priorityFilterArmsSql,
} from "./project-artifact-board-list-filters";
import {
  type BoardRootSort,
  boardRootOrderSql,
  boardSortIdentitySql,
} from "./project-artifact-board-sort";
import {
  projectArtifactBoardStatusSql,
  projectArtifactBranchStatusSql,
} from "./project-artifact-branch-status-sql";

export const BoardStatusEvidence = {
  Projected: "projected",
  Stored: "stored",
} as const;
export type BoardStatusEvidence =
  (typeof BoardStatusEvidence)[keyof typeof BoardStatusEvidence];

export type BoardRootLane = {
  count: number;
  id: string;
  label?: string;
  loadedCount: number;
  representedCount: number;
};

export type BoardRootAggregate = {
  lanes: BoardRootLane[];
  pageDescendantCounts: Map<string, number>;
  revision: string;
  total: number;
};

type BoardRootScope = {
  branchStatusJson: string;
  filters: ProjectArtifactBoardFilters | undefined;
  groupBy: ProjectArtifactBoardGroup;
  customFieldGroupSql?: Prisma.Sql;
  customFieldLabelSql?: Prisma.Sql;
  organizationId: string;
  projectId: string;
  sort?: BoardRootSort;
  statusEvidence: BoardStatusEvidence;
  viewerUserId: string;
};

export async function readBoardRootAggregate(
  db: TransactionClient,
  scope: BoardRootScope,
  page: { loadedThrough: number; offset: number }
): Promise<BoardRootAggregate> {
  const rows = await db.$queryRaw<
    Array<{
      count: number | null;
      digest: string;
      label: string | null;
      laneId: string | null;
      loadedCount: number | null;
      pageDescendantCounts: unknown;
      representedCount: number | null;
      total: number;
    }>
  >(Prisma.sql`
    WITH RECURSIVE status_map AS (SELECT ${scope.branchStatusJson}::jsonb AS statuses),${relatedSessionTargetsCteSql(scope)}
    ordered AS (
      SELECT
        a.id AS root_id,
        ${boardLaneSql(scope)} AS lane_id,
        ${scope.customFieldLabelSql ?? Prisma.sql`NULL::text`} AS lane_label,
        ROW_NUMBER() OVER (ORDER BY ${boardRootOrderSql(scope.sort)}) AS position,
        concat_ws(
          ',',
          a.id::text,
          ${projectArtifactBoardStatusSql(Prisma.sql`a`)},
          COALESCE(a.priority::text, ''),
          COALESCE(a.assignee_id::text, ''),
          COALESCE(a.sort_order::text, ''),
          to_char(a.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US'),
          ${boardSortIdentitySql(scope.sort)}${customFieldLaneIdentitySql(scope)}
        ) AS identity
      FROM artifacts a CROSS JOIN status_map
      WHERE ${boardRootWhereSql(scope)}
    ),
    lanes AS (
      SELECT
        lane_id,
        COUNT(*)::int AS count,
        (COUNT(*) FILTER (WHERE position <= ${page.loadedThrough}))::int AS loaded_count,
        MIN(position) AS first_position,
        MIN(lane_label) AS label
      FROM ordered
      GROUP BY lane_id
    ),
    digest AS (
      SELECT
        encode(
          sha256(
            convert_to(
              COALESCE(string_agg(identity, '|' ORDER BY position), ''),
              'UTF8'
            )
          ),
          'hex'
        ) AS digest,
        COUNT(*)::int AS total
      FROM ordered
    ),
    tree(root_id, artifact_id, path) AS (
      SELECT a.id, a.id, ARRAY[a.id]
      FROM artifacts a
      WHERE a.organization_id = ${scope.organizationId}::uuid
        AND a.project_id = ${scope.projectId}::uuid
        AND a.canonical_parent_id IS NULL
      UNION ALL
      SELECT tree.root_id, child.id, tree.path || child.id
      FROM tree
      JOIN artifacts child
        ON child.organization_id = ${scope.organizationId}::uuid
       AND child.project_id = ${scope.projectId}::uuid
       AND child.canonical_parent_id = tree.artifact_id
      WHERE cardinality(tree.path) < ${PROJECT_TREE_MAX_VISIBLE_LEVELS}
        AND NOT child.id = ANY(tree.path)
    ),
    matched AS (
      SELECT tree.root_id, tree.path
      FROM tree
      JOIN artifacts a ON a.id = tree.artifact_id
      CROSS JOIN status_map
      WHERE ${boardArtifactWhereSql(scope, descendantToolbarScope(scope))}
      UNION ALL
      SELECT root_id, ARRAY[root_id] FROM ordered
    ),
    retained AS (
      SELECT DISTINCT matched.root_id, member.artifact_id
      FROM matched
      CROSS JOIN LATERAL unnest(matched.path) AS member(artifact_id)
    ),
    tree_counts AS (
      SELECT root_id, COUNT(*)::int AS represented
      FROM retained
      GROUP BY root_id
    ),
    represented AS (
      SELECT ${boardLaneSql(scope)} AS lane_id, SUM(tree_counts.represented)::int AS represented_count
      FROM tree_counts
      JOIN artifacts a ON a.id = tree_counts.root_id
      CROSS JOIN status_map
      GROUP BY 1
    ),
    page_descendants AS (
      SELECT COALESCE(
        jsonb_object_agg(ordered.root_id::text, tree_counts.represented - 1),
        '{}'::jsonb
      ) AS counts
      FROM ordered
      JOIN tree_counts ON tree_counts.root_id = ordered.root_id
      WHERE ordered.position > ${page.offset}
        AND ordered.position <= ${page.loadedThrough}
    )
    SELECT
      lanes.lane_id AS "laneId",
      lanes.label AS label,
      lanes.count AS count,
      lanes.loaded_count AS "loadedCount",
      represented.represented_count AS "representedCount",
      page_descendants.counts AS "pageDescendantCounts",
      digest.digest AS digest,
      digest.total AS total
    FROM digest
    CROSS JOIN page_descendants
    LEFT JOIN lanes ON true
    LEFT JOIN represented ON represented.lane_id = lanes.lane_id
    ORDER BY lanes.first_position ASC NULLS LAST
  `);
  const first = rows[0];
  return {
    lanes: rows.flatMap((row) =>
      row.laneId === null
        ? []
        : [
            {
              count: row.count ?? 0,
              id: row.laneId,
              ...(row.label ? { label: row.label } : {}),
              loadedCount: row.loadedCount ?? 0,
              representedCount: row.representedCount ?? row.count ?? 0,
            },
          ]
    ),
    pageDescendantCounts: new Map(
      Object.entries(
        pageDescendantCountsSchema.parse(first?.pageDescendantCounts ?? {})
      )
    ),
    revision: boardPopulationRevision(first?.digest ?? "", scope.filters),
    total: first?.total ?? 0,
  };
}

export async function readBoardRootPage(
  db: TransactionClient,
  scope: BoardRootScope,
  offset: number,
  pageSize: number
): Promise<Array<{ id: string; laneId?: string; status: string }>> {
  const rows = await db.$queryRaw<
    Array<{ id: string; laneId?: string; status: string }>
  >(Prisma.sql`
    WITH status_map AS (SELECT ${scope.branchStatusJson}::jsonb AS statuses)
    SELECT a.id, ${projectArtifactBoardStatusSql(Prisma.sql`a`)} AS status${customFieldLaneColumnSql(scope)}
    FROM artifacts a CROSS JOIN status_map
    WHERE ${boardRootWhereSql(scope)}
    ORDER BY ${boardRootOrderSql(scope.sort)}
    OFFSET ${offset}
    LIMIT ${pageSize}
  `);
  return rows;
}

export function boardPopulationRevision(
  digest: string,
  filters: ProjectArtifactBoardFilters | undefined
): string {
  return createHash("sha256")
    .update(digest)
    .update("\u0000")
    .update(boardFilterKey(filters))
    .digest("hex");
}

function boardFilterKey(filters: ProjectArtifactBoardFilters | undefined) {
  if (!filters) {
    return "";
  }
  const sorted = (values: readonly string[] | undefined) =>
    values && values.length > 0 ? [...new Set(values)].sort() : null;
  return JSON.stringify([
    sorted(filters.assigneeIds),
    filters.dateWindow
      ? [
          filters.dateWindow.field,
          filters.dateWindow.from.toISOString(),
          filters.dateWindow.to.toISOString(),
        ]
      : null,
    filters.favoritesOnly === true,
    filters.hideCompletedItems === true,
    sorted(filters.priorities),
    filters.search?.trim() || null,
    sorted(filters.statuses),
    sorted(filters.tagIds),
    sorted(filters.anyKindPriorities),
    sorted(filters.anyKindTagIds),
    sorted(filters.kinds),
    filters.kindStatuses
      ? filters.kindStatuses
          .map(
            (entry) =>
              `${entry.kind}:${entry.match}:${[...new Set(entry.statuses)].sort().join(",")}`
          )
          .sort()
      : null,
    filters.mineOnly === true,
    filters.slugOrTitle?.trim() || null,
    sorted(filters.parentIds),
    sorted(filters.relatedSessionIds),
    filters.customFieldValues
      ? filters.customFieldValues
          .map(
            (field) =>
              `${field.fieldId}:${[...field.labels].sort().join("\u0000")}`
          )
          .sort()
      : null,
    filters.customFieldRanges
      ? filters.customFieldRanges
          .map(
            (range) => `${range.fieldId}:${range.min ?? ""}:${range.max ?? ""}`
          )
          .sort()
      : null,
  ]);
}

const DOCUMENT_TYPE_SQL = Prisma.sql`${ArtifactType.DOCUMENT}::"ArtifactType"`;

const ISSUE_SUBTYPES_SQL = Prisma.join(
  [ArtifactSubtype.FEATURE, ArtifactSubtype.ISSUE].map(
    (subtype) => Prisma.sql`${subtype}`
  )
);

function boardRootWhereSql(scope: BoardRootScope): Prisma.Sql {
  return Prisma.sql`${boardFilterSql(scope)}
      AND a.canonical_parent_id IS NULL
      ${hideCompletedSql(scope.filters?.hideCompletedItems, scope)}`;
}

function boardLaneSql(scope: BoardRootScope): Prisma.Sql {
  if (scope.customFieldGroupSql) {
    return Prisma.sql`COALESCE(${scope.customFieldGroupSql}, ${LIST_PAGE_EMPTY_GROUP_KEY})`;
  }
  const { groupBy } = scope;
  switch (groupBy) {
    case ProjectArtifactBoardGroup.Status:
      return projectArtifactBoardStatusSql(Prisma.sql`a`);
    case ProjectArtifactBoardGroup.Priority:
      return Prisma.sql`COALESCE(a.priority::text, ${PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID})`;
    case ProjectArtifactBoardGroup.Assignee:
      return Prisma.sql`COALESCE(a.assignee_id::text, ${PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID})`;
    case ProjectArtifactBoardGroup.None:
      return Prisma.sql`'all'`;
    default: {
      const exhaustive: never = groupBy;
      return exhaustive;
    }
  }
}

function assigneeSql(assigneeIds: readonly string[] | undefined) {
  if (!assigneeIds || assigneeIds.length === 0) {
    return Prisma.empty;
  }
  const ids = [...new Set(assigneeIds)].filter(
    (id) => id !== PROJECT_ARTIFACT_BOARD_UNASSIGNED_FILTER
  );
  const arms: Prisma.Sql[] = [];
  if (ids.length > 0) {
    arms.push(
      Prisma.sql`a.assignee_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`
    );
  }
  if (ids.length < new Set(assigneeIds).size) {
    arms.push(Prisma.sql`a.assignee_id IS NULL`);
  }
  return Prisma.sql`AND (${Prisma.join(arms, " OR ")})`;
}

function documentStatusSql(
  statuses: readonly string[] | undefined,
  evidence: BoardStatusEvidence
) {
  if (!statuses || statuses.length === 0) {
    return Prisma.empty;
  }
  const selected = new Set(statuses);
  const vocabularies = [
    {
      fallback: IssueStatus.Backlog,
      subtypeSql: Prisma.sql`a.subtype::text IN (${ISSUE_SUBTYPES_SQL})`,
      vocabulary: ISSUE_STATUS_OPTIONS,
    },
    {
      fallback: DocumentStatus.Draft,
      subtypeSql: Prisma.sql`a.subtype::text NOT IN (${ISSUE_SUBTYPES_SQL})`,
      vocabulary: DOCUMENT_STATUS_OPTIONS,
    },
  ];
  const arms = vocabularies.flatMap(({ fallback, subtypeSql, vocabulary }) => {
    const matches = vocabulary.filter((status) => selected.has(status));
    const offVocabularyMatches =
      evidence === BoardStatusEvidence.Stored
        ? selected.has(fallback)
        : selected.has(DISPLAYED_ARTIFACT_STATUS.Unknown);
    const statusArms: Prisma.Sql[] = [];
    if (matches.length > 0) {
      statusArms.push(Prisma.sql`a.status IN (${statusList(matches)})`);
    }
    if (offVocabularyMatches) {
      statusArms.push(Prisma.sql`a.status NOT IN (${statusList(vocabulary)})`);
    }
    return statusArms.length > 0
      ? [Prisma.sql`(${subtypeSql} AND (${Prisma.join(statusArms, " OR ")}))`]
      : [];
  });
  if (arms.length === 0) {
    return Prisma.sql`AND a.type <> ${DOCUMENT_TYPE_SQL}`;
  }
  return Prisma.sql`AND (a.type <> ${DOCUMENT_TYPE_SQL} OR ${Prisma.join(arms, " OR ")})`;
}

function documentPrioritySql(
  priorities: ProjectArtifactBoardFilters["priorities"]
) {
  if (!priorities || priorities.length === 0) {
    return Prisma.empty;
  }
  return Prisma.sql`AND (a.type <> ${DOCUMENT_TYPE_SQL} OR ${priorityFilterArmsSql(priorities)})`;
}

function documentTagsSql(tagIds: readonly string[] | undefined) {
  if (!tagIds || tagIds.length === 0) {
    return Prisma.empty;
  }
  const ids = [...new Set(tagIds)].map((id) => Prisma.sql`${id}::uuid`);
  return Prisma.sql`AND (a.type <> ${DOCUMENT_TYPE_SQL} OR EXISTS (
        SELECT 1
        FROM tag_artifacts tag_artifact
        WHERE tag_artifact.artifact_id = a.id
          AND tag_artifact.tag_id IN (${Prisma.join(ids)})
      ))`;
}

function favoritesSql(favoritesOnly: boolean | undefined, viewerId: string) {
  if (favoritesOnly !== true) {
    return Prisma.empty;
  }
  return Prisma.sql`AND EXISTS (
        SELECT 1
        FROM favorite_artifacts favorite
        WHERE favorite.artifact_id = a.id
          AND favorite.user_id = ${viewerId}::uuid
      )`;
}

function hideCompletedSql(
  hideCompletedItems: boolean | undefined,
  scope: Omit<BoardRootScope, "groupBy" | "sort">
) {
  if (hideCompletedItems !== true) {
    return Prisma.empty;
  }
  return Prisma.sql`AND (
        NOT ${artifactCompletedSql(Prisma.raw("a"))}
        OR EXISTS (
          WITH RECURSIVE descendants(id) AS (
            SELECT links.target_id
            FROM artifact_links links
            WHERE links.source_id = a.id
              AND links.organization_id = ${scope.organizationId}::uuid
              AND links.link_type = ${DatabaseLinkType.PRODUCES}::"LinkType"
            UNION
            SELECT links.target_id
            FROM descendants
            JOIN artifact_links links
              ON links.source_id = descendants.id
             AND links.organization_id = ${scope.organizationId}::uuid
             AND links.link_type = ${DatabaseLinkType.PRODUCES}::"LinkType"
          )
          SELECT 1
          FROM descendants
          JOIN artifacts d ON d.id = descendants.id
          WHERE d.organization_id = ${scope.organizationId}::uuid
            AND d.project_id = ${scope.projectId}::uuid
            AND NOT ${artifactCompletedSql(Prisma.raw("d"))}
        )
      )`;
}

function artifactCompletedSql(alias: Prisma.Sql) {
  return Prisma.sql`(
        CASE
          WHEN ${alias}.type = ${DOCUMENT_TYPE_SQL} AND ${alias}.subtype::text IN (${ISSUE_SUBTYPES_SQL})
            THEN ${alias}.status IN (${statusList(HIDE_COMPLETED_ISSUE_STATUSES)})
          WHEN ${alias}.type = ${DOCUMENT_TYPE_SQL}
            THEN ${alias}.status IN (${statusList(HIDE_COMPLETED_DOCUMENT_STATUSES)})
          WHEN ${alias}.type = ${ArtifactType.BRANCH}::"ArtifactType"
            THEN upper(${projectArtifactBranchStatusSql(alias)}) IN (${statusList(HIDE_COMPLETED_BRANCH_STATUSES)})
          WHEN ${alias}.type = ${ArtifactType.SESSION}::"ArtifactType"
            THEN lower(${alias}.status) IN (${statusList([...TERMINAL_SESSION_STATUSES])})
          ELSE false
        END
      )`;
}

function dateSql(window: ArtifactDateWindow | undefined) {
  if (!window) {
    return Prisma.empty;
  }
  const column =
    window.field === ArtifactDateField.CreatedAt
      ? Prisma.sql`a.created_at`
      : Prisma.sql`a.updated_at`;
  return Prisma.sql`AND ${column} >= ${window.from} AND ${column} <= ${window.to}`;
}

function searchSql(search: string | undefined) {
  const term = search?.trim();
  if (!term) {
    return Prisma.empty;
  }
  const pattern = toSqlContainsPattern(term);
  return Prisma.sql`AND (
        a.name ILIKE ${pattern} ESCAPE '\\'
        OR (a.type = ${DOCUMENT_TYPE_SQL} AND a.slug ILIKE ${pattern} ESCAPE '\\')
      )`;
}

function statusList(statuses: readonly string[]): Prisma.Sql {
  return Prisma.join(statuses.map((status) => Prisma.sql`${status}`));
}

function customFieldLaneIdentitySql(scope: BoardRootScope): Prisma.Sql {
  return scope.customFieldGroupSql
    ? Prisma.sql`, ${boardLaneSql(scope)}`
    : Prisma.empty;
}

function customFieldLaneColumnSql(scope: BoardRootScope): Prisma.Sql {
  return scope.customFieldGroupSql
    ? Prisma.sql`, ${boardLaneSql(scope)} AS "laneId"`
    : Prisma.empty;
}

const pageDescendantCountsSchema = z.record(
  z.string(),
  z.number().int().min(0)
);

function boardArtifactWhereSql(
  scope: BoardMatchScope,
  toolbarScope: BoardToolbarScope
): Prisma.Sql {
  return scope.filters?.hideCompletedItems === true
    ? Prisma.sql`${boardFilterSql(scope, toolbarScope)}
      AND NOT ${artifactCompletedSql(Prisma.raw("a"))}`
    : boardFilterSql(scope, toolbarScope);
}

function boardFilterSql(
  scope: BoardMatchScope,
  toolbarScope: BoardToolbarScope = scope
): Prisma.Sql {
  const filters = scope.filters ?? {};
  return Prisma.sql`a.organization_id = ${scope.organizationId}::uuid
      AND a.project_id = ${scope.projectId}::uuid
      ${assigneeSql(filters.assigneeIds)}
      ${documentStatusSql(filters.statuses, scope.statusEvidence)}
      ${documentPrioritySql(filters.priorities)}
      ${documentTagsSql(filters.tagIds)}
      ${favoritesSql(filters.favoritesOnly, scope.viewerUserId)}
      ${dateSql(filters.dateWindow)}
      ${searchSql(filters.search)}
      ${boardListToolbarFilterSql(filters, toolbarScope)}`;
}

type BoardToolbarScope = Parameters<typeof boardListToolbarFilterSql>[1];

const RELATED_SESSION_TARGETS = Prisma.raw("related_session_targets");

function relatedSessionTargetsCteSql(scope: BoardRootScope): Prisma.Sql {
  const targets = boardRelatedSessionTargetsSql(
    scope.filters?.relatedSessionIds,
    scope.organizationId
  );
  return targets
    ? Prisma.sql`
    ${RELATED_SESSION_TARGETS} AS MATERIALIZED (${targets}),`
    : Prisma.empty;
}

function descendantToolbarScope(scope: BoardRootScope): BoardToolbarScope {
  return scope.filters?.relatedSessionIds?.length
    ? { ...scope, relatedSessionTargets: RELATED_SESSION_TARGETS }
    : scope;
}

/**
 * ISS-14615: every artifact of the project the list's filters match on its
 * own, read against alias `a`: the board aggregate's `matched` set. A
 * related sessions filter reads the attribution-evidence gate, which the
 * caller opens first or refuses that filter.
 */
export function boardListMatchSql(scope: BoardMatchScope): Prisma.Sql {
  return boardArtifactWhereSql(scope, scope);
}

type BoardMatchScope = Pick<
  BoardRootScope,
  "filters" | "organizationId" | "projectId" | "statusEvidence" | "viewerUserId"
>;
