import { ArtifactType } from "@repo/api/src/types/artifact";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockWithDb = vi.hoisted(() => vi.fn());

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, withDb: mockWithDb };
});

vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { documentService } from "../document-service";

const ORG = "org-1";
const OTHER_ORG = "org-2";

type ArtifactRow = { id: string; organizationId: string; type: string };
type FindUniqueArgs = {
  where: { id?: string; organizationId?: string; type?: string };
  select?: Record<string, boolean>;
  include?: unknown;
};

// Prisma semantics: an absent `where` key constrains nothing.
function matches(row: ArtifactRow, where: FindUniqueArgs["where"]): boolean {
  return (
    (where.id === undefined || row.id === where.id) &&
    (where.organizationId === undefined ||
      row.organizationId === where.organizationId) &&
    (where.type === undefined || row.type === where.type)
  );
}

function seed(rows: ArtifactRow[]): FindUniqueArgs[] {
  const calls: FindUniqueArgs[] = [];
  mockWithDb.mockImplementation(
    (
      callback: (db: {
        artifact: { findUnique: (args: FindUniqueArgs) => Promise<unknown> };
      }) => Promise<unknown>
    ) =>
      callback({
        artifact: {
          findUnique: (args) => {
            calls.push(args);
            const row = rows.find((candidate) =>
              matches(candidate, args.where)
            );
            return Promise.resolve(row === undefined ? null : { id: row.id });
          },
        },
      })
  );
  return calls;
}

describe("documentService.existsById", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("is true for a document in the caller's org", async () => {
    seed([{ id: "doc-1", organizationId: ORG, type: ArtifactType.Document }]);

    await expect(documentService.existsById("doc-1", ORG)).resolves.toBe(true);
  });

  it("is false for a document in another org", async () => {
    seed([
      { id: "doc-1", organizationId: OTHER_ORG, type: ArtifactType.Document },
    ]);

    await expect(documentService.existsById("doc-1", ORG)).resolves.toBe(false);
  });

  it("is false for an in-org artifact that is not a document", async () => {
    seed([{ id: "branch-1", organizationId: ORG, type: ArtifactType.Branch }]);

    await expect(documentService.existsById("branch-1", ORG)).resolves.toBe(
      false
    );
  });

  it("selects only the id, with no include graph", async () => {
    const calls = seed([
      { id: "doc-1", organizationId: ORG, type: ArtifactType.Document },
    ]);

    await documentService.existsById("doc-1", ORG);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.select).toEqual({ id: true });
    expect(calls[0]?.include).toBeUndefined();
  });
});
