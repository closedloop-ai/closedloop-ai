import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  MANUAL_REORDER_HANDLE_NAME_PATTERN,
  manualReorderHandleLabel,
} from "@repo/app/shared/lib/manual-reorder-handle-label";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { stubResponsiveNarrowViewport } from "@repo/app/test/mocks/responsive-narrow-viewport";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  artifact,
  childArtifact,
  currentProjectArtifactListView,
  firstId,
  mountProjectArtifactList,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  secondId,
  tree,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();
const FILTER_BUTTON_NAME = /^Filter/;
const GROUP_BUTTON_NAME = /^Group/;
const DRAG_HANDLE_NAME = MANUAL_REORDER_HANDLE_NAME_PATTERN;
type ListMode = "flat" | "tree";
const LIST_MODES: readonly ListMode[] = ["flat", "tree"];
type ResponsiveCase = readonly [ListMode, number, boolean];
const RESPONSIVE_CASES: readonly ResponsiveCase[] = [
  ["flat", 390, true],
  ["tree", 390, true],
  ["flat", 767, true],
  ["tree", 767, true],
  ["flat", 768, false],
  ["tree", 768, false],
];
const GRANDCHILD_ID = "44444444-4444-4444-8444-444444444444";

beforeEach(resetProjectArtifactListMocks);

