import { ProductGridTableV2 } from "@repo/app/shared/components/product-grid-table-v2";
import { GridRowDragHandle } from "@repo/design-system/components/ui/grid-row-drag-handle";
import { GRID_TABLE_V2_FAVORITE_TRACK } from "@repo/design-system/lib/grid-table-v2-constants";
import { GridTableV2Mode } from "@repo/design-system/lib/grid-table-v2-types";
import { useState } from "react";
import {
  COLUMNS,
  DATA_COLUMN_WIDTH_PX,
  type GridStoryRow,
  LEAD_COLUMN_WIDTH_PX,
  ROWS,
} from "../grid-table-v2-story-model";

export type LeadingRailDemoProps = {
  showHandle: boolean;
};

export function LeadingRailDemo({ showHandle }: LeadingRailDemoProps) {
  const [favorites, setFavorites] = useState(() => new Set<string>());
  return (
    <div className="w-full overflow-x-auto">
      <ProductGridTableV2<GridStoryRow>
        columns={COLUMNS}
        favorite={{
          favoriteIds: favorites,
          getArtifactId: (row) => row.id,
          getItemLabel: (row) => row.title,
          onChange: (row, favorited) =>
            setFavorites((current) => {
              const next = new Set(current);
              if (favorited) {
                next.add(row.id);
              } else {
                next.delete(row.id);
              }
              return next;
            }),
        }}
        getRowId={(row) => row.id}
        gridTemplateColumns={`${GRID_TABLE_V2_FAVORITE_TRACK} ${LEAD_COLUMN_WIDTH_PX}px repeat(${COLUMNS.length}, ${DATA_COLUMN_WIDTH_PX}px)`}
        items={[...ROWS]}
        leadingLabel="Name"
        mode={GridTableV2Mode.Expanded}
        renderCell={(columnId, row) => {
          const value: Record<string, string> = {
            owner: row.owner,
            status: row.status,
            type: row.type,
            updated: row.updated,
          };
          return value[columnId] ?? null;
        }}
        renderLead={(row) => `${row.slug} ${row.title}`}
        rowHandle={
          showHandle
            ? {
                renderHandle: (row) => (
                  <GridRowDragHandle
                    aria-label={`Drag to reorder ${row.slug}`}
                    className="opacity-0 focus-visible:opacity-100 group-hover/row:opacity-100"
                  />
                ),
              }
            : undefined
        }
      />
    </div>
  );
}
