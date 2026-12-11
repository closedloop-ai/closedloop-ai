import { ProjectArtifactPlacementPosition } from "@repo/api/src/types/project-artifact-placement";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { rowDragHandle } from "@repo/app/shared/test-fixtures/row-drag-handle";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  artifact,
  childArtifact,
  firstId,
  mountProjectArtifactList,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  secondId,
  tree,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();
const EXPANSION_KEY = "test:iss-13431:hierarchy";
const DUPLICATE_FAVORITE_TRACKS = /72px\s+72px/;
const SELECT_ALL_NAME = /select all/i;

beforeEach(() => {
  resetProjectArtifactListMocks();
  mocks.realView = true;
  mocks.viewStateKey = EXPANSION_KEY;
});

afterEach(() => {
  globalThis.localStorage.removeItem(EXPANSION_KEY);
  globalThis.localStorage.removeItem(`${EXPANSION_KEY}:expanded`);
  vi.restoreAllMocks();
});

describe("ISS-13431 shared Project Detail hierarchy", () => {
  it("uses the tree pointer contract unconditionally", () => {
    mountProjectArtifactList("group=none", tree, "all", undefined, []);
    expect(
      screen.getByRole("treegrid").closest("[data-grid-interaction-contract]")
    ).toHaveAttribute("data-grid-interaction-contract", "pointer-hover");
  });

  it("retains disclosure, keyboard expansion, and collapsed children after remount", () => {
    const source = {
      ...tree,
      nodes: [
        {
          root: artifact(firstId, "Parent"),
          children: [childArtifact(secondId, "Child", firstId, 1)],
        },
      ],
    };
    const mounted = mountProjectArtifactList("group=none", source);
    const parent = () => row(firstId);
    expect(parent()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Child")).toBeNull();

    fireEvent.click(
      within(parent()).getByRole("button", { name: "Expand row" })
    );
    expect(row(secondId)).toBeVisible();
    fireEvent.click(
      within(parent()).getByRole("button", { name: "Collapse row" })
    );
    expect(screen.queryByText("Child")).toBeNull();
    fireEvent.keyDown(parent().querySelector("[data-grid-lead-cell]")!, {
      key: "ArrowRight",
    });
    expect(row(secondId)).toBeVisible();
    mounted.unmount();
    mountProjectArtifactList("group=none", source);
    expect(row(secondId)).toBeVisible();
    expect(row(firstId)).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the favorite in its one utility track and no header select-all", () => {
    mountProjectArtifactList();
    const grid = screen.getByRole("treegrid");
    const first = row(firstId);
    const star = within(first).getByRole("button", {
      name: "Add First to favorites",
    });
    expect(star.closest('[aria-colindex="1"]')).not.toBeNull();
    expect(first.querySelector("[data-grid-lead-cell]")).toHaveAttribute(
      "aria-colindex",
      "2"
    );
    expect(first.getAttribute("style")).not.toMatch(DUPLICATE_FAVORITE_TRACKS);
    expect(
      within(grid).queryByRole("checkbox", { name: SELECT_ALL_NAME })
    ).toBeNull();
    expect(within(grid).queryAllByRole("checkbox")).toHaveLength(0);
  });

  it("keeps keyboard Inside placement and focuses the new parent's handle", async () => {
    const source = {
      ...tree,
      nodes: [
        { root: artifact(firstId, "Target"), children: [] },
        { root: artifact(secondId, "Moved"), children: [] },
      ],
    };
    mountProjectArtifactList("group=none", source);
    const movedHandle = within(row(secondId)).getByRole("button", {
      name: manualReorderHandleLabel("Moved"),
    });
    act(() => movedHandle.focus());
    fireEvent.keyDown(movedHandle, { ctrlKey: true, key: "ArrowRight" });
    await waitFor(() => expect(mocks.placement).toHaveBeenCalledTimes(1));
    expect(mocks.placement).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceArtifactIds: [secondId],
        targetArtifactId: firstId,
      })
    );
    expect(
      within(row(firstId)).getByRole("button", {
        name: manualReorderHandleLabel("Target"),
      })
    ).toHaveFocus();
  });

  it("keeps pointer Inside placement through collapse and remount", async () => {
    const initial = {
      ...tree,
      nodes: [
        { root: artifact(firstId, "Target"), children: [] },
        { root: artifact(secondId, "Moved"), children: [] },
      ],
    };
    const mounted = mountProjectArtifactList("group=none", initial);
    const transfer = createDragTransfer();
    vi.spyOn(row(firstId), "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ height: 100, y: 0 })
    );
    fireDragWithCoordinates(
      rowDragHandle(row(secondId)),
      "dragstart",
      0,
      0,
      transfer
    );
    fireDragWithCoordinates(row(firstId), "dragover", 40, 50, transfer);
    expect(row(firstId)).toHaveAttribute("data-row-drop", "inside");
    fireEvent.drop(row(firstId), { dataTransfer: transfer });
    await waitFor(() => expect(mocks.placement).toHaveBeenCalledOnce());
    expect(mocks.placement).toHaveBeenCalledWith(
      expect.objectContaining({
        position: ProjectArtifactPlacementPosition.Inside,
        sourceArtifactIds: [secondId],
        targetArtifactId: firstId,
      })
    );
    mounted.unmount();

    const placed = {
      ...tree,
      nodes: [
        {
          root: artifact(firstId, "Target"),
          children: [childArtifact(secondId, "Moved", firstId, 1)],
        },
      ],
    };
    const firstRead = mountProjectArtifactList("group=none", placed);
    if (row(firstId).getAttribute("aria-expanded") === "true") {
      fireEvent.click(
        within(row(firstId)).getByRole("button", { name: "Collapse row" })
      );
    }
    expect(screen.queryByText("Moved")).toBeNull();
    firstRead.unmount();
    mountProjectArtifactList("group=none", placed);
    expect(row(firstId)).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(
      within(row(firstId)).getByRole("button", { name: "Expand row" })
    );
    expect(row(secondId)).toBeVisible();
  });

  it("keeps the drag preview chip separate from stationary rows", () => {
    mountProjectArtifactList();
    const source = row(firstId);
    const neighbor = row(secondId);
    const transfer = createDragTransfer();
    fireDragWithCoordinates(
      rowDragHandle(source),
      "dragstart",
      12,
      24,
      transfer
    );
    const chip = screen.getByTestId("drag-preview-chip");
    const startLeft = Number.parseFloat(chip.style.left);
    vi.spyOn(neighbor, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ height: 40, y: 100 })
    );
    fireDragWithCoordinates(neighbor, "dragover", 312, 139, transfer);
    expect(chip).toHaveTextContent("First");
    expect(Number.parseFloat(chip.style.left) - startLeft).toBe(300);
    expect(chip).toHaveStyle({ top: "139px" });
    expect(source).toHaveAttribute("data-dragging", "true");
    expect(source.style.transform).toBe("");
    expect(neighbor.style.transform).toBe("");
    expect(neighbor).toHaveAttribute("data-row-drop", "after");
    expect(transfer.setDragImage).toHaveBeenCalledOnce();
  });
});

function row(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    `[data-grid-row-id="${id}"]`
  );
  if (!element) {
    throw new Error(`Expected rendered row ${id}`);
  }
  return element;
}

function fireDragWithCoordinates(
  element: HTMLElement,
  type: string,
  clientX: number,
  clientY: number,
  dataTransfer: Record<string, unknown>
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    clientX: { value: clientX },
    clientY: { value: clientY },
    dataTransfer: { value: dataTransfer },
  });
  fireEvent(element, event);
}

function createDragTransfer() {
  const types: string[] = [];
  return {
    dropEffect: "none",
    effectAllowed: "none",
    getData: () => "",
    setData: vi.fn(),
    setDragImage: vi.fn(),
    types,
  };
}
