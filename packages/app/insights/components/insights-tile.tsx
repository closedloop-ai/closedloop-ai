"use client";

import { BranchKpiState } from "@repo/api/src/types/branch";
import { Button } from "@repo/design-system/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
} from "@repo/design-system/components/ui/card";
import {
  GripVerticalIcon,
  Maximize2Icon,
  PencilIcon,
  PinIcon,
  Trash2Icon,
} from "lucide-react";
import type { ReactNode } from "react";
import { ConnectGitHubIndicator } from "../../branches/components/connect-github-indicator";
import type { GitHubConnectTarget } from "../../github/lib/github-connect-target";
import { GatedMetricIndicatorVariant } from "../../shared/components/gated-metric-indicator";
import type { InsightsTileAvailability } from "../lib/tile-availability";
import {
  type ChartTileDescriptor,
  type TileDescriptor,
  TileKind,
} from "../lib/tile-catalog";
import { InfoTip } from "./info-tip";
import { KpiMetricTile } from "./kpi-stat-tile";
import { ExpandableWidget } from "./overview/expandable-widget";
import { ResizeButtons } from "./resize-buttons";
import {
  InsightsChartContent,
  type InsightsSectionData,
  selectKpi,
} from "./tile-content";

export function InsightsTile({
  tile,
  sections,
  comparisonSections,
  comparisonLabel,
  pinned,
  onTogglePin,
  onEditTile,
  onResizeWidth,
  showDragHandle = false,
  showResizeControls = false,
  variant = "compact",
  availability,
  githubConnect,
  loading = false,
  notice,
  withSupportingCopy = false,
}: {
  tile: TileDescriptor;
  sections: InsightsSectionData;
  comparisonSections?: InsightsSectionData;
  comparisonLabel?: string;
  pinned: boolean;
  onTogglePin?: (id: string) => void;
  onEditTile?: (id: string) => void;
  onResizeWidth?: (id: string, width: number) => void;
  showDragHandle?: boolean;
  showResizeControls?: boolean;
  variant?: "compact" | "section";
  availability?: InsightsTileAvailability;
  githubConnect?: GitHubConnectTarget;
  loading?: boolean;
  withSupportingCopy?: boolean;
  notice?: ReactNode;
}) {
  const isSection = variant === "section";
  if (tile.kind === TileKind.Kpi) {
    return (
      <KpiMetricTile
        availabilityDetail={renderTileAvailabilityDetail({
          availability,
          githubConnect,
        })}
        kpi={selectKpi(tile, sections)}
        loading={loading}
        onEditTile={onEditTile}
        onResizeWidth={onResizeWidth}
        onTogglePin={onTogglePin}
        pinned={pinned}
        polarity={tile.polarity}
        showDragHandle={showDragHandle}
        showResizeControls={showResizeControls}
        tileId={tile.id}
        title={tile.title}
        unitLabel={tile.unitLabel}
      />
    );
  }

  return (
    <ChartTile
      bodyOverride={renderTileAvailabilityOverride({
        availability,
        githubConnect,
        withSupportingCopy,
      })}
      comparisonLabel={comparisonLabel}
      comparisonSections={comparisonSections}
      isSection={isSection}
      notice={notice}
      onEditTile={onEditTile}
      onResizeWidth={onResizeWidth}
      onTogglePin={onTogglePin}
      pinned={pinned}
      sections={sections}
      showDragHandle={showDragHandle}
      showResizeControls={showResizeControls}
      tile={tile}
    />
  );
}

