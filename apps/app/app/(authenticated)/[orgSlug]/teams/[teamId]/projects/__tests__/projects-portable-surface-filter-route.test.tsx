import { Priority } from "@repo/api/src/types/common";
import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { ProjectFilterRouteParam } from "@repo/app/projects/lib/project-filter-state";
import { projectsViewStateKey } from "@repo/app/projects/lib/projects-remembered-view";
import { openFilterFields } from "@repo/app/shared/test-fixtures/toolbar-popover";
import { priorityLabel } from "@repo/design-system/lib/priority-order";
import {
  createMemoryNavigation,
  type MemoryNavigation,
} from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectsPortableSurface } from "../components/projects-portable-surface";

const UI_TEST_TIMEOUT_MS = 30_000;
const HIGH_CHIP = `Priority: ${priorityLabel(Priority.High)}`;

vi.unmock("@repo/navigation/use-navigation");
vi.unmock("@repo/navigation/use-path");
vi.unmock("@repo/navigation/use-route-params");
vi.unmock("@repo/navigation/use-org-path");
vi.unmock("@repo/navigation/use-search-params-value");
vi.unmock("@repo/navigation/link");

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => ({ data: [] }),
}));
vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useIsFavorite: () => false,
  useToggleFavorite: () => ({ mutate: vi.fn(), isPending: false }),
}));

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

function project(id: string, name: string, priority: Priority) {
  return {
    id,
    name,
    priority,
    slug: null,
    status: ProjectStatus.NotStarted,
    updatedAt: new Date("2026-09-01T00:00:00.000Z"),
  } as ProjectWithDetails;
}

const PROJECTS = [
  project("project-1", "Apollo", Priority.High),
  project("project-2", "Borealis", Priority.Low),
];

function mount(teamId = "team-1") {
  const navigation = createMemoryNavigation({
    initialPath: `/acme/teams/${teamId}/projects`,
  });
  const view = render(
    <NavigationProvider adapter={navigation.adapter}>
      <ProjectsPortableSurface
        onCreateProject={vi.fn()}
        onDelete={vi.fn().mockResolvedValue(true)}
        onUpdateAssignee={vi.fn()}
        onUpdatePriority={vi.fn()}
        onUpdateStatus={vi.fn()}
        onUpdateTargetDate={vi.fn()}
        orgSlug="acme"
        projects={PROJECTS}
        teamId={teamId}
      />
    </NavigationProvider>
  );
  return { navigation, view };
}

function routePriorities(navigation: MemoryNavigation): string[] {
  return new URL(
    navigation.getCurrentHref(),
    "http://localhost"
  ).searchParams.getAll(ProjectFilterRouteParam.Priorities);
}

function storedFor(teamId: string): string {
  const base = projectsViewStateKey(teamId, false);
  return Array.from({ length: localStorage.length }, (_, index) =>
    localStorage.key(index)
  )
    .filter((key): key is string => key?.startsWith(base) ?? false)
    .map((key) => localStorage.getItem(key) ?? "")
    .join("");
}

async function filterToHighPriority() {
  const user = userEvent.setup();
  await openFilterFields(user, "Filters");
  await user.click(await screen.findByRole("menuitem", { name: "Priority" }));
  await user.click(
    await screen.findByRole("menuitem", { name: priorityLabel(Priority.High) })
  );
  await user.keyboard("{Escape}{Escape}{Escape}");
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe("web Projects live filters (ISS-13982)", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  it("serializes the filter into the route and restores it on reload", async () => {
    const first = mount();
    await filterToHighPriority();
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();
    expect(routePriorities(first.navigation)).toEqual([Priority.High]);
    expect(storedFor("team-1")).toContain(Priority.High);

    first.view.unmount();
    mount();
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();
    expect(screen.queryByText("Borealis")).toBeNull();
  });

  it("does not restore one team's filter on another team's list", async () => {
    const first = mount();
    await filterToHighPriority();
    expect(await screen.findByText(HIGH_CHIP)).toBeInTheDocument();

    first.view.unmount();
    mount("team-2");
    expect(await screen.findByText("Borealis")).toBeInTheDocument();
    expect(screen.queryByText(HIGH_CHIP)).toBeNull();
  });
});
