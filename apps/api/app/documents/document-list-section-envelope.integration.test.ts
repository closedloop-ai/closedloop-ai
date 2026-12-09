import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  ArtifactGroupByMode,
  ArtifactSectionOrdering,
} from "@repo/api/src/types/artifact-group-by-mode";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { readDocumentListPage } from "@/__tests__/support/documents/document-list-page.test-db";
import { createTestOrganization } from "@/__tests__/utils/db-helpers";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const TODO_COUNT = 3;
const DONE_COUNT = 3;
const PAGE_SIZE = 2;

describeIfDb("grouped document list envelope (ISS-12756)", () => {
  it("reports pageIndex, rowsBefore and totalPages, and no row offset", async () => {
    const organizationId = await seedTwoSections();

    const page = await readGrouped(organizationId, 1);

    expect(page.offset).toBe(0);
    expect(page.pageIndex).toBe(1);
    expect(page.rowsBefore).toBe(PAGE_SIZE);
    expect(page.totalPages).toBe(
      Math.ceil(TODO_COUNT / PAGE_SIZE) + Math.ceil(DONE_COUNT / PAGE_SIZE)
    );
    expect(page.limit).toBe(PAGE_SIZE);
  });

  it("reads rowsBefore off the PLAN, where the page arithmetic would be wrong", async () => {
    const organizationId = await seedTwoSections();

    const [third, fourth] = await Promise.all([
      readGrouped(organizationId, 2),
      readGrouped(organizationId, 3),
    ]);

    expect(third.rowsBefore).toBe(3);
    expect(fourth.rowsBefore).toBe(5);
  });

  it("counts the whole population in `total`, the same number an ungrouped read reports", async () => {
    const organizationId = await seedTwoSections();

    const grouped = await readGrouped(organizationId, 0);
    const flat = await readDocumentListPage({
      limit: PAGE_SIZE,
      offset: 0,
      organizationId,
    });

    expect(grouped.total).toBe(TODO_COUNT + DONE_COUNT);
    expect(grouped.total).toBe(flat.total);
  });

  it("states each section's own size, never the slice the page took", async () => {
    const organizationId = await seedTwoSections();

    const page = await readGrouped(organizationId, 0);

    expect(page.sections).toHaveLength(1);
    const section = page.sections?.[0];
    expect(section?.documentIds).toHaveLength(PAGE_SIZE);
    expect(section?.total).toBe(TODO_COUNT);
    expect(section?.continued).toBe(false);
  });

  it("marks the spill of an oversized section continued on the next page", async () => {
    const organizationId = await seedTwoSections();

    const page = await readGrouped(organizationId, 1);

    expect(page.sections?.[0]?.continued).toBe(true);
    expect(page.sections?.[0]?.documentIds).toHaveLength(
      TODO_COUNT - PAGE_SIZE
    );
  });

  it("names the ordering it was built with", async () => {
    const organizationId = await seedTwoSections();

    const page = await readGrouped(organizationId, 0);

    expect(page.ordering).toBe(ArtifactSectionOrdering.Vocabulary);
  });

  it("derives hasMore from the plan, not from offset arithmetic", async () => {
    const organizationId = await seedTwoSections();

    const last = await readGrouped(organizationId, 3);
    const notLast = await readGrouped(organizationId, 2);

    expect(last.hasMore).toBe(false);
    expect(notLast.hasMore).toBe(true);
  });

  it("returns the items in section render order", async () => {
    const organizationId = await seedTwoSections();

    const page = await readGrouped(organizationId, 0);

    expect(page.items.map((item) => item.id)).toEqual(
      page.sections?.flatMap((section) => section.documentIds)
    );
  });
});

function readGrouped(organizationId: string, pageIndex: number) {
  return readDocumentListPage({
    groupBy: ArtifactGroupByMode.Status,
    limit: PAGE_SIZE,
    organizationId,
    pageIndex,
    sectionOrdering: ArtifactSectionOrdering.Vocabulary,
  });
}

async function seedTwoSections(): Promise<string> {
  const organizationId = await createTestOrganization();
  for (let index = 0; index < TODO_COUNT; index += 1) {
    await createIssue(organizationId, `todo-${index}`, IssueStatus.Todo);
  }
  for (let index = 0; index < DONE_COUNT; index += 1) {
    await createIssue(organizationId, `done-${index}`, IssueStatus.Done);
  }
  return organizationId;
}

function createIssue(
  organizationId: string,
  name: string,
  status: IssueStatus
): Promise<unknown> {
  return withDb((db) =>
    db.artifact.create({
      data: {
        name,
        organizationId,
        status,
        subtype: DocumentType.Feature,
        type: ArtifactType.Document,
      },
      select: { id: true },
    })
  );
}
