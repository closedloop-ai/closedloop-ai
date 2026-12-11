// @vitest-environment jsdom

import {
  ProjectArtifactPlacementPosition,
  type ProjectArtifactPlacementResponse,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import { projectTreeKeys } from "@repo/app/projects/hooks/project-tree-keys";
import { useArtifactPlacement } from "@repo/app/projects/hooks/use-artifact-placement";
import { makeQueryClient } from "@repo/app/shared/query/query-client";
import { createWrapperWithClient } from "@repo/app/shared/test-utils";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiClient, toastError, toastSuccess } = vi.hoisted(() => ({
  apiClient: { get: vi.fn(), post: vi.fn() },
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("@repo/app/shared/api/use-api-client-optional", () => ({
  useApiClientOptional: () => apiClient,
}));
vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

const PROJECT_ID = "00000000-0000-4000-8000-000000000010";
const SOURCE_ID = "00000000-0000-4000-8000-000000000011";
const TARGET_ID = "00000000-0000-4000-8000-000000000012";

const intent = {
  sourceArtifactIds: [SOURCE_ID],
  destinationProjectId: PROJECT_ID,
  position: ProjectArtifactPlacementPosition.Before,
  targetArtifactId: TARGET_ID,
  source: ProjectArtifactPlacementSource.Pointer,
};

function response(
  overrides: Partial<ProjectArtifactPlacementResponse>
): ProjectArtifactPlacementResponse {
  return {
    placed: true,
    transactionId: "00000000-0000-4000-8000-000000000030",
    affectedArtifactIds: [SOURCE_ID],
    affectedProjectIds: [PROJECT_ID],
    projectVersions: { [PROJECT_ID]: "v2" },
    placement: intent,
    replayed: false,
    undoAvailable: true,
    ...overrides,
  };
}

async function moveWith(result: ProjectArtifactPlacementResponse) {
  apiClient.post.mockResolvedValueOnce(result);
  const queryClient = makeQueryClient({ gcTime: Number.POSITIVE_INFINITY });
  queryClient.setQueryData(projectTreeKeys.detail(PROJECT_ID), {
    nodes: [],
    externalParents: [],
    projectVersion: "v1",
  });
  const hook = renderHook(() => useArtifactPlacement(PROJECT_ID), {
    wrapper: createWrapperWithClient(queryClient),
  });
  act(() => hook.result.current.mutate(intent));
  await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
  return toastSuccess.mock.calls[0];
}

describe("AC-6: the placement toast names the descendants a move carried (ISS-14150)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiClient.get.mockResolvedValue({
      projectId: PROJECT_ID,
      projectVersion: "v1",
    });
  });

  it("AC-6: a move with two descendants says so, with Undo", async () => {
    const [message, options] = await moveWith(response({ descendantCount: 2 }));
    expect(message).toBe("Moved with 2 descendants");
    expect(options?.action?.label).toBe("Undo");
  });

  it("AC-6: one descendant reads singular", async () => {
    const [message] = await moveWith(response({ descendantCount: 1 }));
    expect(message).toBe("Moved with 1 descendant");
  });

  it("AC-6: a move with no descendants says Moved", async () => {
    const [message, options] = await moveWith(response({ descendantCount: 0 }));
    expect(message).toBe("Moved");
    expect(options?.action?.label).toBe("Undo");
  });

  it("AC-6: an older response without the count says Moved", async () => {
    const [message] = await moveWith(response({}));
    expect(message).toBe("Moved");
  });

  it("AC-6: a move with descendants and no Undo offers no action", async () => {
    const [message, options] = await moveWith(
      response({ descendantCount: 3, undoAvailable: false })
    );
    expect(message).toBe("Moved with 3 descendants");
    expect(options).toBeUndefined();
  });
});
