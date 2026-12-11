import { GridRowPrimaryGesture } from "./grid-table-v2-types";

export function resolveGridRowGestures({
  enableRowRangeDrag,
  hasDropHandler,
  hasRangeHandler,
  primaryRowGesture,
  rowDragHandleOnly,
}: {
  enableRowRangeDrag: boolean | undefined;
  hasDropHandler: boolean;
  hasRangeHandler: boolean;
  primaryRowGesture: GridRowPrimaryGesture | undefined;
  rowDragHandleOnly: boolean | undefined;
}): {
  nativeRowDragEnabled: boolean;
  rangeDragEnabled: boolean;
  rangeDragNeedsModifier: boolean;
} {
  const handleOnly = rowDragHandleOnly === true;
  const nativeRowDragEnabled =
    (handleOnly || primaryRowGesture !== GridRowPrimaryGesture.Range) &&
    hasDropHandler;
  const rangeDragEnabled =
    enableRowRangeDrag === true &&
    hasRangeHandler &&
    (handleOnly ||
      primaryRowGesture !== GridRowPrimaryGesture.Drop ||
      nativeRowDragEnabled);
  return {
    nativeRowDragEnabled,
    rangeDragEnabled,
    rangeDragNeedsModifier: nativeRowDragEnabled && !handleOnly,
  };
}
