"use client";

import { FIRST_COLUMN_INDEX } from "@closedloop-ai/design-system/lib/grid-table-aria";
import { GRID_NAV_CELL_ROLE } from "@closedloop-ai/design-system/lib/grid-table-navigation";
import {
  buildChromeRowProps,
  type GridChromeCellProps,
  NAVIGABLE_CHROME_CELL_CLASS,
} from "@closedloop-ai/design-system/lib/grid-table-v2-chrome-rows";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import type { ReactNode } from "react";
import { GroupSectionHeader } from "./group-section-header";

export function GridTableV2SectionHeaderRow({
  className,
  columnCount,
  count,
  icon,
  isContinued,
  isOpen,
  label,
  navigation,
  onToggle,
  pinLabel = false,
  staticTableSemantics = false,
}: {
  className: string;
  columnCount: number;
  count?: number;
  icon?: ReactNode;
  isContinued?: boolean;
  isOpen: boolean;
  label: string;
  navigation?: { rowId: string; cellProps: GridChromeCellProps };
  onToggle: () => void;
  /** Pins the band label with the identity column (ISS-14493 IL-29). */
  pinLabel?: boolean;
  staticTableSemantics?: boolean;
}) {
  return (
    <div data-grid-group-header="" role="row" {...(navigation ? buildChromeRowProps(navigation.rowId) : undefined)}>
      <div
        aria-colindex={FIRST_COLUMN_INDEX}
        aria-colspan={columnCount}
        className={cn(navigation && NAVIGABLE_CHROME_CELL_CLASS)}
        role={staticTableSemantics ? "cell" : GRID_NAV_CELL_ROLE}
        {...navigation?.cellProps}
      >
        <GroupSectionHeader
          className={className}
          count={count}
          icon={icon}
          isContinued={isContinued}
          isOpen={isOpen}
          label={label}
          onToggle={onToggle}
          pinLabel={pinLabel}
        />
      </div>
    </div>
  );
}
