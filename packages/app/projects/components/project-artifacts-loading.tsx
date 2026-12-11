"use client";

import { useContainerWidth } from "@repo/design-system/hooks/use-container-width";
import { CARD_FALLBACK_BREAKPOINT } from "@repo/design-system/lib/column-order";
import { LEAD_CELL_COLUMN_KEY } from "@repo/design-system/lib/grid-table-v2-rows";
import {
  PagedListLoading,
  PagedListLoadingCompactProvider,
} from "../../shared/components/paged-list-loading";
import { PROJECT_LOADING_LABEL } from "../lib/project-artifact-list-copy";
import { PROJECT_COMMON_COLUMNS } from "../lib/project-artifact-list-helpers";

export function ProjectArtifactsLoading({
  announce = true,
  columnIds = PROJECT_COMMON_COLUMNS,
}: {
  announce?: boolean;
  columnIds?: Iterable<string>;
}) {
  const { ref, width } = useContainerWidth<HTMLDivElement>();
  return (
    <div className="w-full" ref={ref}>
      <PagedListLoadingCompactProvider value={width < CARD_FALLBACK_BREAKPOINT}>
        <PagedListLoading
          columnIds={[LEAD_CELL_COLUMN_KEY, ...columnIds]}
          label={announce ? PROJECT_LOADING_LABEL : undefined}
        />
      </PagedListLoadingCompactProvider>
    </div>
  );
}
