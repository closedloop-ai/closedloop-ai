import { DocumentType } from "@repo/api/src/types/document";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: vi.fn(),
  tx: vi.fn(),
  enqueueBatchAuditEvents: vi.fn(),
  deleteDocumentRoom: vi.fn(),
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  withDb: Object.assign(mocks.withDb, { tx: mocks.tx }),
}));

vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("../room-utils", () => ({
  deleteDocumentRoom: mocks.deleteDocumentRoom,
}));

vi.mock("../document-delete-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../document-delete-service")>();
  return {
    ...actual,
    documentDeleteService: {
      ...actual.documentDeleteService,
      enqueueBatchAuditEvents: mocks.enqueueBatchAuditEvents,
    },
  };
});

import { systemAuditActor } from "@/app/audit/audit-emit-service";
import { documentService } from "../document-service";

const ORGANIZATION_ID = "org-1";
const PRD_ID = "prd-1";
const ISSUE_ID = "issue-1";
const TEMPLATE_ID = "template-1";

type Row = { id: string; slug: string; subtype: string | null };

const TABLE: Row[] = [
  { id: PRD_ID, slug: "PRD-1", subtype: DocumentType.Prd },
  { id: ISSUE_ID, slug: "ISS-1", subtype: DocumentType.Feature },
  { id: TEMPLATE_ID, slug: "TPL-1", subtype: DocumentType.Template },
];

type SubtypeClause = { subtype: null } | { subtype: { not: string } };
type Where = {
  id: { in: string[] };
  organizationId: string;
  OR?: SubtypeClause[];
};

function clauseMatches(clause: SubtypeClause, subtype: string | null) {
  return clause.subtype === null
    ? subtype === null
    : subtype !== clause.subtype.not;
}

function matches(row: Row, where: Where): boolean {
  return (
    where.id.in.includes(row.id) &&
    (where.OR === undefined ||
      where.OR.some((clause) => clauseMatches(clause, row.subtype)))
  );
}

describe("ISS-13114 documentService.batchDelete selection", () => {
  const deleteMany = vi.fn();

  beforeEach(() => {
    mocks.tx.mockImplementation(async (callback: (tx: unknown) => unknown) =>
      callback({
        artifact: {
          findMany: ({ where }: { where: Where }) =>
            Promise.resolve(TABLE.filter((row) => matches(row, where))),
          deleteMany,
        },
      })
    );
    deleteMany.mockResolvedValue({ count: 0 });
    mocks.enqueueBatchAuditEvents.mockResolvedValue(undefined);
    mocks.deleteDocumentRoom.mockResolvedValue(undefined);
  });

  it("selects and deletes ordinary documents exactly as before", async () => {
    const result = await documentService.batchDelete(
      [PRD_ID, ISSUE_ID],
      ORGANIZATION_ID,
      systemAuditActor(),
      "tx-1"
    );

    expect(result).toEqual({ deletedIds: [PRD_ID, ISSUE_ID], failedIds: [] });
    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        id: { in: [PRD_ID, ISSUE_ID] },
        organizationId: ORGANIZATION_ID,
      },
    });
  });

  it("reports a template id as failed and never deletes it", async () => {
    const result = await documentService.batchDelete(
      [PRD_ID, TEMPLATE_ID],
      ORGANIZATION_ID,
      systemAuditActor(),
      "tx-2"
    );

    expect(result).toEqual({ deletedIds: [PRD_ID], failedIds: [TEMPLATE_ID] });
    expect(deleteMany).toHaveBeenCalledWith({
      where: { id: { in: [PRD_ID] }, organizationId: ORGANIZATION_ID },
    });
  });
});
