// @vitest-environment jsdom

import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { ProjectArtifactListResult } from "@repo/app/projects/components/project-artifact-list-result";
import {
  PROJECT_ARTIFACT_LIST_RETRY_LABEL,
  PROJECT_LOADING_LABEL,
} from "@repo/app/projects/lib/project-artifact-list-copy";
import { useGenericArtifactListController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-controller";
import { GenericArtifactListView } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells";
import { PageUrlNavigation } from "@repo/app/shared/test-fixtures/page-url-navigation";
import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectLoadingAnnouncer } from "./project-loading-announcement";

vi.mock(
  "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells",
  () => ({
    GenericArtifactListView: vi.fn(() => (
      <div data-testid="project-artifact-list" />
    )),
  })
);
vi.mock("@repo/app/projects/components/project-artifact-list-board", () => ({
  ProjectArtifactListBoard: () => null,
}));
vi.mock("@repo/app/projects/components/project-artifact-list-layout", () => ({
  ProjectListLayout: ({ list }: { list: ReactNode }) => list,
}));

type ResultProps = ComponentProps<typeof ProjectArtifactListResult>;

const project: ProjectWithDetails = {
  id: "project",
  organizationId: "organization",
  name: "Project",
  description: null,
  priority: null,
  status: ProjectStatus.InProgress,
  assigneeId: null,
  createdById: "user",
  slug: "PRO-1",
  targetDate: null,
  codebaseSummary: null,
  lastIndexedAt: null,
  settings: {},
  sortOrder: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  completionPercentage: 0,
  teams: [],
};

const board = {
  customFieldColumns: [],
  editHandlers: {},
  project,
  teamId: "team",
} satisfies ResultProps["board"];

