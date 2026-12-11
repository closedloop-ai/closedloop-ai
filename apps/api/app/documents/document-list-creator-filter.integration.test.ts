import { ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { readDocumentListPage } from "@/__tests__/support/documents/document-list-page.test-db";
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { documentSummaryService } from "./document-summary-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

describeIfDb("document list creator scope (ISS-13111 A3)", () => {
  it("returns only what the user created, on the page and in its total", async () => {
    const { organizationId, me } = await seedCreatorCorpus();

    const page = await readDocumentListPage({
      organizationId,
      createdById: me,
      limit: 25,
      offset: 0,
    });

    expect(page.items.map((item) => item.title)).toEqual(["Created by me"]);
    expect(page.total).toBe(1);
  });

  it("counts only what the user created in the summary", async () => {
    const { organizationId, me } = await seedCreatorCorpus();

    const summary = await documentSummaryService.summarizeScope(
      { organizationId, createdById: me },
      me
    );

    if (!summary.ok) {
      throw new Error(`summary refused: ${summary.error}`);
    }
    expect(summary.value.total).toBe(1);
  });
});

async function seedCreatorCorpus(): Promise<{
  organizationId: string;
  me: string;
}> {
  const organizationId = await createTestOrganization();
  const me = (await createTestUser(organizationId)).id;
  const someoneElse = (await createTestUser(organizationId)).id;
  await createDocument(organizationId, {
    name: "Created by me",
    createdById: me,
    assigneeId: someoneElse,
  });
  await createDocument(organizationId, {
    name: "Owned by me",
    createdById: someoneElse,
    assigneeId: me,
  });
  return { organizationId, me };
}

async function createDocument(
  organizationId: string,
  fields: { name: string; createdById: string; assigneeId: string }
): Promise<void> {
  await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Document,
        subtype: DocumentType.Doc,
        status: DocumentStatus.Draft,
        ...fields,
      },
      select: { id: true },
    })
  );
}
