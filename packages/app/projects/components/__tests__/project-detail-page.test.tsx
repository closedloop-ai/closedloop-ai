import { DocumentType } from "@repo/api/src/types/document";
import { ProjectStatus } from "@repo/api/src/types/project";
import { ProjectArtifactBoardSortDirection } from "@repo/api/src/types/project-artifact-board-page";
import { ProjectTreeCategory } from "@repo/api/src/types/project-tree";
import { ProjectTreeRootSort } from "@repo/api/src/types/project-tree-root-order";
import { projectTabLabel } from "@repo/app/projects/components/project-tabs-toggle";
import { TABLE_DATE_RANGE_TOGGLE_DEFAULT_LABEL } from "@repo/design-system/components/ui/table-toolbar-toggles-v2";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  PROJECT_TABS,
  projectDetailTabPersistKey,
  type projectDetailTabRememberedView,
} from "../../lib/project-detail-tab-remembered-view";

import {
  CUSTOM_HEADER_PATTERN,
  clickMenuItem,
  LIST_CATEGORY_PATTERN,
  makeProject,
  mocks,
  openMenu,
  PROJECT_ID,
  PROJECTS_HREF,
  projectPage,
  renderPage,
  setLoaded,
  setTab,
  TEAM_ID,
} from "./project-detail-page-test-fixtures";

describe("ProjectDetailPage loading and error states", () => {
  it("shows the loading status while a permalink redirect is pending", () => {
    mocks.permalinkRedirect = "/somewhere";
    renderPage();
    expect(screen.getByRole("status")).toHaveTextContent("Loading project");
    expect(screen.queryByRole("heading", { name: "Roadmap" })).toBeNull();
  });

  it("shows the loading status while the project loads", () => {
    mocks.project = { data: undefined, isLoading: true, error: null };
    renderPage();
    expect(screen.getByRole("status")).toBeVisible();
  });

  it("shows the loading status while the team loads", () => {
    mocks.team = { data: undefined, isLoading: true, error: null };
    renderPage();
    expect(screen.getByRole("status")).toBeVisible();
  });

  it("shows the project error message before any other text", () => {
    mocks.project = {
      data: undefined,
      isLoading: false,
      error: new Error("project exploded"),
    };
    mocks.team = {
      data: undefined,
      isLoading: false,
      error: new Error("team exploded"),
    };
    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("project exploded");
  });

  it("shows the team error when the project read has none", () => {
    mocks.team = {
      data: undefined,
      isLoading: false,
      error: new Error("team exploded"),
    };
    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("team exploded");
  });

  it("says the project is not found when nothing loaded and nothing errored", () => {
    mocks.project = { data: undefined, isLoading: false, error: null };
    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Project not found");
  });

  it("says the project is not found when only the team is missing", () => {
    mocks.team = { data: undefined, isLoading: false, error: null };
    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Project not found");
  });

  it("shows the error even while the project read carries stale data", () => {
    mocks.project = {
      data: makeProject(),
      isLoading: false,
      error: new Error("refetch failed"),
    };
    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("refetch failed");
    expect(screen.queryByRole("heading", { name: "Roadmap" })).toBeNull();
  });
});

