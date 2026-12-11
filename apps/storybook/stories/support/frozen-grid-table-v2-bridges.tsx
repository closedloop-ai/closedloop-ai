"use client";

import { ProductGridTableV2CardCompatibilityBody } from "@repo/app/shared/components/product-grid-table-v2-card-compatibility";
import {
  GridTableListSurface,
  type GridTableListSurfaceMode,
} from "@repo/design-system/components/ui/grid-table-list-surface";
import { GridTableV2 } from "@repo/design-system/components/ui/grid-table-v2";
import { useContainerWidth } from "@repo/design-system/hooks/use-container-width";
import { CARD_FALLBACK_BREAKPOINT } from "@repo/design-system/lib/column-order";
import type {
  GridTableV2Column,
  GridTableV2Props,
} from "@repo/design-system/lib/grid-table-v2-types";
import type { ComponentProps, ReactNode } from "react";

export function FrozenGridTableListSurface(
  props: ComponentProps<typeof GridTableListSurface>
) {
  const { ref, width } = useContainerWidth<HTMLDivElement>();
  const mode: GridTableListSurfaceMode =
    width < CARD_FALLBACK_BREAKPOINT ? "compact" : "expanded";
  return (
    <div className="w-full" ref={ref}>
      <GridTableListSurface {...props} mode={mode} />
    </div>
  );
}

export function FrozenGridTableV2<T>({
  cardRender,
  ...props
}: GridTableV2Props<T> & {
  cardRender: (item: T, columns: readonly GridTableV2Column[]) => ReactNode;
}) {
  if (props.mode !== "compact") {
    return <GridTableV2<T> {...props} />;
  }
  return (
    <div className="w-full">
      <ProductGridTableV2CardCompatibilityBody
        compatibility={{ render: cardRender }}
        props={props}
      />
    </div>
  );
}
