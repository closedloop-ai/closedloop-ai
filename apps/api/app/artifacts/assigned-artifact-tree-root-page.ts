import { LinkType } from "@repo/api/src/types/artifact";
import type { AssignedTreeSort } from "@repo/api/src/types/assigned-tree-sort";
import { Prisma, withDb } from "@repo/database";
import { sourceVisibleArtifactSql } from "@/lib/github/source-access";
import {
  assignedAnchorScopeSql,
  buildAnchorNarrowingSql,
  nonTaskTypeExclusionSql,
  type TreeAnchorFilters,
} from "./assigned-artifact-tree-anchors";
import { MAX_CHAIN_DEPTH } from "./assigned-artifact-tree-graph";
import {
  assignedTreeRootOrderBySql,
  assignedTreeRootSortJoinSql,
} from "./assigned-tree-root-sort";

export type RootPage = {
  ids: string[];
  total: number;
};

export type RootPageInput = {
  assigneeId: string;
  organizationId: string;
  viewerUserId: string;
  limit: number;
  offset: number;
  filters?: TreeAnchorFilters;
  sort?: AssignedTreeSort;
};

export async function resolveRootPage(input: RootPageInput): Promise<RootPage> {
  const rows = await withDb((db) =>
    db.$queryRaw<Array<{ id: string | null; total: number }>>(
      rootPageSql(input)
    )
  );
  return {
    ids: rows.flatMap((row) => (row.id === null ? [] : [row.id])),
    total: Number(rows[0]?.total ?? 0),
  };
}

const PRODUCES_LINK_LITERAL = Prisma.raw(`'${LinkType.Produces}'::"LinkType"`);

function canonicalParentLateralSql(organizationId: string): Prisma.Sql {
  return Prisma.sql`
          SELECT l.source_id AS parent_id, parent.project_id AS parent_project_id
          FROM artifact_links l
          JOIN artifacts parent
            ON parent.id = l.source_id
           AND parent.organization_id = ${organizationId}::uuid
           AND ${sourceVisibleArtifactSql(Prisma.sql`parent.id`, organizationId)}
           -- ISS-12756: the climb does not walk THROUGH a branch or a session
           -- either, so neither can become a root.
           --
           -- This CHANGES what the board shows, in the direction of showing
           -- MORE. An anchor whose canonical parent is a branch used to climb
           -- onto that branch, and the branch-typed root was then dropped (by
           -- the renderable CTE below on the paged read, by pruneBranchSubtrees
           -- on the unpaged one) taking the assigned anchor down with it, so
           -- such a task was invisible on My Tasks. Skipping the branch here
           -- leaves the anchor as its own root, and it renders. Branches are
           -- not tasks; the task hanging off one still is.
           ${nonTaskTypeExclusionSql("parent")}
          WHERE l.organization_id = ${organizationId}::uuid
            AND l.target_id = climb.cursor_id
            AND l.link_type = ${PRODUCES_LINK_LITERAL}
            AND l.metadata #> '{hierarchy,suppressed}' IS DISTINCT FROM 'true'::jsonb
            AND parent.project_id IS NOT NULL
            AND parent.project_id = climb.cursor_project_id
          ORDER BY
            COALESCE(l.metadata #> '{hierarchy,canonical}' = 'true'::jsonb, false) DESC,
            l.created_at ASC, l.id ASC
          LIMIT 1`;
}

