import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  countRead: vi.fn(),
  logWarn: vi.fn(),
  queryRaw: vi.fn(),
  withDbThrows: false,
}));

vi.mock("@repo/database", async () => {
  const actual =
    await vi.importActual<typeof import("@repo/database")>("@repo/database");
  return {
    ...actual,
    withDb: vi.fn((callback: (db: unknown) => unknown) => {
      if (mocks.withDbThrows) {
        return Promise.reject(new Error("database unavailable"));
      }
      return Promise.resolve(callback({ $queryRaw: mocks.queryRaw }));
    }),
  };
});
vi.mock("@repo/observability/log", () => ({
  log: { warn: mocks.logWarn },
}));
vi.mock("@/app/artifacts/collaborators/direct-comment-count-service", () => ({
  directCommentCountService: { read: mocks.countRead },
}));

import {
  readBranchCanonicalStatusesBestEffort,
  readCommentCountsBestEffort,
} from "./enrichment-reads";

const ORGANIZATION_ID = "33333333-3333-7333-8333-333333333333";
const BRANCH_ID = "55555555-5555-7555-8555-555555555555";

describe("project tree optional reads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.withDbThrows = false;
  });

  it("returns the counts the read answers (AC-5)", async () => {
    mocks.countRead.mockResolvedValue(new Map([[BRANCH_ID, 3]]));

    const counts = await readCommentCountsBestEffort(ORGANIZATION_ID, [
      BRANCH_ID,
    ]);

    expect(counts.get(BRANCH_ID)).toBe(3);
    expect(mocks.logWarn).not.toHaveBeenCalled();
  });

  it("omits the counts and logs the existing enrichment event when the count read throws (AC-5)", async () => {
    mocks.countRead.mockRejectedValue(new Error("timeout"));

    const counts = await readCommentCountsBestEffort(ORGANIZATION_ID, [
      BRANCH_ID,
    ]);

    expect(counts.size).toBe(0);
    expect(mocks.logWarn).toHaveBeenCalledWith(
      "telemetry.enrichment_failed",
      expect.objectContaining({
        enrichmentKind: "comment_counts",
        errorClass: "Error",
        requestedArtifactCount: 1,
      })
    );
  });

  it("asks for nothing when there are no ids (AC-5)", async () => {
    const counts = await readCommentCountsBestEffort(ORGANIZATION_ID, []);

    expect(counts.size).toBe(0);
    expect(mocks.countRead).not.toHaveBeenCalled();
  });

  it("maps each Branch to the status its read derives (AC-3)", async () => {
    mocks.queryRaw.mockResolvedValue([{ id: BRANCH_ID, status: "draft" }]);

    const statuses = await readBranchCanonicalStatusesBestEffort(
      ORGANIZATION_ID,
      [BRANCH_ID]
    );

    expect(statuses.get(BRANCH_ID)).toBe("draft");
  });

  it("omits the statuses and logs the existing enrichment event when the status read throws (AC-3)", async () => {
    mocks.withDbThrows = true;

    const statuses = await readBranchCanonicalStatusesBestEffort(
      ORGANIZATION_ID,
      [BRANCH_ID]
    );

    expect(statuses.size).toBe(0);
    expect(mocks.logWarn).toHaveBeenCalledWith(
      "telemetry.enrichment_failed",
      expect.objectContaining({ enrichmentKind: "branch_canonical_status" })
    );
  });
});
