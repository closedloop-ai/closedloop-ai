import { priorityLabel } from "@closedloop-ai/design-system/lib/priority-order";
import { Priority } from "@repo/api/src/types/common";
import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { ProjectFilterRouteParam } from "@repo/app/projects/lib/project-filter-state";
import { NavigationProvider } from "@repo/navigation/provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeHashHost } from "../../../navigation/__tests__/hash-host-fixture";
import { createDesktopNavigation } from "../../../navigation/desktop-adapter";
import { ProjectContextView } from "../project-context-view";

const PROJECTS_HASH = "#/teams/team-1/projects";
const UI_TEST_TIMEOUT_MS = 30_000;
const HIGH_CHIP = `Priority: ${priorityLabel(Priority.High)}`;
const UPDATED_AT = new Date("2026-09-01T00:00:00.000Z");

const PROJECTS = [
  project("project-1", "Apollo", Priority.High),
  project("project-2", "Borealis", Priority.Low),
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
  useViewStateKey: (baseKey: string) => `${baseKey}:id:user-1:org-1`,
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

function mount(hash: string) {
  const host = createFakeHashHost(hash);
  const navigation = createDesktopNavigation(host);
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <NavigationProvider adapter={navigation.adapter}>
        <ProjectContextView archived={false} teamId="team-1" />
      </NavigationProvider>
    </QueryClientProvider>
  );
  return {
    host,
    reload: () => {
      view.unmount();
      navigation.dispose();
    },
  };
}

function hashPriorities(hash: string): string[] {
  const query = hash.split("?")[1] ?? "";
  return new URLSearchParams(query).getAll(ProjectFilterRouteParam.Priorities);
}

async function filterToHighPriority() {
  fireEvent.click(screen.getAllByRole("button", { name: "Filters" })[0]);
  fireEvent.pointerDown(
    await screen.findByRole("button", { name: "Add filter" }),
    {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    }
  );
  fireEvent.click(await screen.findByRole("menuitem", { name: "Priority" }));
  fireEvent.click(
    await screen.findByRole("menuitem", { name: priorityLabel(Priority.High) })
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe("Desktop Projects live filters (ISS-13982)", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  it("keeps an applied filter in the hash and restores it after a renderer reload", async () => {
    const first = mount(PROJECTS_HASH);
    await filterToHighPriority();
    expect(await screen.findByText(HIGH_CHIP)).toBeTruthy();
    const reloadedHash = first.host.getHash();
    expect(hashPriorities(reloadedHash)).toEqual([Priority.High]);

    first.reload();
    localStorage.clear();
    mount(reloadedHash);
    expect(await screen.findByText(HIGH_CHIP)).toBeTruthy();
    expect(screen.queryByText("Borealis")).toBeNull();
  });

  it("restores the filter from storage when the reload lands on the bare route", async () => {
    const first = mount(PROJECTS_HASH);
    await filterToHighPriority();
    expect(await screen.findByText(HIGH_CHIP)).toBeTruthy();

    first.reload();
    mount(PROJECTS_HASH);
    expect(await screen.findByText(HIGH_CHIP)).toBeTruthy();
    expect(screen.queryByText("Borealis")).toBeNull();
  });
});

function project(
  id: string,
  name: string,
  priority: Priority
): ProjectWithDetails {
  return {
    id,
    name,
    priority,
    slug: null,
    status: ProjectStatus.InProgress,
    updatedAt: UPDATED_AT,
  } as ProjectWithDetails;
}