describe("ProjectDetailPage wiring and header", () => {
  it("renders the default header with the team link and project name", () => {
    renderPage();
    expect(screen.getByRole("link", { name: "Team One" })).toHaveAttribute(
      "href",
      PROJECTS_HREF
    );
    expect(screen.getByRole("heading", { name: "Roadmap" })).toBeVisible();
  });

  it("hands header data and the action cluster to a custom header", () => {
    const received = vi.fn();
    renderPage((input) => {
      received({
        name: input.project.name,
        teamName: input.teamName,
        projectsHref: input.projectsHref,
      });
      return <div>custom header {input.actions}</div>;
    });
    expect(received).toHaveBeenCalledWith({
      name: "Roadmap",
      teamName: "Team One",
      projectsHref: PROJECTS_HREF,
    });
    expect(screen.getByText(CUSTOM_HEADER_PATTERN)).toBeVisible();
    expect(screen.getByRole("button", { name: "Actions" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Roadmap" })).toBeNull();
  });

  it("canonicalizes the permalink with the team ids, search and a team-scoped href builder", () => {
    mocks.search = "tab=issues";
    renderPage();
    const args = mocks.permalinkArgs.mock.calls.at(-1)?.[0];
    expect(args).toEqual(
      expect.objectContaining({
        orgSlug: null,
        requestedTeamId: TEAM_ID,
        projectId: PROJECT_ID,
        projectTeamIds: [TEAM_ID],
        search: "tab=issues",
      })
    );
    expect(args.projectHref("team-9", "project-9")).toBe(
      "/org-x/teams/team-9/projects/project-9"
    );
  });

  it("passes a null team id list to the canonicalizer while the project is unloaded", () => {
    mocks.project = { data: undefined, isLoading: false, error: null };
    renderPage();
    expect(mocks.permalinkArgs).toHaveBeenLastCalledWith(
      expect.objectContaining({ projectTeamIds: null })
    );
  });

  it("remembers the tab per project with the valid tabs, default and legacy alias", () => {
    renderPage();
    const call = mocks.tabConfig.mock.lastCall;
    if (!call) {
      throw new Error("ProjectDetailPage did not call useRememberedTab");
    }
    const { declaration, persistKey } = call[0] as {
      declaration: ReturnType<typeof projectDetailTabRememberedView>;
      persistKey: string;
    };
    expect(persistKey).toBe(projectDetailTabPersistKey(TEAM_ID, PROJECT_ID));
    expect(declaration.route).toBe(`/teams/${TEAM_ID}/projects/${PROJECT_ID}`);
    expect(declaration.defaults.tab).toBe("all");
    for (const tab of PROJECT_TABS) {
      expect(declaration.fields.tab.parse(tab)).toBe(tab);
    }
    expect(declaration.fields.tab.parse("roadmap")).toBeUndefined();
    expect(
      declaration.units?.tab?.url?.read(new URLSearchParams("tab=features"))
    ).toEqual({ tab: "issues" });
  });

  it("switches tabs from the artifact type toggle", () => {
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: "PRDs" }));
    expect(mocks.setActiveTab).toHaveBeenCalledWith("documents");
  });
});

