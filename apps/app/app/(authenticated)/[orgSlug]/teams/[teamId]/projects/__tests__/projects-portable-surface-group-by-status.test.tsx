import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { PROJECT_STATUS_LABELS } from "@repo/app/projects/lib/project-constants";
import { PROJECT_SUMMARY_STATUS_GROUP_FIELD } from "@repo/app/projects/lib/project-summary-columns";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectsPortableSurface } from "../components/projects-portable-surface";

const GROUP_TRIGGER = { name: "Group" } as const;
const PRIMARY_GROUPING_FIELD = { name: "Primary grouping field" } as const;
const UI_TEST_TIMEOUT_MS = 30_000;

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => ({ data: [] }),
}));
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
  useToggleFavorite: () => ({ mutate: vi.fn(), isPending: false }),
}));

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const UPDATED_AT = new Date("2026-09-01T00:00:00.000Z");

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

const PROJECTS = [
  project("project-1", "Apollo", ProjectStatus.NotStarted),
  project("project-2", "Borealis", ProjectStatus.Completed),
];

function renderSurface() {
  const onUpdateStatus = vi.fn();
  render(
    <ProjectsPortableSurface
      onCreateProject={vi.fn()}
      onDelete={vi.fn().mockResolvedValue(true)}
      onUpdateAssignee={vi.fn()}
      onUpdatePriority={vi.fn()}
      onUpdateStatus={onUpdateStatus}
      onUpdateTargetDate={vi.fn()}
      orgSlug="acme"
      projects={PROJECTS}
      teamId="team-1"
    />
  );
  return { onUpdateStatus };
}

async function openPrimaryGroupingField() {
  fireEvent.click(screen.getAllByRole("button", GROUP_TRIGGER)[0]);
  fireEvent.click(await screen.findByRole("combobox", PRIMARY_GROUPING_FIELD));
}

async function groupByStatus() {
  await openPrimaryGroupingField();
  fireEvent.click(
    await screen.findByRole("option", {
      name: PROJECT_SUMMARY_STATUS_GROUP_FIELD.label,
    })
  );
}

describe("web Projects grouping by Status (ISS-13950)", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("offers Status in the Groups options", async () => {
    renderSurface();
    await openPrimaryGroupingField();
    expect(
      await screen.findByRole("option", {
        name: PROJECT_SUMMARY_STATUS_GROUP_FIELD.label,
      })
    ).toBeInTheDocument();
  });

  it("bands the list by project status", async () => {
    renderSurface();
    await groupByStatus();
    const bandLabels = screen
      .getAllByRole("button")
      .map((button) => button.textContent ?? "");
    expect(bandLabels).toEqual(
      expect.arrayContaining([
        `${PROJECT_STATUS_LABELS[ProjectStatus.NotStarted]}1`,
        `${PROJECT_STATUS_LABELS[ProjectStatus.Completed]}1`,
      ])
    );
  });

  it("writes a board drop between status lanes through the status handler", async () => {
    const { onUpdateStatus } = renderSurface();
    await groupByStatus();
    fireEvent.click(screen.getAllByRole("radio", { name: "Board view" })[0]);
    const cell = document.querySelector<HTMLElement>(
      `[data-project-board-cell="${ProjectStatus.Completed}/all"]`
    );
    if (!cell) {
      throw new Error("the Completed lane did not render");
    }
    fireEvent.drop(cell, { dataTransfer: { getData: () => "project-1" } });
    expect(onUpdateStatus).toHaveBeenCalledExactlyOnceWith(
      "project-1",
      ProjectStatus.Completed,
      ProjectStatus.NotStarted
    );
  });
});
