import {
  CollaboratorArtifactType,
  unavailableArtifactCollaboratorBatchResponse,
} from "@repo/api/src/types/artifact-collaborators";
import { BranchIdentityAvailability } from "@repo/api/src/types/branch-identity";
import { createWrapper } from "@repo/app/shared/test-utils";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useBranchShellCollaborators } from "../use-branch-shell-collaborators";

const held = vi.hoisted(() => ({
  source: { scope: "local" } as {
    scope: string;
    collaborators?: (ids: readonly string[]) => Promise<unknown>;
  },
}));
vi.mock("../../data-source/provider", () => ({
  useBranchesDataSource: () => held.source,
}));

function withSeam() {
  const collaborators = vi.fn();
  held.source = { scope: "local", collaborators };
  return collaborators;
}

describe("Branch collaborators read", () => {
  beforeEach(() => {
    held.source = { scope: "local" };
  });

  it("uses the active local adapter without a cloud read and never invents empty evidence", async () => {
    const collaborators = withSeam();
    collaborators.mockResolvedValue(
      unavailableArtifactCollaboratorBatchResponse(
        CollaboratorArtifactType.Branch,
        ["local-id"]
      )
    );
    const { result } = renderHook(
      () => useBranchShellCollaborators("local-id"),
      { wrapper: createWrapper() }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(collaborators).toHaveBeenCalledWith(["local-id"]);
    expect(result.current.collaborators.availability).toBe(
      BranchIdentityAvailability.Unavailable
    );
  });

  it("does not treat an unauthorized or omitted entry as confirmed empty", async () => {
    withSeam().mockResolvedValue({ results: [] });
    const { result } = renderHook(
      () => useBranchShellCollaborators("omitted-id"),
      { wrapper: createWrapper() }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.collaborators.availability).toBe(
      BranchIdentityAvailability.Unavailable
    );
  });

  it("degrades to unavailable when the source has no collaborators seam", async () => {
    expect(held.source.collaborators).toBeUndefined();
    const { result } = renderHook(
      () => useBranchShellCollaborators("no-seam"),
      { wrapper: createWrapper() }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.collaborators.availability).toBe(
      BranchIdentityAvailability.Unavailable
    );
  });
});