export function distinctRootsCteSql(input: {
  assigneeId: string;
  organizationId: string;
  viewerUserId: string;
  filters?: TreeAnchorFilters;
}): Prisma.Sql {
  const { assigneeId, organizationId, viewerUserId } = input;
  const narrowing = buildAnchorNarrowingSql(viewerUserId, input.filters ?? {});
  return Prisma.sql`
    WITH RECURSIVE anchors AS (
      SELECT a.id, a.project_id
      FROM artifacts a
      WHERE ${assignedAnchorScopeSql(assigneeId, organizationId)}
        ${narrowing}
    ),
    climb AS (
      SELECT
        anchors.id AS anchor_id,
        anchors.id AS cursor_id,
        anchors.project_id AS cursor_project_id,
        0 AS depth,
        ARRAY[anchors.id] AS path,
        false AS closes_cycle
      FROM anchors
      UNION ALL
      SELECT
        climb.anchor_id,
        parent.parent_id,
        parent.parent_project_id,
        climb.depth + 1,
        climb.path || parent.parent_id,
        parent.parent_id = ANY(climb.path)
      FROM climb
      CROSS JOIN LATERAL (${canonicalParentLateralSql(organizationId)}) parent
      WHERE climb.depth < ${MAX_CHAIN_DEPTH}
        AND NOT climb.closes_cycle
    ),
    terminals AS (
      SELECT DISTINCT ON (climb.anchor_id)
        climb.anchor_id,
        climb.cursor_id,
        climb.path,
        climb.closes_cycle
      FROM climb
      ORDER BY climb.anchor_id, climb.depth DESC
    ),
    -- A climb that CLOSED repeats one id as its last element, so the path from
    -- that id's first occurrence to the element before the repeat IS the cycle,
    -- in parent order. WITH ORDINALITY rather than an array slice: a slice
    -- keeps the source array's lower bound, so its subscripts would not start
    -- at 1 and the positions below would be off by the tail's length.
    cycle_members AS (
      SELECT
        terminals.anchor_id,
        step.member,
        row_number() OVER (
          PARTITION BY terminals.anchor_id ORDER BY step.ord
        ) AS position,
        count(*) OVER (PARTITION BY terminals.anchor_id) AS member_count
      FROM terminals
      CROSS JOIN LATERAL unnest(terminals.path)
        WITH ORDINALITY AS step(member, ord)
      WHERE terminals.closes_cycle
        AND step.ord >= array_position(
              terminals.path,
              terminals.path[array_length(terminals.path, 1)]
            )
        AND step.ord < array_length(terminals.path, 1)
    ),
    cycle_lowest AS (
      SELECT DISTINCT ON (anchor_id) anchor_id, position, member_count
      FROM cycle_members
      ORDER BY anchor_id, member
    ),
    -- Position i's canonical parent is position i+1, and the last member's is
    -- the first, so the member whose parent is the LOWEST one sits one position
    -- before it, wrapping.
    cycle_roots AS (
      SELECT cycle_members.anchor_id, cycle_members.member AS root_id
      FROM cycle_members
      JOIN cycle_lowest ON cycle_lowest.anchor_id = cycle_members.anchor_id
      WHERE cycle_members.position =
        (
          (cycle_lowest.position - 2 + cycle_lowest.member_count)
          % cycle_lowest.member_count
        ) + 1
    ),
    roots AS (
      SELECT COALESCE(cycle_roots.root_id, terminals.cursor_id) AS root_id
      FROM terminals
      LEFT JOIN cycle_roots ON cycle_roots.anchor_id = terminals.anchor_id
    ),
    distinct_roots AS (
      SELECT DISTINCT roots.root_id FROM roots
    )`;
}