describe("Project Detail root continuation", () => {
  beforeEach(() => {
    vi.mocked(GenericArtifactListView).mockClear();
  });

  it("ISS-14409 keeps the toolbar, and with it the page's tabs, through a pending board read", () => {
    const renderSharedToolbar = vi.fn<
      NonNullable<ResultProps["host"]["renderSharedToolbar"]>
    >(() => <div data-testid="project-toolbar" />);
    const host: ResultProps["host"] = {
      renderSharedToolbar,
      renderTreeLead: () => null,
    };
    render(
      <ProjectArtifactListResult
        board={board}
        controller={
          {
            groupBy: "none",
            hierarchyView: { enabled: false },
            layout: "board",
            visibleColumnIds: new Set<string>(),
          } as ResultProps["controller"]
        }
        expansionLoader={null}
        host={host}
        loading={true}
      />
    );

    expect(screen.getByTestId("project-toolbar")).toBeInTheDocument();
    expect(screen.getByText(PROJECT_LOADING_LABEL)).toBeInTheDocument();
    expect(renderSharedToolbar).toHaveBeenCalledWith(
      expect.objectContaining({ layout: "board" })
    );
  });

  it("keeps its explicit Load more button beside the shared list", () => {
    const loadMoreRootPages = vi.fn();
    render(
      <ProjectArtifactListResult
        board={board}
        controller={
          {
            groupBy: "none",
            hierarchyView: { enabled: false },
            layout: "list",
          } as ResultProps["controller"]
        }
        expansionLoader={null}
        hasMoreRootPages={true}
        host={{} as ResultProps["host"]}
        isLoadingMoreRootPages={false}
        loading={false}
        loadMoreRootPages={loadMoreRootPages}
      />
    );

    expect(screen.getByTestId("project-artifact-list")).toBeVisible();
    const loadMore = screen.getByRole("button", { name: "Load more" });
    expect(loadMore).toBeEnabled();
    fireEvent.click(loadMore);
    expect(loadMoreRootPages).toHaveBeenCalledTimes(1);
  });

  it("ISS-13741 offers Retry beside the loaded list when the next root page fails", () => {
    const loadMoreRootPages = vi.fn();
    const props = {
      board,
      controller: {
        groupBy: "none",
        hierarchyView: { enabled: false },
        layout: "list",
      } as ResultProps["controller"],
      expansionLoader: null,
      hasMoreRootPages: true,
      host: {} as ResultProps["host"],
      loading: false,
      loadMoreRootPages,
      loadMoreRootPagesFailed: true,
    } satisfies ResultProps;
    const { rerender } = render(<ProjectArtifactListResult {...props} />);

    expect(screen.getByTestId("project-artifact-list")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: PROJECT_ARTIFACT_LIST_RETRY_LABEL })
    );
    expect(loadMoreRootPages).toHaveBeenCalledTimes(1);

    rerender(<ProjectArtifactListResult {...props} isLoadingMoreRootPages />);
    expect(screen.getByTestId("project-artifact-list")).toBeVisible();
    expect(screen.getByRole("button", { name: "Loading..." })).toBeDisabled();
  });

  it("hands the continuation to the shared list without a second Load more control", () => {
    const loadMore = vi.fn();
    const controller = renderHook(
      () =>
        useGenericArtifactListController({
          artifacts: [],
          onOpenArtifact: vi.fn(),
        }),
      { wrapper: PageUrlNavigation }
    );
    const pagedSource = {
      hasData: true,
      hasMore: true,
      isError: false,
      isFetching: false,
      isFetchingNextPage: false,
      isLoading: false,
      loadedVersion: 1,
      loadingLabel: PROJECT_LOADING_LABEL,
      loadMore,
      refetch: vi.fn(),
      queryIdentity: ["project", "issues"],
      restoreKey: null,
      rows: [],
      total: null,
      batchColumns: [],
    } satisfies NonNullable<ResultProps["host"]["pagedSource"]>;
    render(
      <ProjectArtifactListResult
        board={board}
        controller={controller.result.current}
        expansionLoader={null}
        hasMoreRootPages
        host={{ pagedSource, renderTreeLead: () => null }}
        loading={false}
        loadMoreRootPages={loadMore}
      />
    );
    expect(
      vi.mocked(GenericArtifactListView).mock.calls.at(-1)?.[0].host
        ?.pagedSource
    ).toBe(pagedSource);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("AC-8 AC-9 marks only the Project hierarchy total incomplete while another root page remains", () => {
    const props = {
      board,
      controller: {
        groupBy: "none",
        hierarchyView: { enabled: true },
        layout: "list",
        manualOrderingActive: false,
      } as ResultProps["controller"],
      expansionLoader: null,
      hasMoreRootPages: true,
      host: { renderTreeLead: () => null } as ResultProps["host"],
      loadMoreRootPages: vi.fn(),
      loading: false,
    } satisfies ResultProps;
    const { rerender } = render(<ProjectArtifactListResult {...props} />);

    expect(
      vi.mocked(GenericArtifactListView).mock.lastCall?.[0].host
    ).toMatchObject({
      hierarchyGrid: true,
      isHierarchyTotalPartial: true,
    });
    expect(screen.getByRole("button", { name: "Load more" })).toBeVisible();

    rerender(<ProjectArtifactListResult {...props} hasMoreRootPages={false} />);
    expect(
      vi.mocked(GenericArtifactListView).mock.lastCall?.[0].host
    ).toMatchObject({
      hierarchyGrid: true,
      isHierarchyTotalPartial: false,
    });
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("ISS-14138 keeps the shell mounted with loading rows under its columns while the tree is pending", () => {
    const props = {
      board,
      controller: {
        groupBy: "none",
        hierarchyView: { enabled: false },
        layout: "list",
        visibleColumnIds: new Set(["owner", "status"]),
      } as ResultProps["controller"],
      expansionLoader: null,
      host: {} as ResultProps["host"],
      loading: true,
    } satisfies ResultProps;
    const { rerender } = render(<ProjectArtifactListResult {...props} />);

    const list = screen.getByTestId("project-artifact-list");
    const loadingHost = vi.mocked(GenericArtifactListView).mock.lastCall?.[0]
      .host;
    expect(loadingHost).toMatchObject({
      loadingRowsLabel: PROJECT_LOADING_LABEL,
      loadingRowsSilent: false,
      pagination: null,
    });

    rerender(<ProjectArtifactListResult {...props} loading={false} />);
    expect(screen.getByTestId("project-artifact-list")).toBe(list);
    expect(
      vi.mocked(GenericArtifactListView).mock.lastCall?.[0].host
    ).not.toHaveProperty("appendLoading");

    rerender(
      <ProjectLoadingAnnouncer>
        <ProjectArtifactListResult {...props} />
      </ProjectLoadingAnnouncer>
    );
    expect(
      vi.mocked(GenericArtifactListView).mock.lastCall?.[0].host
    ).toMatchObject({ loadingRowsSilent: true });
    expect(screen.getByRole("status")).toHaveTextContent(PROJECT_LOADING_LABEL);
  });
});
