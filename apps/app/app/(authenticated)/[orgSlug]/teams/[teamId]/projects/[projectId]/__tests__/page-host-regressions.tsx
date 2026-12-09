import { ArtifactType } from "@repo/api/src/types/artifact";
import { screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

type Spy = ReturnType<typeof vi.fn>;

export function registerProjectDetailHierarchyHostTests({
  project,
  projectArtifactListPropsMock,
  renderPage,
  rememberedTabMock,
  useProjectTreeRootPagesMock,
  useProjectTreeWithDetailsMock,
}: {
  project: unknown;
  projectArtifactListPropsMock: Spy;
  renderPage: () => void;
  rememberedTabMock: Spy;
  useProjectTreeRootPagesMock: Spy;
  useProjectTreeWithDetailsMock: Spy;
}) {
  const hierarchyTree = {
    nodes: [],
    externalParents: [],
    projectVersion: "version-1",
  };
  const setHierarchyTree = () =>
    useProjectTreeRootPagesMock.mockReturnValue({
      data: hierarchyTree,
      hasNextPage: false,
      isError: false,
      isFetchingNextPage: false,
      isLoading: false,
      loadMore: vi.fn(),
      refetch: vi.fn(),
      refetchMerged: vi.fn().mockResolvedValue(hierarchyTree),
    });

  test("requests hierarchy metadata from the production host", () => {
    renderPage();
    expect(useProjectTreeRootPagesMock).toHaveBeenCalledWith(
      "project-1",
      expect.objectContaining({ enabled: true })
    );
    expect(useProjectTreeWithDetailsMock).toHaveBeenCalledWith(
      "project-1",
      expect.objectContaining({ enabled: false })
    );
  });

  test("mounts the shared tree in the Project Detail host", () => {
    setHierarchyTree();
    renderPage();
    expect(screen.getByTestId("shared-project-tree")).toBeInTheDocument();
    expect(projectArtifactListPropsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        project,
        tree: hierarchyTree,
        category: "all",
      })
    );
    expect(useProjectTreeWithDetailsMock).toHaveBeenCalledWith(
      "project-1",
      expect.objectContaining({ enabled: false })
    );
  });

  test("keeps a depth-five issue in the flat Issues tab with ordering on", () => {
    const depthFiveIssue = {
      depth: 5,
      id: "ISS-3",
      type: ArtifactType.Document,
      title: "QA L5",
    };
    const flatCategoryTree = {
      nodes: [{ root: depthFiveIssue, children: [] }],
      externalParents: [],
    };
    rememberedTabMock.mockReturnValue({
      activeTab: "issues",
      setActiveTab: vi.fn(),
    });
    useProjectTreeWithDetailsMock.mockReturnValue({
      data: flatCategoryTree,
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    renderPage();
    expect(projectArtifactListPropsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "issues",
        tree: flatCategoryTree,
      })
    );
    expect(useProjectTreeRootPagesMock).toHaveBeenCalledWith(
      "project-1",
      expect.objectContaining({ enabled: false })
    );
  });

  test("loads the next hierarchy root page from the production host", () => {
    const loadMore = vi.fn();
    useProjectTreeRootPagesMock.mockReturnValue({
      data: undefined,
      hasNextPage: true,
      isError: false,
      isFetchingNextPage: false,
      isLoading: false,
      loadMore,
      refetch: vi.fn(),
    });
    renderPage();
    const listProps = projectArtifactListPropsMock.mock.lastCall?.[0] as {
      hasMoreRootPages: boolean;
      loadMoreRootPages: () => void;
    };
    expect(listProps.hasMoreRootPages).toBe(true);
    listProps.loadMoreRootPages();
    expect(loadMore).toHaveBeenCalledOnce();
  });
}
