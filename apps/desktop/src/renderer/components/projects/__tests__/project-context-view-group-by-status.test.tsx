import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { PROJECT_STATUS_LABELS } from "@repo/app/projects/lib/project-constants";
import { PROJECT_SUMMARY_STATUS_GROUP_FIELD } from "@repo/app/projects/lib/project-summary-columns";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ProjectContextView } from "../project-context-view";

const GROUP_TRIGGER = { name: "Group" } as const;
const PRIMARY_GROUPING_FIELD = { name: "Primary grouping field" } as const;
const UI_TEST_TIMEOUT_MS = 30_000;
const UPDATED_AT = new Date("2026-09-01T00:00:00.000Z");

const PROJECTS = [
  project("project-1", "Apollo", ProjectStatus.InProgress),
  project("project-2", "Borealis", ProjectStatus.Completed),
];

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabledOptional: () => false,
  useFeatureFlagGateOptional: () => ({
    enabled: false,
    isReady: true,
    isResolved: true,
  }),
}));
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => ({ data: [] }),
}));
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchUpdatePriority: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));
vi.mock("@repo/app/shared/hooks/use-view-state-key", () => ({
  useViewStateKey: () => null,
}));
vi.mock("@repo/app/teams/hooks/use-teams", () => ({
  useTeam: () => ({
    data: { id: "team-1", name: "Team" },
    error: null,
    isLoading: false,
  }),
}));
vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useCreateProject: () => ({ mutateAsync: vi.fn() }),
  useDeleteProject: () => ({ mutateAsync: vi.fn() }),
  useFavoriteProject: () => ({ mutateAsync: vi.fn() }),
  useFavoriteProjects: () => ({ data: [] }),
  useIsFavorite: () => false,
  useProjectStatusHandler: () => ({ handleUpdateStatus: vi.fn() }),
  useProjectsByTeam: () => ({ data: PROJECTS, error: null, isLoading: false }),
  useToggleFavorite: () => ({ isPending: false, mutate: vi.fn() }),
  useUnfavoriteProject: () => ({ mutateAsync: vi.fn() }),
  useUpdateProjectAssignee: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
  useUpdateProjectPriority: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
  useUpdateProjectStatus: () => ({ mutateAsync: vi.fn() }),
  useUpdateProjectTargetDate: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@repo/app/projects/components/create-project-modal", () => ({
  CreateProjectModal: () => null,
}));

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

async function openPrimaryGroupingField() {
  fireEvent.click((await screen.findAllByRole("button", GROUP_TRIGGER))[0]);
  fireEvent.click(await screen.findByRole("combobox", PRIMARY_GROUPING_FIELD));
}

describe("Desktop Projects grouping by Status (ISS-13950)", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  it("offers Status in the Groups options", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProjectContextView archived={false} teamId="team-1" />
      </QueryClientProvider>
    );
    await openPrimaryGroupingField();
    expect(
      await screen.findByRole("option", {
        name: PROJECT_SUMMARY_STATUS_GROUP_FIELD.label,
      })
    ).toBeTruthy();
  });

  it("bands the list by project status", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProjectContextView archived={false} teamId="team-1" />
      </QueryClientProvider>
    );
    await openPrimaryGroupingField();
    fireEvent.click(
      await screen.findByRole("option", {
        name: PROJECT_SUMMARY_STATUS_GROUP_FIELD.label,
      })
    );
    const bandLabels = screen
      .getAllByRole("button")
      .map((button) => button.textContent ?? "");
    expect(bandLabels).toEqual(
      expect.arrayContaining([
        `${PROJECT_STATUS_LABELS[ProjectStatus.InProgress]}1`,
        `${PROJECT_STATUS_LABELS[ProjectStatus.Completed]}1`,
      ])
    );
  });
});

function project(
  id: string,
  name: string,
  status: ProjectStatus
): ProjectWithDetails {
  return {
    id,
    name,
    slug: null,
    status,
    updatedAt: UPDATED_AT,
  } as ProjectWithDetails;
}
