import type { ProjectWithDetails } from "@repo/api/src/types/project";
import { ProjectStatus } from "@repo/api/src/types/project";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectsPortableSurface } from "../components/projects-portable-surface";

const ARCHIVE_ITEM = /Archive project/;
const UNARCHIVE_ITEM = /Unarchive project/;
const DELETE_ITEM = /Delete project/;
const DELETE_CONFIRM = /^Delete$/;
const FAVORITE_ITEM = /Add to Favorites/;
const HIGH_PRIORITY_ITEM = /^High$/;
const TARGET_DAY_BUTTON = /September 17th, 2026/;
const CREATE_PROJECT = "Create Project";

const toggleFavoriteMock = vi.fn();

const ORGANIZATION_USER = {
  avatarUrl: null,
  email: "ada@example.com",
  firstName: "Ada",
  id: "user-1",
  lastName: "Lovelace",
};

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => ({ data: [ORGANIZATION_USER] }),
}));

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", MockResizeObserver);

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => "/acme/teams/team-1/projects",
}));
vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () => new URLSearchParams(),
}));

vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useIsFavorite: () => false,
  useToggleFavorite: () => ({ mutate: toggleFavoriteMock, isPending: false }),
}));

const PROJECT: ProjectWithDetails = {
  id: "project-1",
  name: "Apollo",
  slug: "PRO-1",
  status: ProjectStatus.NotStarted,
  updatedAt: new Date("2026-09-01T00:00:00.000Z"),
} as unknown as ProjectWithDetails;

function renderSurface(overrides?: Partial<ProjectWithDetails>) {
  const onDelete = vi.fn().mockResolvedValue(true);
  const onUpdateStatus = vi.fn();
  const onUpdateAssignee = vi.fn();
  const onUpdatePriority = vi.fn();
  const onUpdateTargetDate = vi.fn();
  render(
    <ProjectsPortableSurface
      onCreateProject={vi.fn()}
      onDelete={onDelete}
      onUpdateAssignee={onUpdateAssignee}
      onUpdatePriority={onUpdatePriority}
      onUpdateStatus={onUpdateStatus}
      onUpdateTargetDate={onUpdateTargetDate}
      orgSlug="acme"
      projects={[{ ...PROJECT, ...overrides }]}
      teamId="team-1"
    />
  );
  return {
    onDelete,
    onUpdateAssignee,
    onUpdatePriority,
    onUpdateStatus,
    onUpdateTargetDate,
  };
}

function openRowMenu() {
  fireEvent.contextMenu(screen.getByText("Apollo"));
}

function cellControl(columnId: string): HTMLElement {
  const row = screen.getByText("Apollo").closest('[role="row"]');
  if (!row) {
    throw new Error("the project row did not render");
  }
  const cell = row.querySelector(`[data-column-id="${columnId}"]`);
  if (!(cell instanceof HTMLElement)) {
    throw new Error(`the ${columnId} cell did not render`);
  }
  return within(cell).getByRole("button");
}

