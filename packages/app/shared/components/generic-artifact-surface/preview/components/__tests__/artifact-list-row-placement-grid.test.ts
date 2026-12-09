import { describe, expect, it, vi } from "vitest";
import { genericArtifacts } from "../../fixtures";
import type { ArtifactHierarchyDropPlacement } from "../artifact-hierarchy";
import { artifactRowPlacementGridProps } from "../artifact-list-row-placement-grid";
import type { ArtifactListRowPlacementPort } from "../artifact-list-shell-content";

const [SOURCE, TARGET] = genericArtifacts;
if (!(SOURCE && TARGET)) {
  throw new Error("expected two fixture artifacts");
}

function gridProps(sortActive: boolean) {
  const port: ArtifactListRowPlacementPort = {
    canDrop: vi.fn(() => true),
    enabled: true,
    offered: true,
    onDrop: vi.fn(),
  };
  const props = artifactRowPlacementGridProps({
    canDragRow: () => true,
    dropAvailable: true,
    groupDropOffered: false,
    hostOwnsHandle: false,
    onRangeDrag: undefined,
    rowPlacement: port,
    selectedIds: new Set(),
    sortActive,
  });
  return { port, props };
}

describe("artifact grid row drops under a sort", () => {
  it.each(["before", "after"] as const)(
    "refuses a drop %s a row while sorted and never reaches the host",
    (placement: ArtifactHierarchyDropPlacement) => {
      const { port, props } = gridProps(true);

      expect(props.canDropOnRow?.(SOURCE, TARGET, placement)).toBe(false);
      props.onRowDrop?.(SOURCE, TARGET, placement);

      expect(port.canDrop).not.toHaveBeenCalled();
      expect(port.onDrop).not.toHaveBeenCalled();
    }
  );

  it("passes a nest through to the host while sorted, with a live handle", () => {
    const { port, props } = gridProps(true);

    expect(props.canDropOnRow?.(SOURCE, TARGET, "inside")).toBe(true);
    props.onRowDrop?.(SOURCE, TARGET, "inside");

    expect(port.onDrop).toHaveBeenCalledExactlyOnceWith(
      SOURCE,
      TARGET,
      "inside",
      new Set()
    );
    expect(props.rowDrag?.renderHandle?.(SOURCE)).toBeUndefined();
    expect(props.rowDrag?.handleTabStop).toBe(false);
  });

  it.each(["before", "after", "inside"] as const)(
    "passes a drop %s a row through to the host while unsorted",
    (placement: ArtifactHierarchyDropPlacement) => {
      const { port, props } = gridProps(false);

      expect(props.canDropOnRow?.(SOURCE, TARGET, placement)).toBe(true);
      props.onRowDrop?.(SOURCE, TARGET, placement);

      expect(port.onDrop).toHaveBeenCalledOnce();
    }
  );

  it.each([false, true])(
    "shows no handle where no drop lands (sorted: %s)",
    (sortActive) => {
      const props = artifactRowPlacementGridProps({
        canDragRow: () => true,
        dropAvailable: false,
        groupDropOffered: false,
        hostHandle: () => null,
        hostOwnsHandle: true,
        onRangeDrag: undefined,
        rowPlacement: {
          canDrop: () => true,
          enabled: false,
          offered: true,
          onDrop: vi.fn(),
        },
        selectedIds: new Set(),
        sortActive,
      });

      expect(props.rowDrag?.renderHandle?.(SOURCE)).toBeNull();
    }
  );
});