function rootPageSql(input: RootPageInput): Prisma.Sql {
  const { limit, offset } = input;
  return Prisma.sql`
    ${distinctRootsCteSql(input)},
    -- Branches are not tasks (ISS-12463), and pruneBranchSubtrees removes a
    -- the columns the ORDER BY below needs, which distinct_roots carries only
    -- as ids.
    --
    -- It used to also filter out a BRANCH-typed root, because the climb could
    -- terminate on one and counting it would promise a row the board then
    -- dropped. ISS-12756 excluded both non-task types from the climb itself, so
    -- no branch reaches distinct_roots and that predicate could no longer fire.
    -- One place decides what is on this tree; a second filter that can never
    -- match is the kind that rots unnoticed.
    renderable AS (
      SELECT a.*
      FROM distinct_roots
      JOIN artifacts a ON a.id = distinct_roots.root_id
    )
    SELECT (SELECT count(*)::int FROM renderable) AS total, page.id
    FROM (SELECT 1) AS counted
    LEFT JOIN LATERAL (
      SELECT a.id
      FROM renderable a
      -- The sort's own join goes HERE rather than on renderable, which the
      -- count also reads: the assignee column is the only key needing one, the
      -- count does not care how rows are ordered, and renderable carries
      -- assignee_id forward so the slice still has something to join on.
      ${assignedTreeRootSortJoinSql(input.sort)}
      ORDER BY ${assignedTreeRootOrderBySql(input.sort)}
      LIMIT ${limit} OFFSET ${offset}
    ) page ON true
  `;
}

export type PageDescendant = {
  rootId: string;
  id: string;
  parentId: string;
  depth: number;
};

export async function resolveManuallyOrderedPageDescendants(input: {
  organizationId: string;
  rootIds: string[];
}): Promise<PageDescendant[]> {
  if (input.rootIds.length === 0) {
    return [];
  }
  const rows = await withDb((db) =>
    db.$queryRaw<
      Array<{ root_id: string; id: string; parent_id: string; depth: number }>
    >(manualPageDescendantsSql(input.organizationId, input.rootIds))
  );
  return rows.map((row) => ({
    rootId: row.root_id,
    id: row.id,
    parentId: row.parent_id,
    depth: Number(row.depth),
  }));
}

const SIBLING_SORT_KEY_SQL = Prisma.raw(
  `to_char(child.created_at, 'YYYYMMDDHH24MISSUS') || child.id::text`
);

const MANUAL_CHILD_SORT_KEY_SQL = Prisma.sql`
  CASE WHEN l.sort_order IS NULL THEN '1' ELSE '0' END ||
  lpad((COALESCE(l.sort_order, 0)::bigint + 2147483648)::text, 10, '0') ||
  ${SIBLING_SORT_KEY_SQL}
`;

function manualPageDescendantsSql(
  organizationId: string,
  rootIds: string[]
): Prisma.Sql {
  const org = Prisma.sql`${organizationId}::uuid`;
  return Prisma.sql`
    WITH RECURSIVE descend AS (
      SELECT
        root.id AS root_id,
        root.id AS id,
        NULL::uuid AS parent_id,
        root.project_id,
        0 AS depth,
        ARRAY[]::text[] AS sort_path,
        ARRAY[root.id] AS path
      FROM artifacts root
      WHERE root.organization_id = ${org}
        AND ${sourceVisibleArtifactSql(Prisma.sql`root.id`, organizationId)}
        AND root.id IN (${Prisma.join(
          rootIds.map((id) => Prisma.sql`${id}::uuid`)
        )})
      UNION ALL
      SELECT
        descend.root_id,
        child.id,
        descend.id,
        child.project_id,
        descend.depth + 1,
        descend.sort_path || (${MANUAL_CHILD_SORT_KEY_SQL}),
        descend.path || child.id
      FROM descend
      JOIN artifact_links l
        ON l.organization_id = ${org}
       AND l.source_id = descend.id
       AND l.link_type = ${PRODUCES_LINK_LITERAL}
       AND l.metadata #> '{hierarchy,suppressed}' IS DISTINCT FROM 'true'::jsonb
      JOIN artifacts child
        ON child.id = l.target_id
       AND child.organization_id = ${org}
       AND ${sourceVisibleArtifactSql(Prisma.sql`child.id`, organizationId)}
       -- ISS-12756: neither a branch nor a session is on this tree. Excluded
       -- in the JOIN rather than filtered from the result, so the walk cannot
       -- descend THROUGH one either, which is the operator's instruction.
       -- A branch is NOT a leaf: it produces documents, so cutting here drops
       -- those too. That matches what pruneBranchSubtrees already did in the
       -- browser, which removed a branch AND its whole subtree, because
       -- leaving the subtree behind orphans rows whose parent id points at
       -- nothing.
       ${nonTaskTypeExclusionSql("child")}
      WHERE descend.depth < ${MAX_CHAIN_DEPTH}
        AND NOT (child.id = ANY(descend.path))
        AND descend.id = (
          SELECT canonical.source_id
          FROM artifact_links canonical
          JOIN artifacts canonical_parent
            ON canonical_parent.id = canonical.source_id
           AND canonical_parent.organization_id = ${org}
           AND ${sourceVisibleArtifactSql(Prisma.sql`canonical_parent.id`, organizationId)}
           -- The election sees the parents the climb sees (ISS-12756): a branch
           -- or session parent skipped there must not be elected here, or the
           -- walk rejects the document edge the climb took.
           ${nonTaskTypeExclusionSql("canonical_parent")}
          WHERE canonical.organization_id = ${org}
            AND canonical.target_id = child.id
            AND canonical.link_type = ${PRODUCES_LINK_LITERAL}
            AND canonical.metadata #> '{hierarchy,suppressed}' IS DISTINCT FROM 'true'::jsonb
            AND canonical_parent.project_id IS NOT NULL
            AND canonical_parent.project_id = child.project_id
          ORDER BY
            COALESCE(canonical.metadata #> '{hierarchy,canonical}' = 'true'::jsonb, false) DESC,
            canonical.created_at ASC, canonical.id ASC
          LIMIT 1
        )
    )
    SELECT descend.root_id, descend.id, descend.parent_id, descend.depth
    FROM descend
    WHERE descend.depth > 0
    ORDER BY descend.root_id, descend.sort_path
  `;
}

