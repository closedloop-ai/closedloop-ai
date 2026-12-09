import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  branchHooks: new Map<string, ReturnType<typeof vi.fn>>(),
  useAssignedArtifactTree: vi.fn(),
}));

vi.mock("@repo/app/branches/hooks/use-branches", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return Object.fromEntries(
    Object.entries(actual).map(([name, value]) => {
      if (typeof value === "function") {
        const spy = vi.fn();
        mocks.branchHooks.set(name, spy);
        return [name, spy];
      }
      return [name, value];
    })
  );
});
vi.mock("@repo/app/projects/hooks/use-assigned-artifact-tree", () => ({
  useAssignedArtifactTree: mocks.useAssignedArtifactTree,
}));

import { ArtifactType } from "@repo/api/src/types/artifact";
import { useMyTasksTreeSource } from "../use-my-tasks-tree-source";

const ASSIGNEE_ID = "user-1";
const BRANCH_ID = "branch-1";
const ISSUE_ID = "issue-1";
const SESSION_ID = "session-1";

describe("useMyTasksTreeSource without branches (ISS-12463)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useAssignedArtifactTree.mockReturnValue({
      data: treeWithBranchUnderIssue(),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
  });

  it("prunes the branch the kept downward walk still returns, with its sessions", () => {
    const { result } = renderHook(() => useMyTasksTreeSource(params()));

    expect(result.current.treeData?.nodes.map((n) => n.root.id)).toEqual([
      ISSUE_ID,
    ]);
    expect(
      result.current.treeData?.nodes.flatMap((n) => n.children.map((c) => c.id))
    ).toEqual([]);
  });

  it("never reads contributor branches through any branch hook", () => {
    renderHook(() => useMyTasksTreeSource(params()));

    for (const [name, spy] of mocks.branchHooks) {
      expect(spy, `${name} was called`).not.toHaveBeenCalled();
    }
  });
});

function params() {
  return { assigneeId: ASSIGNEE_ID, isActiveSource: true };
}

function treeWithBranchUnderIssue() {
  return {
    externalParents: [],
    nodes: [
      {
        root: { id: ISSUE_ID, type: ArtifactType.Document },
        children: [
          {
            id: BRANCH_ID,
            type: ArtifactType.Branch,
            parentId: ISSUE_ID,
            depth: 1,
          },
          {
            id: SESSION_ID,
            type: ArtifactType.Session,
            parentId: BRANCH_ID,
            depth: 2,
          },
        ],
      },
    ],
  };
}