describe("ProjectsPortableSurface keeps the row's project management actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("draws no heading band: the host's shell header owns the page h1 (ISS-14411)", () => {
    renderSurface();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });

  it("keeps favorites and archive reachable after switching to Board", async () => {
    const { onUpdateStatus } = renderSurface();
    await userEvent.click(
      screen.getAllByRole("radio", { name: "Board view" })[0]
    );
    await userEvent.click(screen.getByRole("button", { name: "Open menu" }));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: FAVORITE_ITEM })
    );
    expect(toggleFavoriteMock).toHaveBeenCalledWith({
      projectId: "project-1",
      isFavorite: false,
    });
    await userEvent.click(screen.getByRole("button", { name: "Open menu" }));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: ARCHIVE_ITEM })
    );
    expect(onUpdateStatus).toHaveBeenCalledWith(
      "project-1",
      ProjectStatus.Archived,
      ProjectStatus.NotStarted
    );
  });

  it("archives through the host's status handler", async () => {
    const { onUpdateStatus } = renderSurface();
    openRowMenu();
    await userEvent.click(
      await screen.findByRole("menuitem", { name: ARCHIVE_ITEM })
    );
    expect(onUpdateStatus).toHaveBeenCalledWith(
      "project-1",
      ProjectStatus.Archived,
      ProjectStatus.NotStarted
    );
  });

  it("offers Unarchive on an archived project", async () => {
    const { onUpdateStatus } = renderSurface({
      status: ProjectStatus.Archived,
    });
    openRowMenu();
    await userEvent.click(
      await screen.findByRole("menuitem", { name: UNARCHIVE_ITEM })
    );
    expect(onUpdateStatus).toHaveBeenCalledWith(
      "project-1",
      ProjectStatus.NotStarted,
      ProjectStatus.Archived
    );
  });

  it("routes Delete through the confirmation dialog to the host handler", async () => {
    const { onDelete } = renderSurface();
    openRowMenu();
    await userEvent.click(
      await screen.findByRole("menuitem", { name: DELETE_ITEM })
    );
    expect(onDelete).not.toHaveBeenCalled();
    await userEvent.click(
      await screen.findByRole("button", { name: DELETE_CONFIRM })
    );
    expect(onDelete).toHaveBeenCalledWith("project-1");
  });

  it("favorites through the shared mutation", async () => {
    renderSurface();
    openRowMenu();
    await userEvent.click(
      await screen.findByRole("menuitem", { name: FAVORITE_ITEM })
    );
    expect(toggleFavoriteMock).toHaveBeenCalledWith({
      projectId: "project-1",
      isFavorite: false,
    });
  });

  it("writes a priority through the host's mutation", async () => {
    const { onUpdatePriority } = renderSurface();
    await userEvent.click(cellControl("priority"));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: HIGH_PRIORITY_ITEM })
    );
    expect(onUpdatePriority).toHaveBeenCalledWith("project-1", "HIGH");
  });

  it("writes an owner through the host's mutation", async () => {
    const { onUpdateAssignee } = renderSurface();
    await userEvent.click(cellControl("owner"));
    await userEvent.click(await screen.findByText("Ada Lovelace"));
    expect(onUpdateAssignee).toHaveBeenCalledWith("project-1", "user-1");
  });

  it("writes a target date through the host's mutation", async () => {
    const { onUpdateTargetDate } = renderSurface({
      targetDate: new Date("2026-09-10T00:00:00.000Z"),
    } as Partial<ProjectWithDetails>);
    await userEvent.click(cellControl("dueDate"));
    await userEvent.click(
      await screen.findByRole("button", { name: TARGET_DAY_BUTTON })
    );
    expect(onUpdateTargetDate).toHaveBeenCalledWith(
      "project-1",
      expect.any(Date)
    );
  });

  it("renders the row rather than crashing when the record has no updatedAt", () => {
    renderSurface({ updatedAt: undefined as unknown as Date });
    expect(screen.getByText("Apollo")).toBeInTheDocument();
    expect(screen.getByText("Unknown")).toBeInTheDocument();
  });
});

describe("ProjectsPortableSurface archived mode (ISS-13096)", () => {
  function renderEmptySurface(archived: boolean) {
    render(
      <ProjectsPortableSurface
        archived={archived}
        onCreateProject={vi.fn()}
        onDelete={vi.fn().mockResolvedValue(true)}
        onUpdateAssignee={vi.fn()}
        onUpdatePriority={vi.fn()}
        onUpdateStatus={vi.fn()}
        onUpdateTargetDate={vi.fn()}
        orgSlug="acme"
        projects={[]}
        teamId="team-1"
      />
    );
  }

  it("offers no Create Project on the archived list", () => {
    renderEmptySurface(true);

    expect(screen.queryByRole("button", { name: CREATE_PROJECT })).toBeNull();
  });

  it("keeps Create Project on the active list", () => {
    renderEmptySurface(false);

    expect(
      screen.getByRole("button", { name: CREATE_PROJECT })
    ).toBeInTheDocument();
  });
});
