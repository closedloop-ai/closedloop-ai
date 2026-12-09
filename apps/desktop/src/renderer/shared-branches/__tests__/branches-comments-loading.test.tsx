import {
  type ArtifactCollaboratorBatchResponse,
  CollaboratorArtifactType,
  unavailableArtifactCollaboratorBatchResponse,
} from "@repo/api/src/types/artifact-collaborators";
import { createHttpBranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import { branchRow } from "@repo/app/branches/lib/__tests__/branch-row-fixture";
import {
  BRANCH_COMMENTS_LABEL,
  branchCommentsCellState,
  findBranchCommentsLabel,
  renderBranchesCommentsSurface,
} from "@repo/app/branches/test-fixtures/branches-comments-surface";
import { createDeferred } from "@repo/app/shared/test-fixtures/deferred";
import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalBranchesDataSource } from "../local-branches-data-source";

const ROW = branchRow({
  id: "55555555-5555-4555-8555-555555555552",
  branchName: "feat/desktop-comments",
});

afterEach(() => {
  cleanup();
});

describe("Desktop Branches Comments cells while the collaborator batch loads (ISS-15228)", () => {
  it("local-only source: renders the loading state, then unavailable", async () => {
    const local = createLocalBranchesDataSource({
      branchesApi: {
        list: vi.fn(),
        detail: vi.fn(),
        trace: vi.fn(),
        usage: vi.fn(),
        analytics: vi.fn(),
      },
    });
    const gate = createDeferred<void>();
    renderBranchesCommentsSurface({
      dataSource: {
        ...local,
        collaborators: async (ids) => {
          await gate.promise;
          return (await local.collaborators?.(ids)) ?? null;
        },
      },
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

  it("cloud source: renders the loading state, then the resolved count", async () => {
    const batch = createDeferred<ArtifactCollaboratorBatchResponse>();
    renderBranchesCommentsSurface({
      dataSource: createHttpBranchesDataSource(
        { get: vi.fn().mockReturnValue(batch.promise) },
        { canonicalListQuery: false }
      ),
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
    batch.resolve({ results: [{ ...entry, commentCount: 0 }] });

    expect(
      await findBranchCommentsLabel(ROW.branchName, BRANCH_COMMENTS_LABEL.zero)
    ).not.toBeNull();
    expect(branchCommentsCellState(ROW.branchName).loading).toBe(false);
  });
});
