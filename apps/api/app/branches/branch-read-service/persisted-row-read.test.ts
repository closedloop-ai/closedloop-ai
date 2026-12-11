import {
  BranchActivityAtomVersion,
  BranchActivityAttributionKind,
  BranchActivityEvidenceCompleteness,
  BranchActivitySource,
} from "@repo/api/src/types/branch-activity";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findBranchArtifact } from "./persisted-row-read";

const ORGANIZATION_ID = "org-1";
const BRANCH_ID = "branch-1";
const OCCURRED_AT = new Date("2026-08-20T12:00:00.000Z");
const SUPERSEDING_OCCURRED_AT = new Date("2026-08-20T13:00:00.000Z");
const EVALUATION_START = new Date("2026-08-20T14:00:00.000Z");
const READ_ELAPSED_MS = 60_000;

describe("findBranchArtifact", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("confirms the candidate after the artifact read, under one pinned clock", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(EVALUATION_START);
    const queryRaw = vi.fn().mockImplementation(() => {
      vi.advanceTimersByTime(READ_ELAPSED_MS);
      return Promise.resolve([candidateRawRow()]);
    });
    const findFirst = vi.fn().mockResolvedValue(branchRow());

    const row = await findBranchArtifact(
      detailReadClient(queryRaw, findFirst),
      ORGANIZATION_ID,
      BRANCH_ID
    );

    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(evaluationInstantsOf(queryRaw)).toEqual([
      EVALUATION_START.toISOString(),
      EVALUATION_START.toISOString(),
    ]);
    expect(row?.branch.activityAtoms.map((atom) => atom.occurredAt)).toEqual([
      OCCURRED_AT,
    ]);
  });

  it("serves the CONFIRMED atom when the canonical one is superseded mid-read", async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([candidateRawRow()])
      .mockResolvedValueOnce([
        candidateRawRow({ atomOccurredAt: SUPERSEDING_OCCURRED_AT }),
      ]);
    const findFirst = vi.fn().mockResolvedValue(branchRow());

    const row = await findBranchArtifact(
      detailReadClient(queryRaw, findFirst),
      ORGANIZATION_ID,
      BRANCH_ID
    );

    expect(row?.branch.activityAtoms.map((atom) => atom.occurredAt)).toEqual([
      SUPERSEDING_OCCURRED_AT,
    ]);
  });

  it("serves nothing when eligibility is revoked while the artifact read runs", async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([candidateRawRow()])
      .mockResolvedValueOnce([]);
    const findFirst = vi.fn().mockResolvedValue(branchRow());

    const row = await findBranchArtifact(
      detailReadClient(queryRaw, findFirst),
      ORGANIZATION_ID,
      BRANCH_ID
    );

    expect(row).toBeNull();
    expect(findFirst).toHaveBeenCalledTimes(1);
  });

  it("serves nothing when the branch is not an eligible candidate", async () => {
    const queryRaw = vi.fn().mockResolvedValue([]);
    const findFirst = vi.fn().mockResolvedValue(branchRow());

    const row = await findBranchArtifact(
      detailReadClient(queryRaw, findFirst),
      ORGANIZATION_ID,
      BRANCH_ID
    );

    expect(row).toBeNull();
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("serves nothing when the artifact row belongs to another organization", async () => {
    const queryRaw = vi.fn().mockResolvedValue([candidateRawRow()]);
    const findFirst = vi
      .fn()
      .mockResolvedValue(branchRow({ organizationId: "org-2" }));

    const row = await findBranchArtifact(
      detailReadClient(queryRaw, findFirst),
      ORGANIZATION_ID,
      BRANCH_ID
    );

    expect(row).toBeNull();
  });

  it("carries the folded file-cache totals, which its own select cannot return", async () => {
    const queryRaw = vi.fn().mockResolvedValue([candidateRawRow()]);
    const findFirst = vi.fn().mockResolvedValue(branchRow());
    const groupBy = vi.fn().mockResolvedValue([
      {
        branchArtifactId: BRANCH_ID,
        headSha: "head-sha-1",
        _sum: { additions: 30, deletions: 4 },
        _count: { _all: 2, additions: 2, deletions: 2 },
      },
    ]);

    const row = await findBranchArtifact(
      {
        $queryRaw: queryRaw,
        artifact: { findFirst },
        branchFileChange: { groupBy },
      } as never,
      ORGANIZATION_ID,
      BRANCH_ID
    );

    expect(
      findFirst.mock.calls[0]?.[0]?.select?.branch?.select
    ).not.toHaveProperty("fileChanges");
    expect(row?.branch.fileChangeTotals).toEqual({
      additions: 30,
      deletions: 4,
      fileCount: 2,
      headSha: "head-sha-1",
    });
  });
});

function evaluationInstantsOf(queryRaw: ReturnType<typeof vi.fn>): string[] {
  return queryRaw.mock.calls.map(([statement]) => {
    const dates = (statement as { values: unknown[] }).values.filter(
      (value): value is Date => value instanceof Date
    );
    return [...new Set(dates.map((date) => date.toISOString()))].join("|");
  });
}

function candidateRawRow(overrides: { atomOccurredAt?: Date } = {}) {
  const occurredAt = overrides.atomOccurredAt ?? OCCURRED_AT;
  return {
    id: BRANCH_ID,
    repositorySortKey: "closedloop-ai/closedloop-ai",
    branchSortKey: "feature",
    atomVersion: BranchActivityAtomVersion.V1,
    atomSource: BranchActivitySource.GitHead,
    atomSourceEventId: `event-${BRANCH_ID}`,
    atomOccurredAt: occurredAt,
    atomActivityKind: null,
    atomAttributionKind: BranchActivityAttributionKind.Branch,
    atomPullRequestDetailId: null,
    atomCompleteness: BranchActivityEvidenceCompleteness.Complete,
    atomCreatedAt: occurredAt,
    count: 1n,
    retainedUnavailableCount: 0n,
  };
}

function branchRow(overrides: { organizationId?: string } = {}) {
  return {
    id: BRANCH_ID,
    organizationId: overrides.organizationId ?? ORGANIZATION_ID,
    name: "feature",
    branch: { artifactId: BRANCH_ID, branchName: "feature" },
  };
}

function detailReadClient(
  queryRaw: ReturnType<typeof vi.fn>,
  findFirst: ReturnType<typeof vi.fn>
) {
  return {
    $queryRaw: queryRaw,
    artifact: { findFirst },
    branchFileChange: { groupBy: vi.fn().mockResolvedValue([]) },
  } as never;
}
