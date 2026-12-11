// @vitest-environment jsdom

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { PageUrlNavigation } from "../../../../../test-fixtures/page-url-navigation";
import { selectionSentence } from "../../../bulk-action-bar";
import { type GenericArtifact, genericArtifacts } from "../../fixtures";
import { useGenericArtifactListController } from "../artifact-list-shell-controller";
import { GenericArtifactListView } from "../artifact-shells";

const FOOTER_PAGING_WALK_TIMEOUT_MS = 11_000;

describe("Project All Artifacts shared hierarchy paging", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/?group=none");
  });

  it(
    "AC-1 AC-2 AC-3 AC-5 changes the rendered root window with the footer by mouse and keyboard",
    async () => {
      const user = userEvent.setup();
      const { roots, rows } = pagingArtifacts();
      render(<PagingList hierarchyGrid rows={rows} />, {
        wrapper: PageUrlNavigation,
      });

      const firstPageIds = roots.slice(0, 25).map((root) => root.id);
      expect(renderedRootIds()).toEqual(firstPageIds);
      expect(screen.getByText("1–25 of 27")).toBeVisible();
      expect(
        screen.getByRole("link", { name: "Go to previous page" })
      ).toHaveAttribute("aria-disabled", "true");

      await user.click(screen.getByRole("link", { name: "Go to next page" }));
      expect(renderedRootIds()).toEqual(["root-26"]);
      expect(screen.getByText("26–27 of 27")).toBeVisible();
      expect(
        screen.getByRole("link", { name: "Go to next page" })
      ).toHaveAttribute("aria-disabled", "true");

      const lastRoot = rowFor("root-26");
      await user.click(
        within(lastRoot).getByRole("button", { name: "Expand row" })
      );
      expect(rowFor("last-child")).toHaveAttribute("aria-level", "2");
      expect(renderedRootIds()).toEqual(["root-26"]);
      expect(screen.getByText("26–27 of 27")).toBeVisible();

      await user.click(
        screen.getByRole("link", { name: "Go to previous page" })
      );
      expect(renderedRootIds()).toEqual(firstPageIds);
      expect(screen.queryByText("Child of last root")).toBeNull();
      expect(screen.getByText("1–25 of 27")).toBeVisible();

      await user.click(rowFor("root-1"));
      expect(
        screen.getByRole("status", { name: selectionSentence(1) })
      ).toBeVisible();
      const next = screen.getByRole("link", { name: "Go to next page" });
      next.focus();
      await user.keyboard("{Enter}");
      expect(renderedRootIds()).toEqual(["root-26"]);
      expect(screen.getByText("26–27 of 27")).toBeVisible();
      expect(
        screen.getByRole("status", { name: "No artifacts selected" })
      ).toBeVisible();
    },
    FOOTER_PAGING_WALK_TIMEOUT_MS
  );

  it("AC-6 keeps the flat host's existing row-count paging without the hierarchy opt-in", async () => {
    const user = userEvent.setup();
    const { rows } = pagingArtifacts();
    render(<PagingList hierarchyGrid={false} rows={rows} />, {
      wrapper: PageUrlNavigation,
    });

    expect(renderedRowIds()).toEqual(
      Array.from({ length: 25 }, (_, index) => `root-${index + 1}`)
    );
    expect(screen.getByText("1–25 of 27")).toBeVisible();
    await user.click(screen.getByRole("link", { name: "Go to next page" }));
    expect(renderedRowIds()).toEqual(["root-26", "last-child"]);
    expect(screen.getByText("26–27 of 27")).toBeVisible();
  });

  it("AC-8 AC-9 marks a loaded root prefix as a floor until the host reports completion", () => {
    const { rows } = pagingArtifacts();
    const { rerender } = render(
      <PagingList hierarchyGrid isHierarchyTotalPartial rows={rows} />,
      { wrapper: PageUrlNavigation }
    );

    expect(renderedRootIds()).toHaveLength(25);
    expect(screen.getByText("1–25 of 27+")).toBeVisible();

    rerender(
      <PagingList hierarchyGrid isHierarchyTotalPartial={false} rows={rows} />
    );
    expect(renderedRootIds()).toHaveLength(25);
    expect(screen.getByText("1–25 of 27")).toBeVisible();
  });

  it("AC-10 Shift+Space selects visible root 25 after an earlier child consumes a flattened slot", async () => {
    const user = userEvent.setup();
    const { rows } = pagingArtifacts({ earlyChild: true });
    render(<PagingList hierarchyGrid rows={rows} />, {
      wrapper: PageUrlNavigation,
    });

    const firstRoot = rowFor("root-1");
    await user.click(
      within(firstRoot).getByRole("button", { name: "Expand row" })
    );
    expect(rowFor("early-child")).toHaveAttribute("aria-level", "2");
    expect(renderedRootIds()).toHaveLength(25);
    expect(screen.getByText("1–26 of 28")).toBeVisible();

    await user.click(firstRoot);
    expect(firstRoot).toHaveAttribute("aria-selected", "true");
    const focusedCell = rowFor("root-25").querySelector<HTMLElement>(
      '[data-grid-cell][data-column-id="updated"]'
    );
    if (!focusedCell) {
      throw new Error("Expected a focusable cell on visible root 25");
    }
    act(() => focusedCell.focus());
    fireEvent.keyDown(focusedCell, { key: " ", shiftKey: true });

    const selectedIds = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-grid-row-id][aria-selected="true"]'
      ),
    ].map((row) => row.dataset.gridRowId);
    expect(selectedIds).toHaveLength(26);
    expect(selectedIds).toContain("root-25");
    expect(selectedIds).not.toContain("root-26");
    expect(
      screen.getByRole("status", { name: selectionSentence(26) })
    ).toBeVisible();
  });
});

