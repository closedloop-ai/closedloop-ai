import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  DOCUMENT_LIST_MAX_OFFSET,
  DocumentStatus,
  DocumentType,
} from "@repo/api/src/types/document";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readDocumentListPage } from "@/__tests__/support/documents/document-list-page.test-db";
import { createTestOrganization } from "@/__tests__/utils/db-helpers";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const CORPUS_SIZE = DOCUMENT_LIST_MAX_OFFSET + 120;
const PAGE_SIZE = 100;
const TIE_WIDTH = 3;

describeIfDb("document list past the old offset ceiling (ISS-11161)", () => {
  let organizationId = "";
  let unboundedIds: string[] = [];

  beforeAll(async () => {
    organizationId = await createTestOrganization();
    await seedCorpus(organizationId);
    const unbounded = await withDb((db) =>
      db.artifact.findMany({
        where: { organizationId, type: ArtifactType.Document },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true },
      })
    );
    unboundedIds = unbounded.map((document) => document.id);
  });

  afterAll(async () => {
    if (organizationId !== "") {
      await withDb((db) =>
        db.artifact.deleteMany({ where: { organizationId } })
      );
    }
  });

  it.each([
    DOCUMENT_LIST_MAX_OFFSET - 50,
    DOCUMENT_LIST_MAX_OFFSET,
    DOCUMENT_LIST_MAX_OFFSET + 1,
    DOCUMENT_LIST_MAX_OFFSET + 50,
  ])(
    "serves offset %i with the unbounded read's rows at those positions",
    async (offset) => {
      expect(unboundedIds).toHaveLength(CORPUS_SIZE);

      const page = await readDocumentListPage({
        organizationId,
        limit: PAGE_SIZE,
        offset,
      });

      const expected = unboundedIds.slice(offset, offset + PAGE_SIZE);
      expect(expected.length).toBeGreaterThan(0);
      expect(page.items.map((item) => item.id)).toEqual(expected);
      expect(page.offset).toBe(offset);
      expect(page.total).toBe(CORPUS_SIZE);
      expect(page.hasMore).toBe(offset + expected.length < CORPUS_SIZE);
    }
  );

  it("answers an offset past the whole population with an empty page", async () => {
    const offset = Number.MAX_SAFE_INTEGER;

    const page = await readDocumentListPage({
      organizationId,
      limit: PAGE_SIZE,
      offset,
    });

    expect(page.items).toEqual([]);
    expect(page.offset).toBe(offset);
    expect(page.total).toBe(CORPUS_SIZE);
    expect(page.hasMore).toBe(false);
  });
});

async function seedCorpus(organizationId: string): Promise<void> {
  await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      INSERT INTO artifacts (id, organization_id, type, subtype, name, status, created_at, updated_at)
      SELECT
        gen_random_uuid(),
        ${organizationId}::uuid,
        ${ArtifactType.Document}::"ArtifactType",
        ${DocumentType.Doc}::"ArtifactSubtype",
        'Deep offset ' || g,
        ${DocumentStatus.Draft},
        timestamp '2026-01-01' + (g / ${TIE_WIDTH}::int) * interval '1 second',
        now()
      FROM generate_series(0, ${CORPUS_SIZE - 1}::int) g
    `)
  );
}
