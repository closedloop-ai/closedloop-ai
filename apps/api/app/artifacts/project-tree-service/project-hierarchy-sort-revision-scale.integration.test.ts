import { LinkType } from "@repo/api/src/types/artifact";
import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import {
  readSortRevisionRows,
  type SortRevisionRow,
  SortRevisionSource,
} from "./project-tree-sort-revision";

const ARTIFACT_ROWS = 25_500;
const RELATED_ROWS = 1000;
const TEARDOWN_CHUNK_ROWS = 6500;
const organizations = createCommittedTestOrganizationTracker();
let largeOrganizationId: string | undefined;
/** The revision of a scope no mark has reached. */
const NO_REVISION = "0";

describe.skipIf(!keys().DATABASE_URL)(
  "Project Detail sort revision writes",
  () => {
    afterEach(async () => {
      await organizations.cleanup();
    });

    // Vitest runs the last-defined afterEach first. The tracker cleanup deletes
    // an organization's artifacts in one 5 s transaction, which these 25,500
    // rows ran past under tier load; each chunk here commits on its own first,
    // as notifications/query-plans.integration.test.ts does (ISS-8542).
    afterEach(async () => {
      const organizationId = largeOrganizationId;
      largeOrganizationId = undefined;
      if (!organizationId) {
        return;
      }
      let deleted: number;
      do {
        deleted = await withDb(
          (db) => db.$executeRaw`
            DELETE FROM artifacts WHERE id IN (
              SELECT id FROM artifacts WHERE organization_id = ${organizationId}::uuid
              LIMIT ${TEARDOWN_CHUNK_ROWS}::int
            )
          `
        );
      } while (deleted === TEARDOWN_CHUNK_ROWS);
    });

    it("records bulk placement, related writes, and contending updates on a large project", async () => {
      const organizationId = await organizations.create();
      largeOrganizationId = organizationId;
      const owner = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, owner.id);
      const parent = await withDb((db) =>
        db.artifact.create({
          data: {
            organizationId,
            name: "Outside project",
            status: DocumentStatus.Draft,
            subtype: ArtifactSubtype.PRD,
            type: ArtifactType.DOCUMENT,
          },
        })
      );
      // One statement: an interactive transaction adds nothing to a single
      // INSERT, and this one alone takes most of Prisma's 5 s budget.
      const written = await measure("bulk artifact insertion", () =>
        withDb(
          (db) => db.$executeRaw`
          INSERT INTO artifacts (id, organization_id, project_id, type, subtype, name, status, sort_order, updated_at)
          SELECT gen_random_uuid(), ${organizationId}::uuid, ${projectId}::uuid,
            ${ArtifactType.DOCUMENT}::"ArtifactType", ${ArtifactSubtype.PRD}::"ArtifactSubtype",
            CONCAT('Artifact ', rank), ${DocumentStatus.Draft}, rank, now()
          FROM generate_series(1, ${ARTIFACT_ROWS}::int) rank
        `
        )
      );
      expect(written).toBe(ARTIFACT_ROWS);
      const linked = await measure("bulk external-parent links", () =>
        withDb.tx(
          (tx) => tx.$executeRaw`
          INSERT INTO artifact_links (id, organization_id, source_id, target_id, link_type)
          SELECT gen_random_uuid(), organization_id, ${parent.id}::uuid, id, ${LinkType.Produces}::"LinkType"
          FROM artifacts
          WHERE organization_id = ${organizationId}::uuid AND project_id = ${projectId}::uuid
            AND sort_order <= ${RELATED_ROWS}::int
        `
        )
      );
      expect(linked).toBe(RELATED_ROWS);
      const readRevisions = () =>
        withDb.tx((tx) =>
          readSortRevisionRows(
            tx,
            organizationId,
            [
              SortRevisionSource.Parent,
              SortRevisionSource.Status,
              SortRevisionSource.Title,
            ].map((source) => [projectId, source] as const)
          )
        );
      const before = await readRevisions();
      expect(revisionOf(before, SortRevisionSource.Parent)).not.toBe(
        NO_REVISION
      );
      const renamed = await measure("external-parent rename", () =>
        withDb.tx(
          (tx) => tx.$executeRaw`
          UPDATE artifacts SET name = 'Renamed parent' WHERE id = ${parent.id}::uuid
        `
        )
      );
      expect(renamed).toBe(1);
      const rename = (rank: number) =>
        withDb.tx(
          (tx) => tx.$executeRaw`
          UPDATE artifacts SET name = CONCAT(name, ' renamed')
          WHERE organization_id = ${organizationId}::uuid AND project_id = ${projectId}::uuid
            AND sort_order = ${rank}::int
        `
        );
      expect(await measure("one project-row rename", () => rename(1))).toBe(1);
      expect(
        await Promise.all([
          measure("contending project-row rename 1", () => rename(2)),
          measure("contending project-row rename 2", () => rename(3)),
        ])
      ).toEqual([1, 1]);
      const bulkUpdated = await measure("maximum-size bulk status change", () =>
        withDb.tx(
          (tx) => tx.$executeRaw`
          UPDATE artifacts SET status = ${DocumentStatus.InReview}
          WHERE organization_id = ${organizationId}::uuid AND project_id = ${projectId}::uuid
            AND sort_order <= ${BATCH_MUTATION_ENTITY_LIMIT}::int
        `
        )
      );
      expect(bulkUpdated).toBe(BATCH_MUTATION_ENTITY_LIMIT);
      const after = await readRevisions();
      expect(revisionOf(after, SortRevisionSource.Title)).not.toBe(NO_REVISION);
      expect(revisionOf(after, SortRevisionSource.Status)).not.toBe(
        NO_REVISION
      );
      expect(revisionOf(after, SortRevisionSource.Parent)).not.toBe(
        revisionOf(before, SortRevisionSource.Parent)
      );
    });
  }
);

async function measure(label: string, write: () => Promise<number>) {
  const start = performance.now();
  const rows = await write();
  process.stdout.write(
    `Project sort revision: ${label}, ${rows} rows, ${(performance.now() - start).toFixed(1)} ms\n`
  );
  return rows;
}

function revisionOf(rows: SortRevisionRow[], source: SortRevisionSource) {
  return rows.find((row) => row.source === source)?.revision;
}
