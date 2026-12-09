"use client";

import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { useContainerWidth } from "@repo/design-system/hooks/use-container-width";
import { resolveColumnLayout } from "@repo/design-system/lib/column-layout";
import { CARD_FALLBACK_BREAKPOINT } from "@repo/design-system/lib/column-order";
import { createColumnRegistry } from "@repo/design-system/lib/column-registry";
import {
  GRID_TABLE_V2_ADD_FIELD_TRACK,
  GRID_TABLE_V2_FAVORITE_TRACK,
} from "@repo/design-system/lib/grid-table-v2-constants";
import type { CSSProperties, ReactNode } from "react";
import { artifactLeadTrack } from "../../shared/components/generic-artifact-surface/preview/components/artifact-lead-track";
import { genericArtifactColumns } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { ListSurfaceLayoutToggleControl } from "../../shared/components/list-surface-toolbar-parts";
import { LoadingPlaceholderSlot } from "../../shared/components/loading-placeholder-slot";
import { ARTIFACT_IDENTITY_COLUMN_WIDTH_PX } from "../../shared/lib/column-width";
import { PROJECT_DUE_DATE_COLUMN } from "../lib/project-artifact-due-date-column";
import {
  PROJECT_COMMON_COLUMNS,
  PROJECT_HIERARCHY,
} from "../lib/project-artifact-list-helpers";
import { ProjectArtifactSummaryLoading } from "./project-artifact-summary";
import { ProjectArtifactsLoading } from "./project-artifacts-loading";

export function ProjectDetailArtifactsLoading({ tabs }: { tabs: ReactNode }) {
  const { ref, width } = useContainerWidth<HTMLDivElement>();
  const compact = width < CARD_FALLBACK_BREAKPOINT;
  return (
    <div
      className="flex min-h-0 flex-1 list-loading-shimmer flex-col overflow-hidden [&_[data-slot=skeleton]]:bg-muted"
      ref={ref}
    >
      <div className="border-b px-4 py-3">
        <div className="flex flex-col gap-2">
          <div className="flex min-w-min flex-wrap items-center gap-2">
            {tabs}
            <Skeleton
              aria-hidden
              className="h-8 rounded-md"
              style={TOOLBAR_BAR_SIZES.filters}
            />
            <div aria-hidden className="ml-auto flex items-center gap-2">
              <LoadingPlaceholderSlot>
                <ListSurfaceLayoutToggleControl
                  iconOnly
                  onChange={ignoreLayoutChange}
                  value="list"
                />
              </LoadingPlaceholderSlot>
              <Skeleton
                className="h-8 rounded-md"
                style={TOOLBAR_BAR_SIZES.savedViews}
              />
              <Skeleton
                className="h-8 rounded-md"
                style={TOOLBAR_BAR_SIZES.view}
              />
            </div>
          </div>
          <div aria-hidden className="-mx-4">
            <div className="flex flex-wrap items-center gap-1 px-4 pb-2">
              <Skeleton className="h-[26px] w-[162px] rounded-md" />
            </div>
          </div>
        </div>
      </div>
      <div
        aria-busy="true"
        className="min-h-0 flex-1 overflow-auto"
        data-testid="project-page-loading"
      >
        <div aria-hidden inert>
          <ProjectArtifactSummaryLoading />
          {compact ? (
            <div className="border-t">
              <ProjectArtifactsLoading announce={false} />
            </div>
          ) : (
            <div className="min-w-fit border-t">
              <div
                className="grid h-[35px] min-w-fit border-b"
                style={TRACKS_STYLE}
              >
                {HEADER_LABEL_WIDTHS.map((width, index) => (
                  <div
                    className={`flex items-center ${index === 0 ? "justify-center" : "px-3"}`}
                    // biome-ignore lint/suspicious/noArrayIndexKey: a fixed placeholder list
                    key={index}
                  >
                    {width ? <Skeleton className={`h-3 ${width}`} /> : null}
                  </div>
                ))}
              </div>
              {ROW_IDS.map((rowId) => (
                <div
                  className="grid h-11 min-w-fit items-center border-b"
                  key={rowId}
                  style={TRACKS_STYLE}
                >
                  {CELL_WIDTHS.map((width, index) => (
                    <div
                      className={index === 0 ? "flex justify-center" : "px-3"}
                      // biome-ignore lint/suspicious/noArrayIndexKey: a fixed placeholder list
                      key={index}
                    >
                      {width ? <Skeleton className={`h-3 ${width}`} /> : null}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <div aria-hidden className="flex shrink-0 border-t px-4 py-3">
        <div className="flex w-full items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Skeleton className="h-8 w-[100px] rounded-md" />
            <Skeleton className="h-3 w-12" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-8 w-[84px] rounded-md" />
            <Skeleton className="h-9 w-9 rounded-md" />
            <Skeleton className="h-8 w-[60px] rounded-md" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function projectDetailLoadingTracks(
  statusWidthPx = PROJECT_LOADING_STATUS_TRACK_PX
): string {
  const commonColumnIds: readonly string[] = PROJECT_COMMON_COLUMNS;
  return resolveColumnLayout(
    createColumnRegistry(
      [...genericArtifactColumns, PROJECT_DUE_DATE_COLUMN].filter((column) =>
        commonColumnIds.includes(column.id)
      )
    ),
    {
      columnOrder: [...PROJECT_COMMON_COLUMNS],
      columnWidths: { status: statusWidthPx },
    },
    {
      leadingTracks: [
        GRID_TABLE_V2_FAVORITE_TRACK,
        artifactLeadTrack(
          ARTIFACT_IDENTITY_COLUMN_WIDTH_PX,
          true,
          PROJECT_HIERARCHY.maxVisibleLevels
        ),
      ],
      trailingTracks: [GRID_TABLE_V2_ADD_FIELD_TRACK],
    }
  ).gridTemplateColumns;
}

const PROJECT_LOADING_STATUS_TRACK_PX = 172;
const TRACKS_STYLE: CSSProperties = {
  gridTemplateColumns: projectDetailLoadingTracks(),
};
const TOOLBAR_BAR_SIZES = {
  filters: { width: 138 },
  savedViews: { width: 120 },
  view: { width: 74 },
} as const satisfies Record<string, CSSProperties>;
const HEADER_LABEL_WIDTHS = [
  "",
  "w-10",
  "w-10",
  "w-10",
  "w-14",
  "w-12",
  "w-8",
  "",
];
const CELL_WIDTHS = [
  "",
  "w-3/4",
  "w-2/3",
  "w-3/4",
  "w-1/3",
  "w-2/3",
  "w-1/2",
  "",
];
const ROW_IDS = ["row-a", "row-b", "row-c", "row-d", "row-e", "row-f"];

function ignoreLayoutChange() {
  return undefined;
}