describe("ProjectDetailPage header actions", () => {
  it("offers to add to favorites and toggles it", () => {
    renderPage();
    const button = screen.getByRole("button", { name: "Add to favorites" });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(mocks.toggleFavorite.mutate).toHaveBeenCalledWith({
      projectId: PROJECT_ID,
      isFavorite: false,
    });
  });

  it("offers to remove a favorite project", () => {
    mocks.favorite = true;
    renderPage();
    fireEvent.click(
      screen.getByRole("button", { name: "Remove from favorites" })
    );
    expect(mocks.toggleFavorite.mutate).toHaveBeenCalledWith({
      projectId: PROJECT_ID,
      isFavorite: true,
    });
  });

  it("disables the favorite toggle while it is pending", () => {
    mocks.toggleFavorite = { isPending: true, mutate: vi.fn() };
    renderPage();
    expect(
      screen.getByRole("button", { name: "Add to favorites" })
    ).toBeDisabled();
  });

  it("disables the favorite toggle for an archived project", () => {
    setLoaded(makeProject({ status: ProjectStatus.Archived }));
    renderPage();
    expect(
      screen.getByRole("button", { name: "Add to favorites" })
    ).toBeDisabled();
  });

  it("AC-22 opens the issue composer on its own project, fixed, from Add issue", () => {
    renderPage();
    expect(
      screen.queryByText(`issue composer ${PROJECT_ID} ${TEAM_ID} fixed:true`)
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add issue" }));
    expect(
      screen.getByText(`issue composer ${PROJECT_ID} ${TEAM_ID} fixed:true`)
    ).toBeVisible();
  });

  it("lists every tab as a radio item in the actions menu with the active one checked", () => {
    setTab("plans");
    renderPage();
    openMenu();
    const plans = screen.getByRole("menuitemradio", {
      name: projectTabLabel("plans"),
    });
    expect(plans).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByRole("menuitemradio", { name: projectTabLabel("all") })
    ).toHaveAttribute("aria-checked", "false");
    fireEvent.click(
      screen.getByRole("menuitemradio", { name: projectTabLabel("branches") })
    );
    expect(mocks.setActiveTab).toHaveBeenCalledWith("branches");
  });

  it("opens the rename dialog", () => {
    renderPage();
    clickMenuItem("Rename Project");
    expect(
      screen.getByText(`rename dialog Roadmap ${PROJECT_ID}`)
    ).toBeVisible();
  });

  it("opens the document modal for a PRD", () => {
    renderPage();
    clickMenuItem("Create PRD");
    expect(
      screen.getByText(
        `document modal ${DocumentType.Prd} ${PROJECT_ID} ${TEAM_ID}`
      )
    ).toBeVisible();
  });

  it("opens the document modal for an implementation plan", () => {
    renderPage();
    clickMenuItem("Create Implementation Plan");
    expect(
      screen.getByText(
        `document modal ${DocumentType.ImplementationPlan} ${PROJECT_ID} ${TEAM_ID}`
      )
    ).toBeVisible();
  });

  it("switches the document modal type between PRD and plan", () => {
    renderPage();
    clickMenuItem("Create Implementation Plan");
    clickMenuItem("Create PRD");
    expect(
      screen.getByText(
        `document modal ${DocumentType.Prd} ${PROJECT_ID} ${TEAM_ID}`
      )
    ).toBeVisible();
  });

  it("archives an active project and records the previous status", () => {
    renderPage();
    clickMenuItem("Archive Project");
    expect(mocks.status.handleUpdateStatus).toHaveBeenCalledWith(
      PROJECT_ID,
      ProjectStatus.Archived,
      ProjectStatus.InProgress
    );
  });

  it("unarchives an archived project back to Not Started", () => {
    setLoaded(makeProject({ status: ProjectStatus.Archived }));
    renderPage();
    clickMenuItem("Unarchive Project");
    expect(mocks.status.handleUpdateStatus).toHaveBeenCalledWith(
      PROJECT_ID,
      ProjectStatus.NotStarted,
      ProjectStatus.Archived
    );
  });

  it("disables the archive item while a status change is pending", () => {
    mocks.status = { isPending: true, handleUpdateStatus: vi.fn() };
    renderPage();
    openMenu();
    expect(
      screen.getByRole("menuitem", { name: "Archive Project" })
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("navigates to the projects list once archiving finishes", () => {
    renderPage();
    const options = mocks.statusOptions.mock.calls.at(-1)?.[0];
    options.onArchived();
    expect(mocks.navigate).toHaveBeenCalledWith(PROJECTS_HREF);
  });

  it("links to the archived projects of the team", () => {
    renderPage();
    openMenu();
    expect(
      screen.getByRole("menuitem", { name: "Archived Projects" })
    ).toHaveAttribute("href", `/org-x/teams/${TEAM_ID}/projects/archived`);
  });

  it("confirms deletion, deletes the project and returns to the list", async () => {
    mocks.remove = {
      isPending: false,
      mutateAsync: vi.fn().mockResolvedValue(undefined),
    };
    renderPage();
    clickMenuItem("Delete");
    expect(
      screen.getByText("delete Project Roadmap pending=false")
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));
    await waitFor(() => {
      expect(mocks.navigate).toHaveBeenCalledWith(PROJECTS_HREF);
    });
    expect(mocks.remove.mutateAsync).toHaveBeenCalledWith(PROJECT_ID);
  });

  it("does not navigate when the delete fails", async () => {
    mocks.remove = {
      isPending: false,
      mutateAsync: vi.fn().mockRejectedValue(new Error("nope")),
    };
    renderPage();
    clickMenuItem("Delete");
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));
    await waitFor(() => {
      expect(mocks.remove.mutateAsync).toHaveBeenCalledWith(PROJECT_ID);
    });
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("passes the pending delete state to the confirmation dialog", () => {
    mocks.remove = { isPending: true, mutateAsync: vi.fn() };
    renderPage();
    clickMenuItem("Delete");
    expect(
      screen.getByText("delete Project Roadmap pending=true")
    ).toBeVisible();
  });
});

describe("ProjectDetailPage overview tab", () => {
  it("shows the editable title, description and properties instead of the artifact list", () => {
    setTab("overview");
    renderPage();
    expect(screen.getByText("title:Roadmap")).toBeVisible();
    expect(screen.getByText("description:[Project description]")).toBeVisible();
    expect(screen.queryByText(LIST_CATEGORY_PATTERN)).toBeNull();
    expect(mocks.listProps).not.toHaveBeenCalled();
  });

  it("gives the description editor an empty string when the project has none", () => {
    setTab("overview");
    setLoaded(makeProject({ description: null }));
    renderPage();
    expect(screen.getByText("description:[]")).toBeVisible();
  });

  it("routes property edits to the project mutations", () => {
    setTab("overview");
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Overview assignee" }));
    expect(mocks.owner.mutate).toHaveBeenCalledWith({
      projectId: PROJECT_ID,
      assigneeId: "user-2",
    });
    fireEvent.click(screen.getByRole("button", { name: "Overview priority" }));
    expect(mocks.priority.mutate).toHaveBeenCalledWith({
      projectId: PROJECT_ID,
      priority: "HIGH",
    });
    fireEvent.click(screen.getByRole("button", { name: "Overview date" }));
    expect(mocks.dueDate.mutate).toHaveBeenCalledWith({
      projectId: PROJECT_ID,
      targetDate: new Date(2030, 0, 2),
    });
  });
});

describe("ProjectDetailPage artifact tree", () => {
  const lastListProps = () => mocks.listProps.mock.calls.at(-1)?.[0];

  it("ISS-14520: names this project page as the origin of the list's artifact links", () => {
    setTab("issues");
    renderPage();

    expect(lastListProps()?.navOrigin).toEqual({
      teamId: TEAM_ID,
      projectId: PROJECT_ID,
    });
  });

  it.each([{ category: "all" as const }, { category: "issues" as const }])(
    "AC-1 AC-4 mounts $category without a day filter",
    ({ category }) => {
      setTab(category);
      renderPage();

      expect(screen.getByText(`list category=${category}`)).toBeVisible();
      expect(lastListProps()).toEqual(expect.objectContaining({ category }));
      expect(mocks.treeOpts).toHaveBeenLastCalledWith(
        PROJECT_ID,
        expect.objectContaining({
          enabled: category === "issues",
        })
      );
      expect(mocks.hierarchyOpts).toHaveBeenLastCalledWith(PROJECT_ID, {
        enabled: category === "all",
      });
      expect(
        screen.queryByRole("radiogroup", {
          name: TABLE_DATE_RANGE_TOGGLE_DEFAULT_LABEL,
        })
      ).not.toBeInTheDocument();
    }
  );

  it("enables bounded typed reads only from the current restored tab and restarts when a sort returns", () => {
    mocks.continuousScroll = true;
    setTab("issues");
    const page = renderPage();
    expect(mocks.hierarchyOpts).toHaveBeenLastCalledWith(PROJECT_ID, {
      enabled: false,
    });
    const setScope = (direction: ProjectArtifactBoardSortDirection) =>
      act(() =>
        lastListProps().rootContinuation.onScopeChange({
          key: direction,
          layout: "list",
          tab: "issues",
          rootOrder: { by: ProjectTreeRootSort.Title, direction },
        })
      );

    setScope(ProjectArtifactBoardSortDirection.Asc);
    const options = () => mocks.hierarchyOpts.mock.calls.at(-1)?.[1];
    expect(options()).toMatchObject({
      enabled: true,
      filters: {
        category: ProjectTreeCategory.Features,
        limit: 25,
        rootOrder: {
          by: ProjectTreeRootSort.Title,
          direction: ProjectArtifactBoardSortDirection.Asc,
        },
      },
    });
    const ascending = options().scrollScope;
    setScope(ProjectArtifactBoardSortDirection.Desc);
    expect(options().filters.rootOrder.direction).toBe(
      ProjectArtifactBoardSortDirection.Desc
    );
    expect(options().scrollScope).not.toBe(ascending);
    setScope(ProjectArtifactBoardSortDirection.Asc);
    expect(options().scrollScope).not.toBe(ascending);

    setTab("plans");
    page.rerender(projectPage());
    expect(mocks.hierarchyOpts).toHaveBeenLastCalledWith(PROJECT_ID, {
      enabled: false,
    });
    expect(mocks.treeOpts).toHaveBeenLastCalledWith(
      PROJECT_ID,
      expect.objectContaining({ enabled: false })
    );
  });

  it("reports flat tree failure and loading state", () => {
    setTab("documents");
    mocks.tree = { ...mocks.tree, isLoadingError: true, isLoading: true };
    mocks.hierarchy = {
      ...mocks.hierarchy,
      isLoadingError: false,
      isLoading: false,
    };
    renderPage();
    expect(lastListProps()).toEqual(
      expect.objectContaining({ failed: true, loading: true })
    );
  });

  it("stays loading and reads neither tree until the remembered tab is ready", () => {
    mocks.tabReady = false;
    renderPage();
    expect(mocks.treeOpts).toHaveBeenLastCalledWith(
      PROJECT_ID,
      expect.objectContaining({ enabled: false })
    );
    expect(mocks.hierarchyOpts).toHaveBeenLastCalledWith(PROJECT_ID, {
      enabled: false,
    });
    expect(lastListProps()).toMatchObject({ loading: true });
  });

  it("reads the hierarchy root pages for the all tab", () => {
    mocks.hierarchy = {
      ...mocks.hierarchy,
      hasNextPage: true,
      isFetchingNextPage: true,
    };
    renderPage();
    expect(mocks.treeOpts).toHaveBeenLastCalledWith(
      PROJECT_ID,
      expect.objectContaining({ enabled: false })
    );
    expect(mocks.hierarchyOpts).toHaveBeenLastCalledWith(PROJECT_ID, {
      enabled: true,
    });
    expect(lastListProps()).toEqual(
      expect.objectContaining({
        tree: "hierarchy-tree",
        hasMoreRootPages: true,
        isLoadingMoreRootPages: true,
        loadMoreRootPages: mocks.hierarchy.loadMore,
      })
    );
  });

  it("does not report more root pages unless hasNextPage is exactly true", () => {
    mocks.hierarchy = { ...mocks.hierarchy, hasNextPage: undefined };
    renderPage();
    expect(lastListProps()).toEqual(
      expect.objectContaining({ hasMoreRootPages: false })
    );
  });

  it("reports hierarchy failure and loading from the hierarchy read", () => {
    mocks.hierarchy = {
      ...mocks.hierarchy,
      isLoadingError: true,
      isLoading: true,
    };
    mocks.tree = { ...mocks.tree, isLoadingError: false, isLoading: false };
    renderPage();
    expect(lastListProps()).toEqual(
      expect.objectContaining({ failed: true, loading: true })
    );
  });

  it("keeps the flat tree on screen when a background refetch fails", () => {
    setTab("documents");
    mocks.tree = { ...mocks.tree, isError: true, isLoadingError: false };
    renderPage();
    expect(lastListProps()).toEqual(
      expect.objectContaining({ tree: "flat-tree", failed: false })
    );
  });

  it("keeps the hierarchy tree on screen when a background refetch fails", () => {
    mocks.hierarchy = {
      ...mocks.hierarchy,
      isError: true,
      isLoadingError: false,
    };
    renderPage();
    expect(lastListProps()).toEqual(
      expect.objectContaining({ tree: "hierarchy-tree", failed: false })
    );
  });

  it("reports a failed next root page without failing the loaded hierarchy", () => {
    mocks.hierarchy = { ...mocks.hierarchy, isFetchNextPageError: true };
    renderPage();
    expect(lastListProps()).toEqual(
      expect.objectContaining({ failed: false, loadMoreRootPagesFailed: true })
    );
  });

  it("keeps the flat tree for a filtered tab", () => {
    setTab("documents");
    renderPage();
    expect(mocks.treeOpts).toHaveBeenLastCalledWith(
      PROJECT_ID,
      expect.objectContaining({ enabled: true })
    );
    expect(mocks.hierarchyOpts).toHaveBeenLastCalledWith(PROJECT_ID, {
      enabled: false,
    });
    expect(screen.getByText("list category=documents")).toBeVisible();
    expect(lastListProps()).toEqual(
      expect.objectContaining({
        tree: "flat-tree",
        hasMoreRootPages: false,
        isLoadingMoreRootPages: false,
      })
    );
  });

  it("ignores hierarchy paging state while the flat tree is in use", () => {
    setTab("documents");
    mocks.hierarchy = {
      ...mocks.hierarchy,
      hasNextPage: true,
      isFetchingNextPage: true,
      isFetchNextPageError: true,
    };
    renderPage();
    expect(lastListProps()).toEqual(
      expect.objectContaining({
        hasMoreRootPages: false,
        isLoadingMoreRootPages: false,
        loadMoreRootPagesFailed: false,
      })
    );
  });

  it("refreshes the flat tree and resolves to its data", async () => {
    setTab("documents");
    mocks.tree.refetch.mockResolvedValue({ data: "refreshed" });
    renderPage();
    const result = await lastListProps().onRefresh();
    expect(result).toBe("refreshed");
    expect(mocks.hierarchy.refetchMerged).not.toHaveBeenCalled();
  });

  it("refreshes the hierarchy through its merged refetch", async () => {
    mocks.hierarchy.refetchMerged.mockResolvedValue("merged");
    renderPage();
    const result = await lastListProps().onRefresh();
    expect(result).toBe("merged");
    expect(mocks.tree.refetch).not.toHaveBeenCalled();
  });

  it("retries only the tree that is in use", () => {
    setTab("documents");
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "List retry" }));
    expect(mocks.tree.refetch).toHaveBeenCalledTimes(1);
    expect(mocks.hierarchy.refetch).not.toHaveBeenCalled();
  });

  it("retries the hierarchy read", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "List retry" }));
    expect(mocks.hierarchy.refetch).toHaveBeenCalledTimes(1);
    expect(mocks.tree.refetch).not.toHaveBeenCalled();
  });

  it("AC-22 opens the issue composer on its own project when the list asks to create", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "List create" }));
    expect(
      screen.getByText(`issue composer ${PROJECT_ID} ${TEAM_ID} fixed:true`)
    ).toBeVisible();
  });
});