function ChartTile({
  tile,
  sections,
  comparisonSections,
  comparisonLabel,
  bodyOverride,
  isSection,
  pinned,
  onTogglePin,
  onEditTile,
  onResizeWidth,
  showDragHandle,
  showResizeControls,
  notice,
}: {
  tile: ChartTileDescriptor;
  sections: InsightsSectionData;
  comparisonSections?: InsightsSectionData;
  comparisonLabel?: string;
  bodyOverride: ReactNode;
  isSection: boolean;
  pinned: boolean;
  onTogglePin?: (id: string) => void;
  onEditTile?: (id: string) => void;
  onResizeWidth?: (id: string, width: number) => void;
  showDragHandle: boolean;
  showResizeControls: boolean;
  notice?: ReactNode;
}) {
  const title = tile.title;
  const controls = ({
    expandButton,
    isExpanded = false,
    collapse,
  }: {
    expandButton?: ReactNode;
    isExpanded?: boolean;
    collapse?: () => void;
  } = {}) => (
    <div className="relative z-[10000] flex shrink-0 items-center gap-0.5 rounded-md border bg-background/95 p-0.5 opacity-0 touch:opacity-100 shadow-sm transition-opacity focus-within:opacity-100 group-hover:opacity-100">
      {showDragHandle && !isExpanded ? (
        <GripVerticalIcon className="insights-drag-handle size-4 shrink-0 cursor-move text-muted-foreground" />
      ) : null}
      {showResizeControls && onResizeWidth && !isExpanded ? (
        <ResizeButtons onResize={(width) => onResizeWidth(tile.id, width)} />
      ) : null}
      {onEditTile ? (
        <Button
          aria-label="Edit widget"
          className="insights-widget-control size-6 shrink-0"
          onClick={(event) => {
            event.stopPropagation();
            onEditTile(tile.id);
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          size="icon"
          type="button"
          variant="ghost"
        >
          <PencilIcon className="size-3.5" />
        </Button>
      ) : null}
      <InfoTip tileId={tile.id} />
      {onTogglePin ? (
        <Button
          aria-label={pinned ? "Remove widget" : "Pin tile"}
          aria-pressed={pinned}
          className="insights-widget-control size-6 shrink-0"
          onClick={(event) => {
            event.stopPropagation();
            if (pinned && isExpanded) {
              collapse?.();
            }
            onTogglePin(tile.id);
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          size="icon"
          variant="ghost"
        >
          {pinned ? (
            <Trash2Icon className="size-3.5" />
          ) : (
            <PinIcon className="size-3.5" />
          )}
        </Button>
      ) : null}
      {expandButton}
    </div>
  );

  const card = (headerControls: ReactNode) => (
    <Card className="flex h-full flex-col overflow-hidden">
      <CardHeader
        className={
          isSection
            ? "flex flex-row items-center justify-between gap-2 space-y-0 px-6"
            : "flex flex-row items-center justify-between gap-2 space-y-0 border-b px-3 py-2"
        }
      >
        <div className="flex min-w-0 items-center gap-1">
          <span
            className={
              isSection
                ? "truncate font-semibold text-[var(--foreground)] text-xl tracking-tight"
                : "truncate font-medium text-sm"
            }
          >
            {title}
          </span>
        </div>
        {headerControls}
      </CardHeader>
      {notice}
      <CardContent
        className={isSection ? "min-h-0 flex-1 px-6" : "min-h-0 flex-1 p-3"}
      >
        {bodyOverride ?? (
          <InsightsChartContent
            comparisonLabel={comparisonLabel}
            comparisonSections={comparisonSections}
            sections={sections}
            tile={tile}
          />
        )}
      </CardContent>
    </Card>
  );

  return (
    <ExpandableWidget
      className="h-full"
      contentClassName="h-full"
      title={title}
      titleInContent
    >
      {({ expand, collapse, isExpanded }) =>
        card(
          controls({
            isExpanded,
            collapse,
            expandButton: isExpanded ? null : (
              <Button
                aria-label={`Expand ${title}`}
                className="insights-widget-control size-6 shrink-0"
                onClick={(event) => {
                  event.stopPropagation();
                  expand();
                }}
                onMouseDown={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
                size="icon"
                type="button"
                variant="ghost"
              >
                <Maximize2Icon className="size-3.5" />
              </Button>
            ),
          })
        )
      }
    </ExpandableWidget>
  );
}

export function renderTileAvailabilityDetail({
  availability,
  githubConnect,
  withSupportingCopy = false,
}: {
  availability: InsightsTileAvailability | undefined;
  githubConnect: GitHubConnectTarget | undefined;
  withSupportingCopy?: boolean;
}): ReactNode {
  if (!availability || availability.state === BranchKpiState.Available) {
    return null;
  }
  if (availability.state === BranchKpiState.Gated) {
    return (
      <ConnectGitHubIndicator
        connect={githubConnect}
        variant={GatedMetricIndicatorVariant.Card}
        withSupportingCopy={withSupportingCopy}
      />
    );
  }
  return TILE_UNAVAILABLE_MESSAGE;
}

export function renderTileAvailabilityOverride({
  availability,
  githubConnect,
  withSupportingCopy = false,
}: {
  availability: InsightsTileAvailability | undefined;
  githubConnect: GitHubConnectTarget | undefined;
  withSupportingCopy?: boolean;
}): ReactNode {
  if (!availability || availability.state === BranchKpiState.Available) {
    return null;
  }
  if (availability.state === BranchKpiState.Gated) {
    return (
      <div className="grid h-full min-h-24 place-items-center px-3">
        <ConnectGitHubIndicator
          connect={githubConnect}
          variant={
            withSupportingCopy
              ? GatedMetricIndicatorVariant.Card
              : GatedMetricIndicatorVariant.Centered
          }
          withSupportingCopy={withSupportingCopy}
        />
      </div>
    );
  }
  return (
    <div className="grid h-full min-h-24 place-items-center px-3 text-center text-muted-foreground text-xs">
      {TILE_UNAVAILABLE_MESSAGE}
    </div>
  );
}

const TILE_UNAVAILABLE_MESSAGE =
  "This GitHub metric is unavailable for the selected scope.";
