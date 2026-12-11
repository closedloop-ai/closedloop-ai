import { ArtifactType } from "@repo/api/src/types/artifact";
import { BATCH_ITEM_APPLIED_STATUS } from "@repo/api/src/types/batch-mutation-result";
import { DocumentType } from "@repo/api/src/types/document";
import type { Prisma } from "@repo/database";
import { describe, expect, it, vi } from "vitest";
import { asTx } from "@/__tests__/utils/db-helpers";
import { batchUpdateDocumentAssignee } from "../document-assignee-batch-item-service";

const ORGANIZATION_ID = "org-1";
const PRD_ID = "11111111-1111-4111-8111-111111111111";
const ISSUE_ID = "22222222-2222-4222-8222-222222222222";
const TEMPLATE_ID = "33333333-3333-4333-8333-333333333333";
const MISSING_ID = "44444444-4444-4444-8444-444444444444";

type Row = {
  id: string;
  assigneeId: string | null;
  name: string;
  slug: string;
  subtype: string;
};

const TABLE: Row[] = [
  {
    id: PRD_ID,
    assigneeId: "user-1",
    name: "PRD",
    slug: "PRD-1",
    subtype: "PRD",
  },
  {
    id: ISSUE_ID,
    assigneeId: "user-1",
    name: "Issue",
    slug: "ISS-1",
    subtype: "FEATURE",
  },
  {
    id: TEMPLATE_ID,
    assigneeId: "user-1",
    name: "Template",
    slug: "TPL-1",
    subtype: DocumentType.Template,
  },
];

function fakeTx() {
  const updateMany = vi.fn().mockResolvedValue({ count: 0 });
  const queryRaw = vi.fn((query: Prisma.Sql) => {
    const excludesTemplate =
      query.sql.includes('"subtype" IS DISTINCT FROM') &&
      query.values.includes(DocumentType.Template);
    return Promise.resolve(
      TABLE.filter(
        (row) =>
          query.values.includes(row.id) &&
          !(excludesTemplate && row.subtype === DocumentType.Template)
      )
    );
  });
  const tx = { $queryRaw: queryRaw, artifact: { updateMany } };
  return { tx: asTx(tx), updateMany };
}

describe("ISS-13114 batchUpdateDocumentAssignee lock selection", () => {
  it("locks and unassigns ordinary documents exactly as before", async () => {
    const { tx, updateMany } = fakeTx();

    const result = await batchUpdateDocumentAssignee(
      tx,
      [PRD_ID, ISSUE_ID],
      null,
      ORGANIZATION_ID
    );

    expect(result.validAssignee).toBe(true);
    expect(result.changes.map((change) => change.artifactId)).toEqual([
      PRD_ID,
      ISSUE_ID,
    ]);
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: [PRD_ID, ISSUE_ID] },
        organizationId: ORGANIZATION_ID,
        type: ArtifactType.Document,
      },
      data: { assigneeId: null },
    });
  });

  it("treats a template id as not found and never updates its row", async () => {
    const { tx, updateMany } = fakeTx();

    const result = await batchUpdateDocumentAssignee(
      tx,
      [PRD_ID, TEMPLATE_ID, MISSING_ID],
      null,
      ORGANIZATION_ID
    );

    expect(result.changes.map((change) => change.artifactId)).toEqual([PRD_ID]);
    expect(result.resultsById.get(PRD_ID)?.status).toBe(
      BATCH_ITEM_APPLIED_STATUS
    );
    expect(result.resultsById.get(TEMPLATE_ID)).toEqual({
      ...result.resultsById.get(MISSING_ID),
      id: TEMPLATE_ID,
    });
    expect(result.resultsById.get(TEMPLATE_ID)?.status).not.toBe(
      BATCH_ITEM_APPLIED_STATUS
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: [PRD_ID] },
        organizationId: ORGANIZATION_ID,
        type: ArtifactType.Document,
      },
      data: { assigneeId: null },
    });
  });
});
