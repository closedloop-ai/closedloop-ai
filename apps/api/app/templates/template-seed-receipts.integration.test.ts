import { DocumentType } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seedTemplateRow } from "@/__tests__/support/documents/template-row.test-fixtures";
import {
  apiKeyRouteRequest,
  countReceipts,
  createReceiptRouteHarness,
  receiptRouteParams,
} from "@/__tests__/support/lib/operation-receipt-route.test-helpers";

vi.mock("@/lib/auth/with-any-auth", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteAuthMock()
);

import { POST as seedTemplates } from "@/app/templates/seed/route";

const harness = createReceiptRouteHarness();
const ROUTE = "/templates/seed";

describe.skipIf(!keys().DATABASE_URL)("ISS-13114 dormant template seed", () => {
  afterEach(() => harness.cleanup());

  it("POST /templates/seed answers 404 and writes no template or receipt", async () => {
    const world = await harness.seedWorld();

    const response = await seedTemplates(
      apiKeyRouteRequest("POST", ROUTE),
      receiptRouteParams({})
    );

    expect(response.status).toBe(404);
    expect(await countTemplates(world.organizationId)).toBe(0);
    expect(await countReceipts(world.organizationId)).toBe(0);
  });

  it("POST /templates/seed leaves an existing template row exactly as it was", async () => {
    const world = await harness.seedWorld();
    await seedTemplateRow(
      world.organizationId,
      world.userId,
      "Existing PRD template"
    );
    const before = await readTemplateRows(world.organizationId);

    const response = await seedTemplates(
      apiKeyRouteRequest("POST", ROUTE),
      receiptRouteParams({})
    );

    expect(response.status).toBe(404);
    expect(before).toHaveLength(1);
    expect(await readTemplateRows(world.organizationId)).toEqual(before);
    expect(await countReceipts(world.organizationId)).toBe(0);
  });
});

function countTemplates(organizationId: string): Promise<number> {
  return withDb((db) =>
    db.artifact.count({
      where: { organizationId, templateForType: DocumentType.Prd },
    })
  );
}

function readTemplateRows(organizationId: string) {
  return withDb((db) =>
    db.artifact.findMany({
      where: { organizationId, templateForType: DocumentType.Prd },
      orderBy: { id: "asc" },
    })
  );
}
