import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { createTestQueryClient } from "@repo/app/shared/test-utils";
import { DATE_PICKER_CLEAR_LABEL } from "@repo/design-system/components/ui/date-picker-popover";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeProject } from "../../../shared/test-fixtures/project";
import { PROJECT_STATUS_LABELS } from "../../lib/project-constants";
import { PROJECT_SUMMARY_COLUMN_LABELS } from "../../lib/project-summary-columns";
import { ProjectIndexPage } from "../project-index-page";

const mocks = vi.hoisted(() => ({
  server: new Map<string, ProjectWithDetails>(),
  put: vi.fn(),
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({
    delete: vi.fn(),
    get: (path: string) =>
      Promise.resolve(
        path.startsWith("/projects?") ? [...mocks.server.values()] : []
      ),
    post: vi.fn(),
    put: mocks.put,
  }),
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: () => true,
  useFeatureFlagEnabledOptional: () => true,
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
vi.mock("../../../shared/hooks/use-view-state-key", () => ({
  useViewStateKey: () => null,
}));
vi.mock("../../../teams/hooks/use-teams", () => ({
  useTeam: () => ({
    data: { id: "team-1", name: "Team One" },
    error: null,
    isLoading: false,
  }),
}));
vi.mock("../create-project-modal", () => ({ CreateProjectModal: () => null }));

const UI_TEST_TIMEOUT_MS = 30_000;
const APOLLO = makeProject({
  id: "project-apollo",
  name: "Apollo",
  status: ProjectStatus.NotStarted,
});
const BOREALIS = makeProject({
  id: "project-borealis",
  name: "Borealis",
  status: ProjectStatus.InProgress,
});

beforeEach(() => {
  localStorage.clear();
  mocks.server = new Map([
    [APOLLO.id, { ...APOLLO }],
    [BOREALIS.id, { ...BOREALIS }],
  ]);
  mocks.put.mockReset();
  mocks.put.mockImplementation(
    (path: string, body: Partial<ProjectWithDetails>) => {
      const id = path.split("/").at(-1) ?? "";
      const current = mocks.server.get(id);
      if (!current) {
        return Promise.reject(new Error(`no project ${id}`));
      }
      const next = { ...current, ...body };
      mocks.server.set(id, next);
      return Promise.resolve(next);
    }
  );
});

function renderPage() {
  const nav = createMemoryNavigation({ orgSlug: "test-org" });
  return render(
    <NavigationProvider adapter={nav.adapter}>
      <QueryClientProvider client={createTestQueryClient()}>
        <ProjectIndexPage renderHeader={() => null} teamId="team-1" />
      </QueryClientProvider>
    </NavigationProvider>
  );
}

async function projectRow(name: string): Promise<HTMLElement> {
  const label = await screen.findByText(name);
  const row = label.closest<HTMLElement>("[data-grid-row]");
  if (!row) {
    throw new Error(`no grid row for ${name}`);
  }
  return row;
}

describe("Projects Status column (ISS-13814)", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  it("renders each project's persisted status", async () => {
    renderPage();

    expect(
      within(await projectRow("Apollo")).getByText(
        PROJECT_STATUS_LABELS[ProjectStatus.NotStarted]
      )
    ).toBeInTheDocument();
    expect(
      within(await projectRow("Borealis")).getByText(
        PROJECT_STATUS_LABELS[ProjectStatus.InProgress]
      )
    ).toBeInTheDocument();
  });

  it("shows the persisted status after a bulk Change Status", async () => {
    const user = userEvent.setup();
    renderPage();
    const completed = PROJECT_STATUS_LABELS[ProjectStatus.Completed];
    for (const name of ["Apollo", "Borealis"]) {
      expect(within(await projectRow(name)).queryByText(completed)).toBeNull();
    }

    fireEvent.click(await projectRow("Apollo"), { metaKey: true });
    fireEvent.click(await projectRow("Borealis"), { metaKey: true });
    await user.click(
      await screen.findByRole("button", { name: "Change Status" })
    );
    await user.click(await screen.findByRole("button", { name: completed }));

    await vi.waitFor(() => expect(mocks.put).toHaveBeenCalledTimes(2));
    for (const project of [APOLLO, BOREALIS]) {
      expect(mocks.put).toHaveBeenCalledWith(`/projects/${project.id}`, {
        status: ProjectStatus.Completed,
      });
    }
    for (const name of ["Apollo", "Borealis"]) {
      await vi.waitFor(async () =>
        expect(
          within(await projectRow(name)).getByText(completed)
        ).toBeInTheDocument()
      );
    }
  });
});

describe("Projects Due Date clear (ISS-14420)", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  it("sends an explicit null for Clear date and renders the cleared cell after the refetch", async () => {
    const user = userEvent.setup();
    const dueDate = PROJECT_SUMMARY_COLUMN_LABELS.dueDate;
    mocks.server.set(APOLLO.id, {
      ...APOLLO,
      targetDate: new Date("2026-11-24T12:00:00Z"),
    });
    renderPage();

    const row = await projectRow("Apollo");
    const trigger = within(row).getByRole("button", {
      name: new RegExp(`^${dueDate}: `),
    });
    await user.click(trigger);
    await user.click(
      await screen.findByRole("button", { name: DATE_PICKER_CLEAR_LABEL })
    );

    await vi.waitFor(() =>
      expect(mocks.put).toHaveBeenCalledWith(`/projects/${APOLLO.id}`, {
        targetDate: null,
      })
    );
    await vi.waitFor(async () =>
      expect(
        within(await projectRow("Apollo")).getByRole("button", {
          name: dueDate,
        })
      ).toBeInTheDocument()
    );
  });
});