function PagingList({
  hierarchyGrid,
  isHierarchyTotalPartial = false,
  rows,
}: {
  hierarchyGrid: boolean;
  isHierarchyTotalPartial?: boolean;
  rows: GenericArtifact[];
}) {
  const controller = useGenericArtifactListController({
    artifacts: rows,
    defaultGroupBy: "none",
    hierarchy: {
      initiallyExpanded: !hierarchyGrid,
      maxVisibleLevels: 4,
    },
    manualOrdering: hierarchyGrid,
    onOpenArtifact: () => undefined,
    showSummaryCards: false,
  });
  return (
    <GenericArtifactListView
      controller={controller}
      host={{ hierarchyGrid, isHierarchyTotalPartial }}
    />
  );
}

function pagingArtifacts(options?: { earlyChild?: boolean }): {
  roots: GenericArtifact[];
  rows: GenericArtifact[];
} {
  const template = genericArtifacts[0];
  if (!template) {
    throw new Error("Expected a generic artifact fixture");
  }
  const roots = Array.from({ length: 26 }, (_, index) => ({
    ...template,
    id: `root-${index + 1}`,
    parentArtifactId: null,
    slug: `ISS-${index + 1}`,
    title: `Root ${index + 1}`,
    updatedAgoMinutes: 0,
  }));
  const child = {
    ...template,
    id: "last-child",
    parentArtifactId: "root-26",
    slug: "ISS-child",
    title: "Child of last root",
    updatedAgoMinutes: 0,
  };
  if (options?.earlyChild) {
    const firstRoot = roots[0];
    if (!firstRoot) {
      throw new Error("Expected the first paging root");
    }
    const earlyChild = {
      ...child,
      id: "early-child",
      parentArtifactId: "root-1",
      slug: "ISS-early-child",
      title: "Early child",
    };
    return { roots, rows: [firstRoot, earlyChild, ...roots.slice(1), child] };
  }
  return { roots, rows: [...roots, child] };
}

function renderedRootIds(): string[] {
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[data-grid-row-id][aria-level="1"]'
    ),
  ].map((row) => row.dataset.gridRowId ?? "");
}

function renderedRowIds(): string[] {
  return [...document.querySelectorAll<HTMLElement>("[data-grid-row-id]")].map(
    (row) => row.dataset.gridRowId ?? ""
  );
}

function rowFor(id: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-grid-row-id="${id}"]`);
  if (!row) {
    throw new Error(`Expected rendered row ${id}`);
  }
  return row;
}
