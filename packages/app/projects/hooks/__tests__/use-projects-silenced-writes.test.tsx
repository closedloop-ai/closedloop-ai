import { ProjectStatus } from "@repo/api/src/types/project";
import { makeQueryClient } from "@repo/app/shared/query/query-client";
import { createWrapperWithClient } from "@repo/app/shared/test-utils";
import { toast } from "@repo/design-system/components/ui/sonner";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  useFavoriteProject,
  useUpdateProjectAssignee,
  useUpdateProjectStatus,
} from "../use-projects";

const mockApiClient = {
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
};

vi.mock("../../../shared/api/use-api-client", () => ({
  useApiClient: () => mockApiClient,
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("silenced project writes", () => {
  it("keeps a failed status write silent", async () => {
    mockApiClient.put.mockRejectedValue(new Error("TEST ONLY: write failed"));
    const error = vi.spyOn(toast, "error").mockReturnValue("error");
    const { result } = renderHook(
      () => useUpdateProjectStatus({ suppressDefaultErrorToast: true }),
      { wrapper: createWrapperWithClient(makeQueryClient()) }
    );

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          projectId: "project-1",
          status: ProjectStatus.InProgress,
        })
      ).rejects.toThrow();
    });

    expect(error).not.toHaveBeenCalled();
  });

  it("keeps a failed owner write silent", async () => {
    mockApiClient.put.mockRejectedValue(new Error("TEST ONLY: write failed"));
    const error = vi.spyOn(toast, "error").mockReturnValue("error");
    const { result } = renderHook(
      () => useUpdateProjectAssignee({ suppressDefaultErrorToast: true }),
      { wrapper: createWrapperWithClient(makeQueryClient()) }
    );

    await act(async () => {
      await expect(
        result.current.mutateAsync({ projectId: "project-1", assigneeId: null })
      ).rejects.toThrow();
    });

    expect(error).not.toHaveBeenCalled();
  });

  it("keeps a failed favorite write silent", async () => {
    mockApiClient.post.mockRejectedValue(new Error("TEST ONLY: write failed"));
    const error = vi.spyOn(toast, "error").mockReturnValue("error");
    const { result } = renderHook(
      () => useFavoriteProject({ suppressDefaultErrorToast: true }),
      { wrapper: createWrapperWithClient(makeQueryClient()) }
    );

    await act(async () => {
      await expect(result.current.mutateAsync("project-1")).rejects.toThrow();
    });

    expect(error).not.toHaveBeenCalled();
  });

  it("still toasts a failed write for a caller that does not silence it", async () => {
    mockApiClient.put.mockRejectedValue(new Error("TEST ONLY: write failed"));
    const error = vi.spyOn(toast, "error").mockReturnValue("error");
    const { result } = renderHook(() => useUpdateProjectStatus(), {
      wrapper: createWrapperWithClient(makeQueryClient()),
    });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          projectId: "project-1",
          status: ProjectStatus.InProgress,
        })
      ).rejects.toThrow();
    });

    expect(error).toHaveBeenCalled();
  });
});
