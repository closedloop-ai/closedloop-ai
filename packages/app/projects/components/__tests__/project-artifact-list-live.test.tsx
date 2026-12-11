import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { ProjectArtifactBoardSortDirection } from "@repo/api/src/types/project-artifact-board-page";
import {
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import { ProjectTreeRootSort } from "@repo/api/src/types/project-tree-root-order";
import { TagColor } from "@repo/api/src/types/tag";
import { MOVE_TO_PROJECT_BULK_ACTION_LABEL } from "@repo/app/shared/bulk-actions/move-to-project-presentation";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { projectNavOriginFromSearch } from "@repo/app/shared/lib/nav-project-origin";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { isValidElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LIST_TOOLBAR_SEARCH_LABEL } from "../../../shared/components/list-toolbar-copy";
import { FeatureFlagAdapterProvider } from "../../../shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../shared/feature-flags/static-feature-flag-adapter";
import { PROJECT_ARTIFACT_LIST_RETRY_LABEL } from "../../lib/project-artifact-list-copy";
import { PROJECT_COMMON_COLUMNS } from "../../lib/project-artifact-list-helpers";
import {
  artifact,
  childArtifact,
  currentProjectArtifactListView as currentView,
  firstId,
  type ListViewProps,
  mountProjectArtifactList as mount,
  project,
  projectArtifactListMocks,
  projectId,
  resetProjectArtifactListMocks,
  secondId,
  tree,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();

beforeEach(resetProjectArtifactListMocks);

const KIND_ICON_SELECTOR = 'svg[class*="size-3.5"]';

describe("ProjectArtifactList production wiring", () => {
  it("sends the Name sort to the continuing Project read as a title order", async () => {
    const onScopeChange = vi.fn();
    mount("group=none", tree, "all", undefined, [], {
      rootContinuation: {
        hasData: true,
        hasMore: true,
        isError: false,
        isFetching: false,
        isFetchingNextPage: false,
        isLoading: false,
        loadedVersion: 1,
        loadMore: vi.fn(),
        onScopeChange,
        refetch: vi.fn(),
        scope: "project",
      },
    });
    expect(onScopeChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ layout: "list", tab: "all" })
    );
    expect(onScopeChange.mock.lastCall?.[0]).not.toHaveProperty("rootOrder");

    act(() => currentView().controller.setSortActive(true));
    await waitFor(() =>
      expect(onScopeChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          rootOrder: {
            by: ProjectTreeRootSort.Title,
            direction: ProjectArtifactBoardSortDirection.Asc,
          },
        })
      )
    );
  });

  it("mounts the PRD-724 board on the portable path when manual ordering is on", () => {
    mocks.realView = true;
    mount("group=status&layout=board");
    expect(screen.getByTestId("project-artifact-board")).toBeInTheDocument();
    expect(
      screen.getAllByRole("radiogroup", { name: "Artifact layout" })
    ).toHaveLength(1);
    expect(screen.getAllByRole("radio", { name: "Board view" })).toHaveLength(
      1
    );
    expect(screen.getByRole("button", { name: "Filters" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sort" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Options" })).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeNull();
    expect(mocks.portableBoard).toHaveBeenCalledWith(
      expect.objectContaining({ project, teamId: "team" })
    );
    const boardProps = mocks.portableBoard.mock.calls.at(-1)?.[0] as {
      toolbar?: { filters?: unknown };
      visibleColumnIds?: ReadonlySet<string>;
    };
    expect(boardProps.toolbar).toEqual(
      expect.objectContaining({
        filters: expect.objectContaining({ kinds: [], owners: [] }),
      })
    );
    expect(boardProps.toolbar).not.toHaveProperty("search");
    expect([...(boardProps.visibleColumnIds ?? [])]).toEqual(
      expect.arrayContaining([...PROJECT_COMMON_COLUMNS])
    );
  });

  it("preserves a tag group target in the atomic placement request", () => {
    const blueTagId = "77777777-7777-4777-8777-777777777777";
    const source = {
      ...tree,
      nodes: [
        tree.nodes[0]!,
        {
          ...tree.nodes[1]!,
          root: {
            ...tree.nodes[1]!.root,
            tags: [{ id: blueTagId, name: "Blue", color: TagColor.Blue }],
          },
        },
      ],
    };
    mount("group=tags", source);

    act(() => currentView().controller.applyGroupDrop(firstId, "tags", "Blue"));

    expect(mocks.placement).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceArtifactIds: [firstId],
        rootUpdates: { tagIds: [blueTagId] },
      })
    );
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("starts the manual Project Detail tree collapsed and expands its child", async () => {
    mocks.realView = true;
    mount("group=none", {
      ...tree,
      nodes: [
        {
          root: artifact(firstId, "Parent"),
          children: [
            {
              ...artifact(secondId, "Child"),
              parentId: firstId,
              linkType: LinkType.Produces,
              depth: 1,
            },
          ],
        },
      ],
    });

    const parent = screen
      .getAllByText("Parent")[0]
      ?.closest<HTMLElement>("[data-grid-row]");
    if (!parent) {
      throw new Error("Expected the parent treegrid row");
    }
    expect(screen.queryByText("Child")).not.toBeInTheDocument();
    expect(parent).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(within(parent).getByRole("button", { name: "Expand row" }));
    await waitFor(() => expect(screen.getAllByText("Child")[0]).toBeVisible());
  });

  it("mounts exactly one polite selection region, the shell's", async () => {
    mocks.realView = true;
    mount("group=none");
    expect(
      await screen.findByRole("button", { name: FILTER_BUTTON_NAME })
    ).toBeInTheDocument();

    expect(
      document.querySelectorAll('output[aria-live="polite"]')
    ).toHaveLength(1);
  });

  it("routes manual-ordering Board mode to the roots-only portable board", () => {
    mocks.realView = true;
    mount("group=status&layout=board", {
      ...tree,
      nodes: [
        {
          root: artifact(firstId, "Parent"),
          children: [
            {
              ...artifact(secondId, "Child"),
              parentId: firstId,
              linkType: LinkType.Produces,
              depth: 1,
            },
          ],
        },
      ],
    });
    expect(mocks.portableBoard).toHaveBeenCalledWith(
      expect.objectContaining({ project, teamId: "team" })
    );
    expect(screen.getByTestId("project-artifact-board")).toBeInTheDocument();
  });

  it("retains one document identity when post-create placement is retried", async () => {
    mocks.create.mockResolvedValue({
      id: "44444444-4444-4444-8444-444444444444",
    });
    mocks.placement
      .mockRejectedValueOnce(new Error("Conflict"))
      .mockResolvedValueOnce({ placed: true });
    mount();
    const view = currentView();
    await act(async () => {
      await expect(
        view.controller.createInlineArtifact(
          "New follow up",
          undefined,
          firstId
        )
      ).rejects.toThrow("Conflict");
    });
    await act(async () => {
      await view.controller.createInlineArtifact(
        "New follow up",
        undefined,
        firstId
      );
    });
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.placement).toHaveBeenCalledTimes(2);
    expect(mocks.placement).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sourceArtifactIds: ["44444444-4444-4444-8444-444444444444"],
        targetArtifactId: firstId,
        expectedProjectVersions: { [projectId]: tree.projectVersion },
      })
    );
  });

  it("creates from a status-group inline row and places it after the row it was opened from", async () => {
    mocks.realView = true;
    const createdId = "77777777-7777-4777-8777-777777777777";
    mocks.create.mockResolvedValue({ id: createdId });
    mount("group=status");

    const view = currentView();
    expect(view.controller.groupBy).toBe("status");
    const group = view.controller.groupedArtifacts?.find((candidate) =>
      candidate.items.some((item) => item.id === firstId)
    );
    if (!group) {
      throw new Error("Expected a status group for the first issue");
    }
    act(() =>
      view.controller.setInlineDraftContext({
        afterArtifactId: firstId,
        groupKey: group.key,
      })
    );
    const input = await screen.findByRole("textbox", {
      name: "Add issue name",
    });
    fireEvent.change(input, { target: { value: "New status issue" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(currentView().controller.inlineDraftContext?.afterArtifactId).toBe(
        createdId
      )
    );
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "New status issue" })
    );
    await waitFor(() =>
      expect(mocks.placement).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceArtifactIds: [createdId],
          position: ProjectArtifactPlacementPosition.After,
          targetArtifactId: firstId,
        })
      )
    );
  });

  it("filters related sessions before computing the matching metrics cohort", () => {
    const sessionId = "66666666-6666-4666-8666-666666666666";
    mount(
      `group=none&extensionFilters=${encodeURIComponent(JSON.stringify({ relatedSessions: { selectedValues: [sessionId] } }))}`
    );
    expect(mocks.matches).toHaveBeenCalledWith(
      [firstId, secondId],
      [sessionId],
      true
    );
    const view = mocks.view.mock.lastCall?.[0] as ListViewProps;
    expect(view.controller.matchingArtifacts.map((row) => row.id)).toEqual([
      secondId,
    ]);
    const summary = view.host.summary;
    expect(
      isValidElement<{ matchingArtifacts: { id: string }[] }>(summary)
    ).toBe(true);
    if (!isValidElement<{ matchingArtifacts: { id: string }[] }>(summary)) {
      throw new Error("Expected project summary");
    }
    expect(summary.props.matchingArtifacts.map((row) => row.id)).toEqual([
      secondId,
    ]);
  });

  it("keeps an active Tags filter available when the tree omits tags on untagged rows", () => {
    mocks.realView = true;
    mount("group=none&tags=missing-tag");
    expect(currentView().controller.matchingArtifacts).toEqual([]);
    expect(
      screen.queryByRole("button", { name: PROJECT_ARTIFACT_LIST_RETRY_LABEL })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: FILTER_BUTTON_NAME })
    ).toBeInTheDocument();
    expect(screen.queryByText("First")).not.toBeInTheDocument();
  });

  it("routes flag-on keyboard ordering through placement with the acted-on project version", async () => {
    mount();
    expect(mocks.capability).toHaveBeenCalledWith(projectId);

    const view = currentView();
    const row = view.controller.matchingArtifacts[0];
    if (!row) {
      throw new Error("Expected a rendered project artifact");
    }
    const lead = render(<div>{view.host.renderRowHandle?.(row)}</div>);
    expect(
      lead.getByRole("button", { name: manualReorderHandleLabel(row.slug) })
    ).toBeInTheDocument();
    act(() => view.controller.moveArtifactManually(secondId, "up"));

    await waitFor(() =>
      expect(mocks.placement).toHaveBeenCalledWith({
        sourceArtifactIds: [secondId],
        destinationProjectId: projectId,
        position: ProjectArtifactPlacementPosition.Before,
        targetArtifactId: firstId,
        expectedProjectVersions: {
          [projectId]: "version-from-rendered-tree",
        },
        source: ProjectArtifactPlacementSource.Keyboard,
      })
    );
  });

  it("silently refuses a fifth-level keyboard nest and inside drop", () => {
    const levelTwoId = "66666666-6666-4666-8666-666666666666";
    const targetId = "77777777-7777-4777-8777-777777777777";
    const sourceId = "88888888-8888-4888-8888-888888888888";
    mount("group=none", {
      ...tree,
      nodes: [
        {
          root: artifact(firstId, "Root"),
          children: [
            childArtifact(secondId, "Level two", firstId, 1),
            childArtifact(levelTwoId, "Level three", secondId, 2),
            childArtifact(targetId, "Target", levelTwoId, 3),
            childArtifact(sourceId, "Source", levelTwoId, 3),
          ],
        },
      ],
    });

    act(() => currentView().controller.hierarchyView.toggleExpanded(firstId));
    act(() => currentView().controller.hierarchyView.toggleExpanded(secondId));
    act(() =>
      currentView().controller.hierarchyView.toggleExpanded(levelTwoId)
    );
    const view = currentView();
    expect(
      view.controller.hierarchyView.rows.map((row) => row.artifact.id)
    ).toContain(sourceId);
    const source = view.controller.hierarchyView.rows.find(
      (row) => row.artifact.id === sourceId
    )?.artifact;
    const target = view.controller.hierarchyView.rows.find(
      (row) => row.artifact.id === targetId
    )?.artifact;
    if (!(source && target)) {
      throw new Error("Expected visible fourth-level rows");
    }
    expect(
      view.host.rowPlacement?.canDrop(source, target, "inside", new Set())
    ).toBe(false);
    act(() =>
      view.host.rowPlacement?.onDrop(source, target, "inside", new Set())
    );
    act(() => view.controller.moveArtifactManually(sourceId, "in"));
    expect(mocks.placement).not.toHaveBeenCalled();
  });

  it("opens the keyboard Inside target only after placement succeeds", async () => {
    let completePlacement: (() => void) | undefined;
    mocks.placement.mockImplementation(
      () =>
        new Promise((resolve) => {
          completePlacement = () => resolve({ placed: true });
        })
    );
    mount();
    const view = () => mocks.view.mock.lastCall?.[0] as ListViewProps;
    expect(view().controller.hierarchyView.isExpanded(firstId)).toBe(false);

    act(() => view().controller.moveArtifactManually(secondId, "in"));
    await waitFor(() =>
      expect(mocks.placement).toHaveBeenCalledWith(
        expect.objectContaining({
          position: ProjectArtifactPlacementPosition.Inside,
          targetArtifactId: firstId,
          source: ProjectArtifactPlacementSource.Keyboard,
        })
      )
    );
    expect(view().controller.hierarchyView.isExpanded(firstId)).toBe(false);
    const finish = completePlacement;
    if (!finish) {
      throw new Error("Expected the pending placement request");
    }
    await act(async () => finish());
    await waitFor(() =>
      expect(view().controller.hierarchyView.isExpanded(firstId)).toBe(true)
    );
  });

  it("names a live manual reorder handle from the title when an artifact has no slug", () => {
    const first = tree.nodes[0];
    if (!first) {
      throw new Error("Expected a root artifact");
    }
    mount("group=none", {
      ...tree,
      nodes: [{ ...first, root: { ...first.root, slug: null } }],
    });

    const view = currentView();
    const row = view.controller.matchingArtifacts[0];
    if (!row) {
      throw new Error("Expected a rendered project artifact");
    }
    const lead = render(<div>{view.host.renderRowHandle?.(row)}</div>);
    expect(row.slug).toBe("");
    expect(
      lead.getByRole("button", { name: manualReorderHandleLabel("First") })
    ).toBeInTheDocument();
  });

  it("keeps portable manual placement unavailable until the server grants capability", () => {
    mocks.capability.mockReturnValue(false);
    mount("group=none");

    const view = currentView();
    const row = view.controller.matchingArtifacts[0];
    if (!row) {
      throw new Error("Expected a rendered project artifact");
    }
    const lead = render(<div>{view.host.renderRowHandle?.(row)}</div>);
    expect(mocks.capability).toHaveBeenCalledWith(projectId);
    expect(view.controller.manualOrderingActive).toBe(false);
    expect(
      lead.queryByRole("button", { name: manualReorderHandleLabel(row.slug) })
    ).toBeNull();
    expect(
      view.host.canGroupDrop?.(row, "status", ARTIFACT_STATUS_ROOT.Done)
    ).toBe(false);
    act(() => view.controller.moveArtifactManually(secondId, "up"));
    act(() =>
      view.controller.applyGroupDrop(
        firstId,
        "status",
        ARTIFACT_STATUS_ROOT.Done
      )
    );
    act(() => view.controller.setSelectedArtifactIds(new Set([firstId])));
    const actions = currentView().host.bulkActions;
    if (
      !isValidElement<{ onMove: (projectId: string) => Promise<unknown> }>(
        actions
      )
    ) {
      throw new Error("Expected bulk move actions");
    }
    const move = render(actions, {
      wrapper: createWrapperWithClient(createTestQueryClient()),
    }).getByRole("button", {
      name: MOVE_TO_PROJECT_BULK_ACTION_LABEL,
    });
    expect(move).toBeDisabled();
    expect(move.querySelector("svg.lucide-layers-2")).not.toBeNull();
    expect(mocks.placement).not.toHaveBeenCalled();
  });

  it("keeps the wide-grid row drag wiring when a non-status group is active", async () => {
    mocks.realView = true;
    mount("group=priority");

    const handle = await screen.findByRole("button", {
      name: manualReorderHandleLabel("First"),
    });
    expect(handle).toHaveAttribute("data-grid-row-drag-handle");
    expect(handle).toHaveAttribute("draggable", "true");
    expect(
      handle.closest(
        '[data-grid-row-id="22222222-2222-4222-8222-222222222222"]'
      )
    ).not.toHaveAttribute("draggable", "true");
  });

  it("submits a pointer row drop through manual placement on the live portable list", async () => {
    mocks.realView = true;
    mount("group=none");

    const handle = await screen.findByRole("button", {
      name: manualReorderHandleLabel("First"),
    });
    const target = screen
      .getByRole("button", { name: manualReorderHandleLabel("Second") })
      .closest<HTMLElement>(`[data-grid-row-id="${secondId}"]`);
    if (!target) {
      throw new Error("Expected the destination grid row");
    }
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 600, height: 40 })
    );
    const values = new Map<string, string>();
    const dataTransfer = {
      dropEffect: "none",
      effectAllowed: "none",
      getData: (type: string) => values.get(type) ?? "",
      setData: (type: string, value: string) => values.set(type, value),
      types: [] as string[],
    };

    fireEvent.dragStart(handle, { clientX: 0, dataTransfer });
    fireEvent.dragOver(target, { clientX: 0, clientY: 30, dataTransfer });
    fireEvent.drop(target, { clientX: 0, clientY: 30, dataTransfer });

    await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
    expect(mocks.placement).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceArtifactIds: [firstId],
        position: ProjectArtifactPlacementPosition.After,
        source: ProjectArtifactPlacementSource.Pointer,
        targetArtifactId: secondId,
      })
    );
  });

  it.each([["owner"], ["status"]])(
    "renders real %s group headers on Project Detail (ISS-13007)",
    async (group) => {
      mocks.realView = true;
      mount(`group=${group}`);

      await waitFor(() =>
        expect(
          document.querySelectorAll("[data-grid-group-header]").length
        ).toBeGreaterThan(0)
      );
      expect(screen.queryByTestId("project-hierarchy-host")).toBeNull();
    }
  );

  it("opens on the hierarchy tree with Group None when manual ordering is on (ISS-13007)", async () => {
    mocks.realView = true;
    mount("");

    await screen.findByTestId("project-hierarchy-host");
    expect(currentView().controller.groupBy).toBe("none");
    expect(document.querySelector("[data-grid-group-header]")).toBeNull();
  });

  it("lets an explicit group in the URL win over the manual-ordering default", async () => {
    mocks.realView = true;
    mount("group=status");

    await waitFor(() =>
      expect(
        document.querySelectorAll("[data-grid-group-header]").length
      ).toBeGreaterThan(0)
    );
    expect(currentView().controller.groupBy).toBe("status");
  });

  it.each([
    ["grouped grid lead", "group=status"],
    ["manual-ordering grid lead", "group=none"],
  ])(
    "draws the kind icon before a branch title as before a document title in the %s (ISS-13007)",
    (_name, search) => {
      const first = tree.nodes[0]!;
      const second = tree.nodes[1]!;
      mount(search, {
        ...tree,
        nodes: [
          first,
          {
            ...second,
            root: {
              ...second.root,
              type: ArtifactType.Branch,
              subtype: null,
              slug: "BR-4410",
              name: "branch-trace",
            },
          },
        ],
      });
      const view = currentView();
      const documentRow = view.controller.matchingArtifacts.find(
        (row) => row.id === firstId
      );
      const branchRow = view.controller.matchingArtifacts.find(
        (row) => row.id === secondId
      );
      if (!(documentRow && branchRow)) {
        throw new Error("Expected document and branch rows");
      }
      const navigation = createMemoryNavigation({
        initialPath: `/teams/team/projects/${projectId}`,
        orgSlug: "org",
      });
      const renderLead = (row: typeof documentRow) =>
        render(
          <FeatureFlagAdapterProvider
            adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
          >
            <NavigationProvider adapter={navigation.adapter}>
              {view.host.renderLead?.(row, { isNarrowList: false })}
            </NavigationProvider>
          </FeatureFlagAdapterProvider>
        );
      for (const row of [documentRow, branchRow]) {
        const lead = renderLead(row);
        expect(lead.container.querySelector(KIND_ICON_SELECTOR)).not.toBeNull();
        lead.unmount();
      }
    }
  );

  it("renders a 390px portable treegrid with separate reorder and navigation controls", async () => {
    const restoreWidth = stubContainerWidthPx(390);
    try {
      mocks.realView = true;
      const navigation = mount("group=none", tree, "all", undefined, []);

      const handle = await screen.findByRole("button", {
        name: manualReorderHandleLabel("First"),
      });
      const row = handle.closest<HTMLElement>("[data-grid-row]");
      expect(row).not.toBeNull();
      expect(handle.closest('[data-slot="card"]')).toBeNull();
      if (!row) {
        throw new Error("Expected the first treegrid row");
      }
      expect(within(row).queryByRole("checkbox")).toBeNull();
      const link = row.querySelector("a");
      expect(link).toBeInTheDocument();
      if (!link) {
        throw new Error("Expected an independent treegrid lead link");
      }
      expect(handle).toHaveAttribute("data-grid-row-drag-handle");
      expect(handle).toHaveClass("touch-none");
      fireEvent.keyDown(
        screen.getByRole("button", {
          name: manualReorderHandleLabel("Second"),
        }),
        { key: "ArrowUp", ctrlKey: true }
      );
      await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
      fireEvent.click(link);
      const opened = new URL(
        navigation.getCurrentHref(),
        "https://example.test"
      );
      expect(opened.pathname).toBe("/org/documents/First");
      expect(projectNavOriginFromSearch(opened.searchParams)).toEqual({
        teamId: "team",
        projectId,
      });
    } finally {
      restoreWidth();
    }
  });

  it("AC-4 keeps type icon, ID and title for document and branch tree rows", () => {
    mocks.realView = true;
    const first = tree.nodes[0]!;
    const second = tree.nodes[1]!;
    mount("group=none", {
      ...tree,
      nodes: [
        first,
        {
          ...second,
          root: {
            ...second.root,
            type: ArtifactType.Branch,
            subtype: null,
            slug: "BR-4410",
            name: "branch-trace",
          },
        },
      ],
    });

    const documentRow = document.querySelector<HTMLElement>(
      `[data-grid-row-id="${firstId}"]`
    );
    const branchRow = document.querySelector<HTMLElement>(
      `[data-grid-row-id="${secondId}"]`
    );
    if (!(documentRow && branchRow)) {
      throw new Error("Expected rendered document and branch tree rows");
    }
    expect(within(documentRow).getAllByText("First")).toHaveLength(2);
    expect(within(branchRow).getByText("BR-4410")).toBeInTheDocument();
    expect(within(branchRow).getByText("branch-trace")).toBeInTheDocument();
    expect(documentRow.querySelector(KIND_ICON_SELECTOR)).not.toBeNull();
    expect(branchRow.querySelector(KIND_ICON_SELECTOR)).not.toBeNull();
  });
});

const FILTER_BUTTON_NAME = /^Filter/;
