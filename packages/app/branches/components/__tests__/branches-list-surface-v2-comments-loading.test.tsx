import {
  type ArtifactCollaboratorBatchResponse,
  CollaboratorArtifactType,
  unavailableArtifactCollaboratorBatchResponse,
} from "@repo/api/src/types/artifact-collaborators";
import { createHttpBranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import { createDeferred } from "@repo/app/shared/test-fixtures/deferred";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { branchRow } from "../../lib/__tests__/branch-row-fixture";
import {
  BRANCH_COMMENTS_LABEL,
  branchCommentsCellState,
  findBranchCommentsLabel,
  renderBranchesCommentsSurface,
} from "../../test-fixtures/branches-comments-surface";

const ROW = branchRow({
  id: "55555555-5555-4555-8555-555555555551",
  branchName: "feat/web-comments",
});

afterEach(() => {
  cleanup();
});

describe("Branches Comments cells while the collaborator batch loads (ISS-15228)", () => {
  it("renders the loading state, then the resolved count", async () => {
    const batch = createDeferred<ArtifactCollaboratorBatchResponse>();
    renderBranchesCommentsSurface({
      dataSource: createHttpBranchesDataSource({
        get: vi.fn().mockReturnValue(batch.promise),
      }),
      rows: [ROW],
    });

    expect(branchCommentsCellState(ROW.branchName)).toEqual({
      loading: true,
      unavailable: false,
    });

    const [entry] = unavailableArtifactCollaboratorBatchResponse(
      CollaboratorArtifactType.Branch,
      [ROW.id]
    ).results;
    batch.resolve({ results: [{ ...entry, commentCount: 3 }] });

    expect(
      await findBranchCommentsLabel(
        ROW.branchName,
        BRANCH_COMMENTS_LABEL.count(3)
      )
    ).not.toBeNull();
    expect(branchCommentsCellState(ROW.branchName).loading).toBe(false);
  });

  it("renders the loading state, then unavailable when the request fails", async () => {
    const gate = createDeferred<void>();
    renderBranchesCommentsSurface({
      dataSource: createHttpBranchesDataSource({
        get: vi.fn().mockImplementation(async () => {
          await gate.promise;
          throw new Error("collaborators read failed");
        }),
      }),
      rows: [ROW],
    });

    expect(branchCommentsCellState(ROW.branchName)).toEqual({
      loading: true,
      unavailable: false,
    });

    gate.resolve();

    expect(
      await findBranchCommentsLabel(
        ROW.branchName,
        BRANCH_COMMENTS_LABEL.unavailable
      )
    ).not.toBeNull();
    expect(branchCommentsCellState(ROW.branchName).loading).toBe(false);
  });

  it("keeps a settled unavailable cell unavailable while it refetches", async () => {
    const refetch = createDeferred<ArtifactCollaboratorBatchResponse>();
    const get = vi
      .fn()
      .mockResolvedValueOnce({ results: [] })
      .mockReturnValueOnce(refetch.promise);
    const queryClient = renderBranchesCommentsSurface({
      dataSource: createHttpBranchesDataSource({ get }),
      rows: [ROW],
    });
    expect(
      await findBranchCommentsLabel(
        ROW.branchName,
        BRANCH_COMMENTS_LABEL.unavailable
      )
    ).not.toBeNull();

    await act(() => {
      queryClient.invalidateQueries();
    });
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    await act(() => flushQueryNotifications());

    expect(branchCommentsCellState(ROW.branchName)).toEqual({
      loading: false,
      unavailable: true,
    });
  });
});

function flushQueryNotifications(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
