import { describe, expect, it } from "vitest";
import { resolveGridRowGestures } from "../lib/grid-table-v2-row-gesture";
import { GridRowPrimaryGesture } from "../lib/grid-table-v2-types";

const WIRED = {
  enableRowRangeDrag: true,
  hasDropHandler: true,
  hasRangeHandler: true,
} as const;

describe("resolveGridRowGestures", () => {
  it("drags from the handle and ranges on a plain body press when handle-only", () => {
    expect(
      resolveGridRowGestures({
        ...WIRED,
        primaryRowGesture: undefined,
        rowDragHandleOnly: true,
      })
    ).toEqual({
      nativeRowDragEnabled: true,
      rangeDragEnabled: true,
      rangeDragNeedsModifier: false,
    });
  });

  it("keeps handle-only over a Range primary gesture", () => {
    expect(
      resolveGridRowGestures({
        ...WIRED,
        primaryRowGesture: GridRowPrimaryGesture.Range,
        rowDragHandleOnly: true,
      }).nativeRowDragEnabled
    ).toBe(true);
  });

  it("never drags rows on a Range grid without a handle", () => {
    expect(
      resolveGridRowGestures({
        ...WIRED,
        primaryRowGesture: GridRowPrimaryGesture.Range,
        rowDragHandleOnly: false,
      })
    ).toEqual({
      nativeRowDragEnabled: false,
      rangeDragEnabled: true,
      rangeDragNeedsModifier: false,
    });
  });

  it("ranges only with a modifier on a body-dragged grid", () => {
    expect(
      resolveGridRowGestures({
        ...WIRED,
        primaryRowGesture: GridRowPrimaryGesture.Drop,
        rowDragHandleOnly: undefined,
      })
    ).toEqual({
      nativeRowDragEnabled: true,
      rangeDragEnabled: true,
      rangeDragNeedsModifier: true,
    });
  });

  it("drags nothing without a drop handler and ranges nothing without opt-in", () => {
    expect(
      resolveGridRowGestures({
        enableRowRangeDrag: false,
        hasDropHandler: false,
        hasRangeHandler: true,
        primaryRowGesture: undefined,
        rowDragHandleOnly: true,
      })
    ).toEqual({
      nativeRowDragEnabled: false,
      rangeDragEnabled: false,
      rangeDragNeedsModifier: false,
    });
  });
});
