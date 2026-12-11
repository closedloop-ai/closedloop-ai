"use client";

import type { ReactNode } from "react";

export type GridTableV2LeadingRailHandle<T> = {
  renderHandle?: (item: T) => ReactNode;
};

export function GridTableV2LeadingRail({
  children,
  handle,
}: {
  children?: ReactNode;
  handle?: ReactNode;
}) {
  if (handle === null || handle === undefined) {
    return (
      <span className="flex h-full w-full items-center">
        <span className="h-full w-9 shrink-0 [&_[data-table-favorite]]:pl-3">
          {children}
        </span>
      </span>
    );
  }
  return (
    <span className="flex h-full w-full items-center">
      <span className="flex h-full w-4 shrink-0 items-center justify-center [&_[data-grid-row-drag-handle]]:w-4">
        {handle}
      </span>
      <span className="h-full w-5 shrink-0 pr-1">{children}</span>
    </span>
  );
}