export type PageExternalParent = {
  childId: string;
  parentId: string;
  linkType: LinkType;
};

export async function resolvePageExternalParents(input: {
  organizationId: string;
  nodeIds: string[];
}): Promise<PageExternalParent[]> {
  if (input.nodeIds.length === 0) {
    return [];
  }
  const org = Prisma.sql`${input.organizationId}::uuid`;
  const rows = await withDb((db) =>
    db.$queryRaw<Array<{ child_id: string; parent_id: string }>>(Prisma.sql`
      SELECT DISTINCT l.target_id AS child_id, l.source_id AS parent_id
      FROM artifact_links l
      JOIN artifacts child
        ON child.id = l.target_id
       AND child.organization_id = ${org}
       AND ${sourceVisibleArtifactSql(Prisma.sql`child.id`, input.organizationId)}
      JOIN artifacts parent
        ON parent.id = l.source_id
       AND parent.organization_id = ${org}
       AND ${sourceVisibleArtifactSql(Prisma.sql`parent.id`, input.organizationId)}
       -- ISS-12756: on the PARENT here, because this query surfaces a
       -- cross-project parent, so a branch or session reaches the response in
       -- that position rather than as a child. The walks above already keep
       -- both out of the nodeIds this reads.
       ${nonTaskTypeExclusionSql("parent")}
      WHERE l.organization_id = ${org}
        AND l.link_type = ${PRODUCES_LINK_LITERAL}
        -- ONE array parameter, never one bind per id: nodeIds is every
        -- descendant the page's subtrees returned and nothing caps it before
        -- here, so an IN list would hit Postgres' 65535-parameter limit and
        -- 500 (tamsinb, PR #9026). MAX_TREE_NODES only binds later, in
        -- loadArtifactsById, which chunks.
        AND l.target_id = ANY(${input.nodeIds}::uuid[])
        AND (
          parent.project_id IS NULL
          OR child.project_id IS NULL
          OR parent.project_id <> child.project_id
        )
    `)
  );
  return rows.map((row) => ({
    childId: row.child_id,
    parentId: row.parent_id,
    linkType: LinkType.Produces,
  }));
}
