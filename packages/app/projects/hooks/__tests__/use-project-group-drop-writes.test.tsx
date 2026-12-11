import { Priority } from "@repo/api/src/types/common";
import { ProjectStatus } from "@repo/api/src/types/project";
import { STATUS_UPDATED_TOAST } from "@repo/app/shared/lib/status-updated-toast";
import { makeQueryClient } from "@repo/app/shared/query/query-client";
import { createWrapperWithClient } from "@repo/app/shared/test-utils";
import { toast } from "@repo/design-system/components/ui/sonner";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeProjectSummaryRow } from "../../__tests__/project-summary-row-fixtures";
import { useProjectGroupDropWrites } from "../use-project-group-drop-writes";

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

const FAILING_IDS = new Set(["2", "3"]);
const projects = ["1", "2", "3"].map((id) =>
  makeProjectSummaryRow({
    id,
    name: `Project ${id}`,
    priority: Priority.High,
    status: ProjectStatus.NotStarted,
  })
);

function renderWrites() {
  return renderHook(() => useProjectGroupDropWrites(), {
    wrapper: createWrapperWithClient(makeQueryClient()),
  }).result.current;
}

function refuseTheFailingProjects() {
  mockApiClient.put.mockImplementation((path: string) =>
    FAILING_IDS.has(path.split("/").at(-1) ?? "")
      ? Promise.reject(new Error("TEST ONLY: write failed"))
      : Promise.resolve({ teams: [] })
  );
}

describe("useProjectGroupDropWrites", () => {
  it("writes every project, and reports two refused priority writes once", async () => {
    refuseTheFailingProjects();
    const error = vi.spyOn(toast, "error").mockReturnValue("error");
    const success = vi.spyOn(toast, "success").mockReturnValue("success");

    renderWrites()(
      projects.map((previousRow) => ({
        nextRow: { ...previousRow, priority: Priority.Low },
        previousRow,
      }))
    );

    await waitFor(() => expect(error).toHaveBeenCalledTimes(1));
    expect(mockApiClient.put).toHaveBeenCalledTimes(3);
    for (const project of projects) {
      expect(mockApiClient.put).toHaveBeenCalledWith(
        `/projects/${project.id}`,
        expect.objectContaining({ priority: Priority.Low })
      );
    }
    expect(success).not.toHaveBeenCalled();
  });

  it("confirms the statuses that landed once, beside the one failure report", async () => {
    refuseTheFailingProjects();
    const error = vi.spyOn(toast, "error").mockReturnValue("error");
    const success = vi.spyOn(toast, "success").mockReturnValue("success");

    renderWrites()(
      projects.map((previousRow) => ({
        nextRow: { ...previousRow, status: ProjectStatus.InProgress },
        previousRow,
      }))
    );

    await waitFor(() => expect(error).toHaveBeenCalledTimes(1));
    expect(success).toHaveBeenCalledExactlyOnceWith(STATUS_UPDATED_TOAST);
  });

  it("reports nothing and writes nothing for projects the drop leaves unchanged", async () => {
    const error = vi.spyOn(toast, "error").mockReturnValue("error");
    const success = vi.spyOn(toast, "success").mockReturnValue("success");

    renderWrites()(
      projects.map((previousRow) => ({ nextRow: previousRow, previousRow }))
    );

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mockApiClient.put).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
  });
});
