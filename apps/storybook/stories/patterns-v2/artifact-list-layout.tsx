import { LayoutRegion } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-shell.story-fixtures";
import {
  GridTableListSurface,
  type GridTableListSurfaceMode,
} from "@repo/design-system/components/ui/grid-table-list-surface";

export function ArtifactListLayout({
  className = "h-dvh",
  selectionRail = false,
}: Readonly<{
  className?: string;
  selectionRail?: boolean;
}>) {
  return (
    <div className={`flex min-h-0 flex-col bg-background ${className}`}>
      <LayoutRegion
        className="m-2 h-12 shrink-0"
        label="Page header"
        testId="page-header"
      />
      <GridTableListSurface
        bulkActions={
          selectionRail ? (
            <LayoutRegion
              className="mx-auto my-3 h-14 w-80 max-w-full shrink-0"
              label="Selection rail region"
              testId="selection-rail-region"
            />
          ) : null
        }
        className="min-h-0 flex-1"
        metrics={
          <LayoutRegion
            className="h-28"
            label="Summary cards region"
            testId="summary-region"
          />
        }
        pagination={
          <LayoutRegion
            className="h-10 w-full"
            label="Pagination region"
            testId="pagination-region"
          />
        }
        table={(mode) => (
          <LayoutRegion
            className="m-4 min-h-64"
            label={ROWS_LABEL[mode]}
            testId={`rows-region-${mode}`}
          />
        )}
        toolbar={(mode) => (
          <LayoutRegion
            className="h-9 w-full"
            label={TOOLBAR_LABEL[mode]}
            testId={`toolbar-region-${mode}`}
          />
        )}
      />
    </div>
  );
}

const TOOLBAR_LABEL: Record<GridTableListSurfaceMode, string> = {
  expanded: "Toolbar region",
  compact: "Toolbar region (folded)",
};

const ROWS_LABEL: Record<GridTableListSurfaceMode, string> = {
  expanded: "Table region",
  compact: "Card list region",
};
