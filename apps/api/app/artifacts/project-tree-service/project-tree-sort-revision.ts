import { Prisma, type TransactionClient, withDb } from "@repo/database";

const FOLD_BATCH_MARKS = 10_000;
const MAX_FOLD_BATCHES = 100;
const PRUNE_BATCH_ROWS = 10_000;

/** A Project sort scope's source, as the ISS-14439 triggers write it. */
export const SortRevisionSource = {
  Artifact: "artifact",
  Assignee: "assignee",
  Comments: "comments",
  Field: "field",
  Parent: "parent",
  People: "people",
  Priority: "priority",
  Repository: "repository",
  Status: "status",
  Title: "title",
  TypedMembership: "typed-membership",
  Updated: "updated",
  Version: "version",
} as const;
export type SortRevisionSource =
  (typeof SortRevisionSource)[keyof typeof SortRevisionSource];

export type SortRevisionScope = readonly [
  scopeId: string,
  source: SortRevisionSource,
];

export type SortRevisionRow = {
  scopeId: string;
  source: string;
  revision: string;
};

/**
 * One row per scope: its folded mark count plus its pending marks. Both counts
 * come from one statement, so a fold committing between them can neither drop
 * nor double a mark.
 */
export function sortRevisionRowsSql(
  organizationId: string,
  scopes: readonly SortRevisionScope[]
): Prisma.Sql {
  const keys = Prisma.join(
    scopes.map(
      ([scopeId, source]) => Prisma.sql`(${scopeId}::uuid, ${source}::text)`
    )
  );
  return Prisma.sql`
    SELECT k.scope_id AS "scopeId", k.source,
      (COALESCE((
        SELECT r.folded_marks FROM project_tree_sort_revisions r
        WHERE r.organization_id = ${organizationId}::uuid
          AND r.scope_id = k.scope_id AND r.source = k.source
      ), 0) + (
        SELECT count(*) FROM project_tree_sort_marks m
        WHERE m.organization_id = ${organizationId}::uuid
          AND m.scope_id = k.scope_id AND m.source = k.source
      ))::text AS revision
    FROM (SELECT DISTINCT scope_id, source FROM (VALUES ${keys}) AS v(scope_id, source)) k
    ORDER BY k.scope_id, k.source
  `;
}

export function readSortRevisionRows(
  tx: TransactionClient,
  organizationId: string,
  scopes: readonly SortRevisionScope[]
): Promise<SortRevisionRow[]> {
  return tx.$queryRaw<SortRevisionRow[]>(
    sortRevisionRowsSql(organizationId, scopes)
  );
}

/**
 * Moves pending marks into their scopes' folded counts, then drops revision
 * rows whose project or custom field no longer exists. Each batch is one
 * statement that deletes the marks it counts, so the sum a reader sees never
 * changes; a backlog beyond this run resumes next hour. Marks of a deleted
 * organization are dropped with it: the key-share lock skips an organization
 * already gone and holds the rest until the batch commits, so a delete that
 * commits mid-statement cannot fail the revision rows' foreign key check.
 */
export async function foldProjectTreeSortMarks(): Promise<{
  folded: number;
  pruned: number;
}> {
  let folded = 0;
  for (let batch = 0; batch < MAX_FOLD_BATCHES; batch++) {
    const [row] = await withDb((db) =>
      db.$queryRaw<{ folded: number }[]>(Prisma.sql`
        WITH batch AS (
          DELETE FROM project_tree_sort_marks
          WHERE id IN (
            SELECT id FROM project_tree_sort_marks ORDER BY id LIMIT ${FOLD_BATCH_MARKS}::int
          )
          RETURNING organization_id, scope_id, source
        ), counted AS (
          SELECT organization_id, scope_id, source, count(*) AS marks
          FROM batch GROUP BY organization_id, scope_id, source
        ), live AS (
          SELECT o.id FROM organizations o
          WHERE o.id IN (SELECT organization_id FROM counted)
          ORDER BY o.id
          FOR KEY SHARE
        ), written AS (
          INSERT INTO project_tree_sort_revisions (organization_id, scope_id, source, folded_marks)
          SELECT c.organization_id, c.scope_id, c.source, c.marks
          FROM counted c JOIN live o ON o.id = c.organization_id
          ORDER BY c.organization_id, c.scope_id, c.source
          ON CONFLICT (organization_id, scope_id, source) DO UPDATE
          SET folded_marks = project_tree_sort_revisions.folded_marks + EXCLUDED.folded_marks
        )
        SELECT count(*)::int AS folded FROM batch
      `)
    );
    const count = row?.folded ?? 0;
    folded += count;
    if (count < FOLD_BATCH_MARKS) {
      break;
    }
  }
  // People and Repository scopes are the organization, whose foreign key
  // removes them.
  const pruned = await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      DELETE FROM project_tree_sort_revisions
      WHERE (organization_id, scope_id, source) IN (
        SELECT r.organization_id, r.scope_id, r.source
        FROM project_tree_sort_revisions r
        WHERE r.source NOT IN (${SortRevisionSource.People}, ${SortRevisionSource.Repository})
          AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = r.scope_id)
          AND NOT EXISTS (SELECT 1 FROM custom_fields f WHERE f.id = r.scope_id)
        LIMIT ${PRUNE_BATCH_ROWS}::int
      )
    `)
  );
  return { folded, pruned };
}
