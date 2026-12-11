import { ArtifactGroupByMode } from "@repo/api/src/types/artifact-group-by-mode";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockWithDb, mockTransaction } = vi.hoisted(() => ({
  mockWithDb: vi.fn(),
  mockTransaction: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  withDb: mockWithDb,
  ArtifactType: { BRANCH: "BRANCH" },
  ArtifactSubtype: { FEATURE: "FEATURE", ISSUE: "ISSUE" },
  Prisma: {
    sql: (...args: unknown[]) => args,
    raw: (value: string) => value,
    join: (...args: unknown[]) => args,
    empty: "",
    TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" },
  },
}));

import { resolveRootSectionPage } from "../assigned-tree-root-sections";

const EXPECTED_SECTION_PAGE_TX_OPTIONS = {
  isolationLevel: "RepeatableRead",
  timeout: 30_000,
};

const INPUT = {
  assigneeId: "33333333-3333-7333-8333-333333333333",
  groupBy: ArtifactGroupByMode.Status,
  ordering: "vocabulary",
  organizationId: "11111111-1111-7111-8111-111111111111",
  pageIndex: 0,
  pageSize: 50,
  viewerUserId: "22222222-2222-7222-8222-222222222222",
} as const;

describe("assigned-tree section page transaction bounds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTransaction.mockResolvedValue({
      ids: [],
      rowsBefore: 0,
      sections: [],
      total: 0,
      totalPages: 0,
    });
    mockWithDb.mockImplementation(
      (run: (db: { $transaction: typeof mockTransaction }) => unknown) =>
        run({ $transaction: mockTransaction })
    );
  });

  it("pins an explicit 30s timeout on the RepeatableRead section snapshot", async () => {
    await resolveRootSectionPage(INPUT);

    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(mockTransaction.mock.calls[0][1]).toEqual(
      EXPECTED_SECTION_PAGE_TX_OPTIONS
    );
  });
});
