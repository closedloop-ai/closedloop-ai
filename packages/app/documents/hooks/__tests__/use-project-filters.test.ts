import { PROJECT_ARTIFACT_BOARD_UNASSIGNED_FILTER } from "@repo/api/src/types/project-artifact-board-page";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useProjectFilters } from "../use-project-filters";

vi.mock("@repo/app/tags/hooks/use-tags", () => ({
  useTags: () => ({ data: [] }),
}));
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => ({ data: [{ id: "user-1" }] }),
}));

describe("useProjectFilters", () => {
  it("keeps an Unassigned assignee filter once the org users load", () => {
    const { result } = renderHook(() =>
      useProjectFilters({ documents: [], filterCategory: "all" })
    );
    act(() =>
      result.current.toggleAssignee(PROJECT_ARTIFACT_BOARD_UNASSIGNED_FILTER)
    );
    expect(result.current.filters.assigneeIds).toEqual([
      PROJECT_ARTIFACT_BOARD_UNASSIGNED_FILTER,
    ]);
  });
});
