import { Priority } from "@repo/api/src/types/common";
import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { BULK_PRIORITY_ACTION_ID } from "@repo/app/documents/components/table/bulk-priority-picker";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { PRIORITY_LABELS } from "@repo/app/shared/lib/priority-constants";
import type { TableBulkActionDescriptor } from "@repo/design-system/components/ui/table-bulk-actions";
import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createWrapper } from "../../../shared/test-utils";
import { ProjectIndexPage } from "../project-index-page";

const mocks = vi.hoisted(() => ({
  surface: vi.fn(),
  updatePriority: vi.fn(),
}));

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => path,
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabledOptional: () => true,
}));
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => ({ data: [] }),
}));
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchUpdatePriority: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));
vi.mock("../../../shared/hooks/use-view-state-key", () => ({
  useViewStateKey: (key: string) => key,
}));
vi.mock("../../../teams/hooks/use-teams", () => ({
  useTeam: () => ({
    data: { id: "team", name: "Team" },
    error: null,
    isLoading: false,
  }),
}));
vi.mock(
  "@repo/app/projects/hooks/use-projects-date-range",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/projects/hooks/use-projects-date-range")
    >()),
    useProjectsDateRange: () => ({
      dateRange: { range: DEFAULT_DATE_RANGE, setRange: vi.fn() },
      isReady: true,
    }),
  })
);

vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useCreateProject: () => ({ mutateAsync: vi.fn() }),
  useDeleteProject: () => ({ mutateAsync: vi.fn() }),
  useFavoriteProject: () => ({ mutateAsync: vi.fn() }),
  useFavoriteProjects: () => ({ data: [] }),
  useProjectStatusHandler: () => ({ handleUpdateStatus: vi.fn() }),
  useProjectsByTeam: () => ({
    data: [project()],
    error: null,
    isLoading: false,
  }),
  useUnfavoriteProject: () => ({ mutateAsync: vi.fn() }),
  useUpdateProjectAssignee: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
  useUpdateProjectPriority: () => ({
    mutate: vi.fn(),
    mutateAsync: mocks.updatePriority,
  }),
  useUpdateProjectStatus: () => ({ mutateAsync: vi.fn() }),
  useUpdateProjectTargetDate: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("../create-project-modal", () => ({ CreateProjectModal: () => null }));
vi.mock("../projects-portable-surface", () => ({
  ProjectsPortableSurface: (props: unknown) => {
    mocks.surface(props);
    return null;
  },
}));

type SurfaceProps = {
  bulkSelection: {
    actions: readonly TableBulkActionDescriptor[];
    onChange: (ids: ReadonlySet<string>) => void;
  };
};

describe("ProjectIndexPage bulk Change Priority (ISS-13815)", () => {
  it("hands the shared surface a Change Priority action that writes through the project mutation", async () => {
    mocks.updatePriority.mockResolvedValue(undefined);
    render(<ProjectIndexPage renderHeader={() => null} teamId="team" />, {
      wrapper: createWrapper(),
    });
    act(() => {
      lastSurfaceProps().bulkSelection.onChange(new Set([PROJECT_ID]));
    });
    const priority = lastSurfaceProps().bulkSelection.actions.find(
      (action) => action.id === BULK_PRIORITY_ACTION_ID
    );
    if (priority?.kind !== "picker") {
      throw new Error("Expected the Project priority picker");
    }
    const high = priority.options.find(
      (option) => option.label === PRIORITY_LABELS[Priority.High]
    );
    if (!high) {
      throw new Error("Expected a High option");
    }

    await act(async () => {
      await priority.onSelect([PROJECT_ID], high, {
        clear: vi.fn(),
        retain: vi.fn(),
      });
    });

    expect(mocks.updatePriority).toHaveBeenCalledWith({
      projectId: PROJECT_ID,
      priority: Priority.High,
    });
  });
});

function lastSurfaceProps(): SurfaceProps {
  return mocks.surface.mock.lastCall?.[0] as SurfaceProps;
}

function project(): ProjectWithDetails {
  const now = new Date("2026-10-21T00:00:00Z");
  return {
    assigneeId: null,
    codebaseSummary: null,
    completionPercentage: 0,
    createdAt: now,
    createdById: "33333333-3333-4333-8333-333333333333",
    description: null,
    id: PROJECT_ID,
    lastIndexedAt: null,
    name: "Apollo",
    organizationId: "44444444-4444-4444-8444-444444444444",
    priority: null,
    settings: {},
    slug: null,
    sortOrder: null,
    status: ProjectStatus.InProgress,
    targetDate: null,
    teams: [],
    updatedAt: now,
  };
}