describe("ISS-13431 All Artifacts flat/tree parity", () => {
  it.each(LIST_MODES)(
    "AC-1 AC-2 AC-5 AC-7 exposes the named list controls in %s mode",
    async (mode) => {
      const restoreWidth = stubContainerWidthPx(1024);
      try {
        mocks.realView = true;
        mountProjectArtifactList(
          "group=none",
          tree,
          mode === "flat" ? "issues" : "all"
        );
        const grid = screen.getByRole(mode === "tree" ? "treegrid" : "grid");
        const addFieldHeader = within(grid)
          .getByRole("button", { name: "Add field" })
          .closest('[role="columnheader"]');
        expect(addFieldHeader).not.toBeNull();
        expect(
          Number(addFieldHeader?.getAttribute("aria-colindex"))
        ).toBeGreaterThan(1);
        expect(
          within(grid).getByRole("button", { name: "Add field" })
        ).toBeInTheDocument();
        expect(
          screen.getAllByRole("button", { name: "Add field" })
        ).toHaveLength(1);
        expect(
          within(grid).getByRole("button", { name: "Add issue" })
        ).toBeInTheDocument();
        expect(
          screen.getByRole("button", { name: FILTER_BUTTON_NAME })
        ).toBeInTheDocument();
        expect(
          screen.getByRole("button", { name: GROUP_BUTTON_NAME })
        ).toBeInTheDocument();

        const rows = Array.from(grid.querySelectorAll("[data-grid-row]"));
        expect(rows.at(-1)).toHaveAttribute("data-inline-create-row");
        fireEvent.click(
          within(grid).getByRole("button", { name: "Add field" })
        );
        expect(currentProjectArtifactListView().controller.addFieldOpen).toBe(
          true
        );
        fireEvent.click(
          within(grid).getByRole("button", { name: "Add issue" })
        );
        const input = within(grid).getByRole("textbox", {
          name: "Add issue name",
        });
        fireEvent.change(input, { target: { value: "Follow up" } });
        await act(async () => fireEvent.keyDown(input, { key: "Enter" }));
        await vi.waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
      } finally {
        restoreWidth();
      }
    }
  );

  it.each(LIST_MODES)(
    "AC-4 keeps icon, ID and title for an unlinked artifact in %s mode",
    (mode) => {
      mocks.realView = true;
      mountProjectArtifactList(
        mode === "flat" ? "group=status" : "group=none",
        {
          ...tree,
          nodes: [
            {
              root: {
                ...artifact(firstId, "Unlinked deployment"),
                type: ArtifactType.Deployment,
                slug: "DEP-21",
                externalUrl: null,
              },
              children: [],
            },
          ],
        }
      );
      const row = document.querySelector<HTMLElement>(
        `[data-grid-row-id="${firstId}"]`
      );
      if (!row) {
        throw new Error("Expected the unlinked artifact row");
      }
      expect(within(row).getByText("DEP-21")).toBeInTheDocument();
      expect(within(row).getByText("Unlinked deployment")).toBeInTheDocument();
      expect(row.querySelector("svg[aria-hidden]")).not.toBeNull();
      expect(within(row).queryByRole("link")).toBeNull();
    }
  );

  it("AC-2 places Add issue after the final expanded child", () => {
    mocks.realView = true;
    mountProjectArtifactList("group=none", {
      ...tree,
      nodes: [
        {
          root: artifact(firstId, "Parent"),
          children: [childArtifact(secondId, "Child", firstId, 1)],
        },
      ],
    });
    const parent = document.querySelector<HTMLElement>(
      `[data-grid-row-id="${firstId}"]`
    );
    if (!parent) {
      throw new Error("Expected the parent row");
    }
    fireEvent.click(within(parent).getByRole("button", { name: "Expand row" }));
    const rows = Array.from(
      screen.getByRole("treegrid").querySelectorAll("[data-grid-row]")
    );
    expect(rows.at(-2)).toHaveAttribute("data-grid-row-id", secondId);
    expect(rows.at(-1)).toHaveAttribute("data-inline-create-row");
  });

  it.each(RESPONSIVE_CASES)(
    "AC-3 AC-6 shares the 768px narrow transition in %s mode at %spx",
    (mode, width, narrow) => {
      const originalWidth = Object.getOwnPropertyDescriptor(
        globalThis.window,
        "innerWidth"
      );
      Object.defineProperty(globalThis.window, "innerWidth", {
        configurable: true,
        value: width,
      });
      const restoreContainerWidth = stubContainerWidthPx(width);
      try {
        mocks.realView = true;
        mountProjectArtifactList(
          NAME_ONLY_QUERY,
          tree,
          mode === "flat" ? "issues" : "all",
          undefined,
          []
        );
        const grid = screen.getByRole(mode === "tree" ? "treegrid" : "grid");
        if (narrow) {
          expect(grid).toHaveAttribute("aria-colcount", "1");
        } else {
          expect(Number(grid.getAttribute("aria-colcount"))).toBeGreaterThan(1);
        }
        const row = grid.querySelector<HTMLElement>(
          `[data-grid-row-id="${firstId}"]`
        );
        if (!row) {
          throw new Error("Expected the first narrow row");
        }
        if (mode === "tree") {
          const drag = within(row).queryByRole("button", {
            name: manualReorderHandleLabel("First"),
          });
          expect(row.querySelector("[data-grid-tree-placeholder]")).toBeNull();
          if (narrow) {
            expect(drag).toBeNull();
          } else {
            expect(drag).toBeInTheDocument();
          }
        }
        expect(within(row).getAllByText("First")).toHaveLength(2);
        expect(
          within(row).getByRole("button", {
            name: "Edit artifact name for First",
          })
        ).toBeInTheDocument();
        expect(row.querySelector("svg[aria-hidden]")).not.toBeNull();
      } finally {
        restoreContainerWidth();
        if (originalWidth) {
          Object.defineProperty(globalThis.window, "innerWidth", originalWidth);
        } else {
          Reflect.deleteProperty(globalThis.window, "innerWidth");
        }
      }
    }
  );

  it("ISS-14200 keeps every checked-visible column reachable at 390px", () => {
    const viewport = stubResponsiveNarrowViewport(true);
    const restoreContainer = stubContainerWidthPx(390);
    try {
      mocks.realView = true;
      mountProjectArtifactList("group=none", tree, "all", undefined, []);
      const grid = screen.getByRole("treegrid");
      expect(Number(grid.getAttribute("aria-colcount"))).toBeGreaterThan(2);
      expect(grid).toHaveClass("min-w-fit");
    } finally {
      restoreContainer();
      viewport.restore();
    }
  });

  it("keeps a third-level title and aria-level in the compact 390px hierarchy", () => {
    const viewport = stubResponsiveNarrowViewport(true);
    const restoreContainer = stubContainerWidthPx(390);
    try {
      mocks.realView = true;
      mountProjectArtifactList(
        NAME_ONLY_QUERY,
        {
          ...tree,
          nodes: [
            {
              root: artifact(firstId, "Parent"),
              children: [
                childArtifact(secondId, "Child", firstId, 1),
                childArtifact(GRANDCHILD_ID, "Grandchild", secondId, 2),
              ],
            },
          ],
        },
        "all",
        undefined,
        []
      );
      const grid = screen.getByRole("treegrid");
      expect(grid).toHaveAttribute("aria-colcount", "1");
      const parent = grid.querySelector<HTMLElement>(
        `[data-grid-row-id="${firstId}"]`
      );
      if (!parent) {
        throw new Error("Expected the hierarchy parent row");
      }
      fireEvent.click(
        within(parent).getByRole("button", { name: "Expand row" })
      );
      const child = grid.querySelector<HTMLElement>(
        `[data-grid-row-id="${secondId}"]`
      );
      if (!child) {
        throw new Error("Expected the hierarchy child row");
      }
      fireEvent.click(
        within(child).getByRole("button", { name: "Expand row" })
      );
      const grandchild = grid.querySelector<HTMLElement>(
        `[data-grid-row-id="${GRANDCHILD_ID}"]`
      );
      if (!grandchild) {
        throw new Error("Expected the third-level row");
      }
      expect(grandchild).toHaveAttribute("aria-level", "3");
      expect(grandchild).toHaveTextContent("Grandchild");
      expect(
        grandchild.querySelector<HTMLElement>("[data-grid-tree-lead]")?.style
          .paddingInlineStart
      ).toBe("calc(var(--icon-lg) * 2)");
    } finally {
      restoreContainer();
      viewport.restore();
    }
  });

  it("AC-9 AC-10 sorts roots only, preserves manual children, and keeps the handle live for the nest", () => {
    mocks.realView = true;
    const firstChildId = "55555555-5555-4555-8555-555555555555";
    const secondChildId = "66666666-6666-4666-8666-666666666666";
    mountProjectArtifactList("group=none", {
      ...tree,
      nodes: [
        {
          root: artifact(firstId, "Zulu"),
          children: [
            childArtifact(firstChildId, "Beta child", firstId, 1),
            childArtifact(secondChildId, "Able child", firstId, 1),
          ],
        },
        { root: artifact(secondId, "Alpha"), children: [] },
      ],
    });
    const controller = () => currentProjectArtifactListView().controller;
    expect(
      screen.getByRole("button", { name: manualReorderHandleLabel("Zulu") })
    ).toBeInTheDocument();

    act(() => {
      controller().setSortBy("name");
      controller().setSortDir("asc");
      controller().setSortActive(true);
      controller().hierarchyView.toggleExpanded(firstId);
    });
    expect(
      controller().hierarchyView.rootArtifacts.map((row) => row.id)
    ).toEqual([secondId, firstId]);
    const renderedIds = Array.from(
      screen.getByRole("treegrid").querySelectorAll("[data-grid-row-id]")
    ).map((row) => row.getAttribute("data-grid-row-id"));
    expect(renderedIds.slice(0, 4)).toEqual([
      secondId,
      firstId,
      firstChildId,
      secondChildId,
    ]);
    const sortedHandles = screen.getAllByRole("button", {
      name: DRAG_HANDLE_NAME,
    });
    expect(sortedHandles.length).toBeGreaterThan(0);
    for (const handle of sortedHandles) {
      expect(handle).toBeEnabled();
      expect(handle).toHaveAttribute("draggable", "true");
    }
    expect(controller().manualOrderingActive).toBe(false);
    expect(
      document.querySelector(`[data-grid-row-id="${firstId}"]`)
    ).toHaveAttribute("draggable", "false");

    act(() => controller().setSortActive(false));
    expect(
      screen.getByRole("button", { name: manualReorderHandleLabel("Zulu") })
    ).toBeInTheDocument();
  });
});

const NAME_ONLY_QUERY = "group=none&columns=name";
