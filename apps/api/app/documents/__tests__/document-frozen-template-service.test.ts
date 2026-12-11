import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ withDb: vi.fn(), tx: vi.fn() }));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: Object.assign(mocks.withDb, { tx: mocks.tx }),
}));

vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { systemAuditActor } from "@/app/audit/audit-emit-service";
import { documentDeleteService } from "../document-delete-service";
import { documentFrozenTemplateService } from "../document-frozen-template-service";
import { documentStatusMutationService } from "../document-status-mutation-service";

const ID = "11111111-1111-4111-8111-111111111111";
const ORGANIZATION_ID = "org-1";

function fakeDb(artifact: Record<string, unknown> | null) {
  const findUnique = vi.fn().mockResolvedValue(artifact);
  const findFirst = vi.fn().mockResolvedValue(artifact);
  mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    Promise.resolve(callback({ artifact: { findUnique, findFirst } }))
  );
  return { findUnique, findFirst };
}

describe("ISS-13114 service-layer frozen template checks", () => {
  beforeEach(() => {
    mocks.tx.mockImplementation(() => {
      throw new Error("no write transaction may open for a frozen template");
    });
  });

  it("isFrozenTemplateTarget is true for a template row and false for any other subtype", async () => {
    const db = fakeDb({ subtype: "TEMPLATE" });
    expect(
      await documentFrozenTemplateService.isFrozenTemplateTarget(
        ID,
        ORGANIZATION_ID
      )
    ).toBe(true);
    expect(db.findFirst).toHaveBeenCalledWith({
      where: { id: ID, organizationId: ORGANIZATION_ID },
      select: { subtype: true },
    });

    fakeDb({ subtype: "PRD" });
    expect(
      await documentFrozenTemplateService.isFrozenTemplateTarget(
        ID,
        ORGANIZATION_ID
      )
    ).toBe(false);
  });

  it("delete refuses a template, opens no transaction, and reports it", async () => {
    fakeDb({ type: "DOCUMENT", subtype: "TEMPLATE" });

    const result = await documentDeleteService.delete(
      ID,
      ORGANIZATION_ID,
      systemAuditActor()
    );

    expect(result).toEqual({ refusedFrozenTemplate: true });
    expect(mocks.tx).not.toHaveBeenCalled();
  });

  it("delete still reports no refusal for a row that is not a document", async () => {
    fakeDb({ type: "BRANCH", subtype: null });

    const result = await documentDeleteService.delete(
      ID,
      ORGANIZATION_ID,
      systemAuditActor()
    );

    expect(result).toEqual({ refusedFrozenTemplate: false });
    expect(mocks.tx).not.toHaveBeenCalled();
  });

  it("a single-document update of a template answers as a missing document, unlocked path included", async () => {
    fakeDb({ id: ID, subtype: "TEMPLATE" });

    const result = await documentStatusMutationService.updateDocument(
      ID,
      ORGANIZATION_ID,
      { title: "Edited" }
    );

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.status).toBe(404);
    expect(mocks.tx).not.toHaveBeenCalled();
  });
});
