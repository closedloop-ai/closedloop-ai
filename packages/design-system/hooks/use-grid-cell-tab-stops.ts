"use client";

import {
  type GridCellTabStopController,
  suppressGridCellTabStops,
} from "@closedloop-ai/design-system/lib/grid-cell-tab-stops";
import { useCallback, useRef } from "react";

export function useGridCellTabStops(enabled: boolean) {
  const controller = useRef<GridCellTabStopController | null>(null);
  return useCallback(
    (gridBody: HTMLDivElement | null) => {
      controller.current?.dispose();
      controller.current =
        gridBody && enabled ? suppressGridCellTabStops(gridBody) : null;
    },
    [enabled]
  );
}
