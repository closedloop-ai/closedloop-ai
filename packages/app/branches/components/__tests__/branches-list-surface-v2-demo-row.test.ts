import { BranchProvenance } from "@repo/api/src/types/branch";
import { ChecksStatus } from "@repo/api/src/types/branch-checks";
import { Priority } from "@repo/api/src/types/common";
import { TagColor } from "@repo/api/src/types/tag";
import {
  BranchRowStatus,
  RENDER_UNATTRIBUTED,
} from "@repo/app/branches/lib/branch-row";
import { describe, expect, it } from "vitest";
import {
  createPreviewBranchRow,
  type PreviewBranchRowInput,
  PreviewBranchStatus,
  PreviewPullRequestState,
} from "../branches-list-surface-v2-demo-row";

function makeInput(
  overrides: Partial<PreviewBranchRowInput> = {}
): PreviewBranchRowInput {
  return {
    additions: 1,
    baseBranch: "main",
    branchName: "feat/x",
    checksPassed: 2,
    checksTotal: 2,
    commentCount: 3,
    deletions: 4,
    id: "b1",
    lastActivityAt: "2026-01-01T00:00:00Z",
    lastActivityLabel: "1d",
    owner: "Ada",
    prNumber: 7,
    prState: PreviewPullRequestState.Open,
    prTitle: "t",
    prUrl: "u",
    repo: "org/repo",
    sessionCount: 5,
    status: BranchRowStatus.Open,
    ...overrides,
  };
}

describe("createPreviewBranchRow", () => {
  it("projects passthrough fields and defaults", () => {
    const row = createPreviewBranchRow(makeInput());
    expect(row).toMatchObject({
      ahead: null,
      behind: null,
      canonicalIdentity: "b1",
      hasPullRequest: true,
      owner: "Ada",
      ownerKey: "Ada",
      prRepo: "org/repo",
      projectId: null,
      projectName: null,
      provenance: BranchProvenance.Human,
      rawStatus: BranchRowStatus.Open,
      status: BranchRowStatus.Open,
      collaborators: [],
      tags: [],
    });
  });

  it("uses provided provenance and project fields", () => {
    const row = createPreviewBranchRow(
      makeInput({
        projectId: "p",
        projectName: "P",
        provenance: BranchProvenance.Agent,
      })
    );
    expect(row.provenance).toBe(BranchProvenance.Agent);
    expect(row.projectId).toBe("p");
    expect(row.projectName).toBe("P");
  });

  it("falls back to unattributed owner and null PR repo without a PR", () => {
    const row = createPreviewBranchRow(
      makeInput({ owner: null, prNumber: null })
    );
    expect(row.owner).toBe(RENDER_UNATTRIBUTED);
    expect(row.ownerKey).toBe(RENDER_UNATTRIBUTED);
    expect(row.hasPullRequest).toBe(false);
    expect(row.prRepo).toBeNull();
  });

  it("maps canceled to closed but keeps rawStatus", () => {
    const row = createPreviewBranchRow(
      makeInput({ status: PreviewBranchStatus.Canceled })
    );
    expect(row.status).toBe(BranchRowStatus.Closed);
    expect(row.rawStatus).toBe(PreviewBranchStatus.Canceled);
  });

  it("builds collaborators with slugged keys", () => {
    const row = createPreviewBranchRow(
      makeInput({ collaborators: ["Ada Lovelace"] })
    );
    expect(row.collaborators).toEqual([
      { key: "preview:ada-lovelace", name: "Ada Lovelace" },
    ]);
  });

  it("cycles tag colors and slugs ids", () => {
    const row = createPreviewBranchRow(
      makeInput({ tags: ["a b", "c", "d", "e", "f"] })
    );
    expect((row.tags ?? []).map((t) => t.color)).toEqual([
      TagColor.Blue,
      TagColor.Violet,
      TagColor.Teal,
      TagColor.Amber,
      TagColor.Blue,
    ]);
    expect(row.tags?.[0]?.id).toBe("preview-tag:a-b");
  });

  describe("checks status", () => {
    it("is null when total is null", () => {
      expect(
        createPreviewBranchRow(
          makeInput({ checksPassed: 1, checksTotal: null })
        ).checksStatus
      ).toBeNull();
    });
    it("is pending when passed is null", () => {
      expect(
        createPreviewBranchRow(
          makeInput({ checksPassed: null, checksTotal: 2 })
        ).checksStatus
      ).toBe(ChecksStatus.Pending);
    });
    it("is passing when equal", () => {
      expect(createPreviewBranchRow(makeInput()).checksStatus).toBe(
        ChecksStatus.Passing
      );
    });
    it("is failing when unequal", () => {
      expect(
        createPreviewBranchRow(makeInput({ checksPassed: 1, checksTotal: 2 }))
          .checksStatus
      ).toBe(ChecksStatus.Failing);
    });
  });

  describe("pull request state", () => {
    it.each([
      PreviewPullRequestState.Open,
      PreviewPullRequestState.Merged,
      PreviewPullRequestState.Closed,
    ])("passes through %s", (state) => {
      expect(
        createPreviewBranchRow(makeInput({ prState: state })).prState
      ).toBe(state);
    });
    it("maps null to null", () => {
      expect(
        createPreviewBranchRow(makeInput({ prState: null })).prState
      ).toBeNull();
    });
  });

  describe("priority", () => {
    it("keeps null", () => {
      expect(
        createPreviewBranchRow(makeInput({ priority: null })).priority
      ).toBeNull();
    });
    it("keeps undefined", () => {
      expect(createPreviewBranchRow(makeInput()).priority).toBeUndefined();
    });
    it.each([Priority.Low, Priority.Medium, Priority.High, Priority.Urgent])(
      "keeps valid %s",
      (p) => {
        expect(
          createPreviewBranchRow(makeInput({ priority: p })).priority
        ).toBe(p);
      }
    );
    it("drops unknown strings to undefined", () => {
      expect(
        createPreviewBranchRow(makeInput({ priority: "bogus" })).priority
      ).toBeUndefined();
    });
  });
});
