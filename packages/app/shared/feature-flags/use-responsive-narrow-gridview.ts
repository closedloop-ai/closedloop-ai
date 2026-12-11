"use client";

import { useViewportWidth } from "@repo/design-system/hooks/use-media-query";
import { GRID_TABLE_V2_NARROW_VIEWPORT_MAX_WIDTH } from "@repo/design-system/lib/grid-table-v2-responsive";

/** Whether the current viewport is phone-width (PRD-727 narrow list). */
export function useProductNarrowGridview(): boolean {
  const viewportWidth = useViewportWidth();
  return (
    viewportWidth !== null &&
    viewportWidth <= GRID_TABLE_V2_NARROW_VIEWPORT_MAX_WIDTH
  );
}
