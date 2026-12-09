/**
 * ISS-14439 Project sort marks against a real Postgres: the fold keeps every
 * scope's revision, the prune drops rows whose scope is gone (database-architect
 * review F5), and the revision rows' organization foreign key (F4).
 */
import { CustomFieldType } from "@repo/api/src/types/custom-field";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ArtifactSubtype, ArtifactType, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import {
  foldProjectTreeSortMarks,
  readSortRevisionRows,
  type SortRevisionScope,
  SortRevisionSource,
} from "./project-tree-sort-revision";

const organizations = createCommittedTestOrganizationTracker();

describe.skipIf(!keys().DATABASE_URL)("ISS-14439 Project sort marks", () => {
  afterEach(async () => {
    await organizations.cleanup();
  });

  it("ISS-14439 F2 fold keeps each scope's revision and deletes the marks it counted", async () => {
    const world = await seedProjectArtifact();
    const scope: SortRevisionScope = [
      world.projectId,
      SortRevisionSource.Title,
    ];
    await rename(world.artifactId, "First title");
    await rename(world.artifactId, "Second title");
    const [pending] = await readRevisions(world.organizationId, [scope]);
    expect(pending?.revision).toBe("2");
    expect(await pendingMarks(world.organizationId, world.projectId)).toBe(2);

    await foldProjectTreeSortMarks();

    expect(await pendingMarks(world.organizationId, world.projectId)).toBe(0);
    expect(await readRevisions(world.organizationId, [scope])).toEqual([
      pending,
    ]);
    await rename(world.artifactId, "Third title");
    const [next] = await readRevisions(world.organizationId, [scope]);
    expect(next?.revision).toBe("3");
  });

  it("ISS-14439 F5 fold prunes the revision rows of a deleted project and custom field", async () => {
    const world = await seedProjectArtifact();
    const liveProjectId = await createTestProject(
      world.organizationId,
      world.userId
    );
    await withDb((db) =>
      db.artifact.create({
        data: {
          organizationId: world.organizationId,
          projectId: liveProjectId,
          name: "Live",
          status: DocumentStatus.Draft,
          subtype: ArtifactSubtype.PRD,
          type: ArtifactType.DOCUMENT,
        },
      })
    );
    const field = await withDb((db) =>
      db.customField.create({
        data: {
          organizationId: world.organizationId,
          name: "Sorted field",
          fieldType: CustomFieldType.Text,
        },
      })
    );
    await rename(world.artifactId, "Deleted project title");
    await withDb(
      (db) => db.$executeRaw`
        UPDATE artifacts SET name = 'Live title'
        WHERE project_id = ${liveProjectId}::uuid
      `
    );
    await foldProjectTreeSortMarks();
    const scopes = await revisionRowScopes(world.organizationId);
    expect(scopes).toContain(`${world.projectId}:${SortRevisionSource.Title}`);
    expect(scopes).toContain(`${field.id}:${SortRevisionSource.Field}`);

    await withDb(async (db) => {
      await db.project.delete({ where: { id: world.projectId } });
      await db.customField.delete({ where: { id: field.id } });
    });
    await foldProjectTreeSortMarks();

    const remaining = await revisionRowScopes(world.organizationId);
    expect(remaining).not.toContain(
      `${world.projectId}:${SortRevisionSource.Title}`
    );
    expect(remaining).not.toContain(`${field.id}:${SortRevisionSource.Field}`);
    expect(remaining).toContain(`${liveProjectId}:${SortRevisionSource.Title}`);
    expect(remaining).toContain(
      `${world.organizationId}:${SortRevisionSource.People}`
    );
  });

  it("ISS-14439 F4 marks are indexed by organization, scope and source", async () => {
    const [index] = await withDb((db) =>
      db.$queryRaw<{ columns: string[]; unique: boolean }[]>(Prisma.sql`
        SELECT ARRAY(
          SELECT a.attname::text
          FROM unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, position)
          JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
          ORDER BY k.position
        ) AS columns, i.indisunique AS unique
        FROM pg_index i
        WHERE i.indexrelid = 'project_tree_sort_marks_organization_id_scope_id_source_idx'::regclass
          AND i.indrelid = 'project_tree_sort_marks'::regclass
      `)
    );
    expect(index).toEqual({
      columns: ["organization_id", "scope_id", "source"],
      unique: false,
    });
  });

  it("ISS-14439 F4 revision rows reference their organization and are deleted with it", async () => {
    const [constraint] = await withDb((db) =>
      db.$queryRaw<
        { referenced: string; onDelete: string; columns: string[] }[]
      >(Prisma.sql`
        SELECT c.confrelid::regclass::text AS referenced,
          c.confdeltype::text AS "onDelete",
          ARRAY(
            SELECT a.attname::text FROM unnest(c.conkey) AS k(attnum)
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
          ) AS columns
        FROM pg_constraint c
        WHERE c.conname = 'project_tree_sort_revisions_organization_id_fkey'
          AND c.conrelid = 'project_tree_sort_revisions'::regclass
          AND c.contype = 'f'
      `)
    );
    expect(constraint).toEqual({
      referenced: "organizations",
      onDelete: "c",
      columns: ["organization_id"],
    });
    const organizationId = await organizations.create();
    await createTestUser(organizationId);
    await foldProjectTreeSortMarks();
    expect(await revisionRowScopes(organizationId)).toContain(
      `${organizationId}:${SortRevisionSource.People}`
    );
    await organizations.cleanup();
    expect(await revisionRowScopes(organizationId)).toEqual([]);
  });
});

async function seedProjectArtifact() {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id);
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        projectId,
        name: "Artifact",
        status: DocumentStatus.Draft,
        subtype: ArtifactSubtype.PRD,
        type: ArtifactType.DOCUMENT,
      },
    })
  );
  return {
    organizationId,
    userId: user.id,
    projectId,
    artifactId: artifact.id,
  };
}

function rename(artifactId: string, name: string) {
  return withDb(
    (db) =>
      db.$executeRaw`UPDATE artifacts SET name = ${name} WHERE id = ${artifactId}::uuid`
  );
}

function readRevisions(
  organizationId: string,
  scopes: readonly SortRevisionScope[]
) {
  return withDb.tx((tx) => readSortRevisionRows(tx, organizationId, scopes));
}

function pendingMarks(organizationId: string, scopeId: string) {
  return withDb((db) =>
    db.projectTreeSortMark.count({
      where: { organizationId, scopeId, source: SortRevisionSource.Title },
    })
  );
}

async function revisionRowScopes(organizationId: string): Promise<string[]> {
  const rows = await withDb((db) =>
    db.projectTreeSortRevision.findMany({
      where: { organizationId },
      select: { scopeId: true, source: true },
    })
  );
  return rows.map((row) => `${row.scopeId}:${row.source}`);
}
