"use client";

import type { InsightsSection } from "@repo/api/src/types/insights";
import { useMetricCardHideUnavailable } from "@repo/app/shared/feature-flags/use-metric-card-hide-unavailable";
import { hiddenMetricCardIds } from "@repo/app/shared/lib/metric-card-hide-policy";
import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { LayoutDashboardIcon } from "lucide-react";
import { useMemo } from "react";
import {
  type Layout,
  type LayoutItem,
  Responsive,
  type ResponsiveLayouts,
  useContainerWidth,
  verticalCompactor,
} from "react-grid-layout";
import type { GitHubConnectTarget } from "../../github/lib/github-connect-target";
import type { DashboardPins, GridPosition } from "../hooks/use-dashboard-pins";
import type { InsightsTileAvailability } from "../lib/tile-availability";
import {
  getTile,
  resolveTileVocabulary,
  type TileDescriptor,
  TileKind,
} from "../lib/tile-catalog";
import { InsightsTile, renderTileAvailabilityDetail } from "./insights-tile";
import { isKpiValueAbsent } from "./kpi-stat-tile";
import { type InsightsSectionData, selectKpi } from "./tile-content";

const GRID_COLS = 12;
const MEDIUM_GRID_COLS = 6;
const SMALL_GRID_COLS = 1;
const ROW_HEIGHT = 72;

export function DashboardGrid({
  pins,
  sections,
  comparisonSections,
  comparisonLabel,
  onAddTiles,
  onEditTile,
  availableSections,
  getTileAvailability,
  githubConnect,
  loadingSections,
}: {
  pins: DashboardPins;
  sections: InsightsSectionData;
  comparisonSections?: InsightsSectionData;
  comparisonLabel?: string;
  onAddTiles: () => void;
  onEditTile: (tileId: string) => void;
  availableSections: readonly InsightsSection[];
  getTileAvailability?: (tile: TileDescriptor) => InsightsTileAvailability;
  githubConnect?: GitHubConnectTarget;
  loadingSections?: ReadonlySet<InsightsSection>;
}) {
  const hideUnavailable = useMetricCardHideUnavailable();

  const pinnedTiles = useMemo(
    () =>
      pins.tiles
        .map((id) => getTile(id))
        .filter(
          (tile): tile is TileDescriptor =>
            tile !== undefined && availableSections.includes(tile.section)
        )
        .map(resolveTileVocabulary),
    [pins.tiles, availableSections]
  );
  const hiddenTileIds = useMemo(
    () =>
      hiddenMetricCardIds({
        cards: pinnedTiles.map((tile) => ({
          id: tile.id,
          notComputable:
            tile.kind === TileKind.Kpi &&
            sections[tile.section] !== undefined &&
            !renderTileAvailabilityDetail({
              availability: getTileAvailability?.(tile),
              githubConnect,
            }) &&
            isKpiValueAbsent(selectKpi(tile, sections)?.value),
        })),
        enabled: hideUnavailable,
      }),
    [pinnedTiles, getTileAvailability, githubConnect, sections, hideUnavailable]
  );
  const tiles = useMemo(
    () => pinnedTiles.filter((tile) => !hiddenTileIds.has(tile.id)),
    [pinnedTiles, hiddenTileIds]
  );

  const layouts = useMemo(
    () => ({
      lg: buildLayout(tiles, pins.layout, GRID_COLS),
      md: buildLayout(tiles, pins.layout, MEDIUM_GRID_COLS),
      sm: buildLayout(tiles, pins.layout, SMALL_GRID_COLS),
    }),
    [tiles, pins.layout]
  );
  const layout = layouts.lg;
  const {
    width: containerWidth,
    containerRef,
    mounted,
  } = useContainerWidth({ measureBeforeMount: true });
  const persistLayout = (allLayouts: ResponsiveLayouts) => {
    const lgLayout = allLayouts.lg;
    if (!lgLayout) {
      return;
    }
    const next = mergeVisiblePositions(
      pins.layout,
      toPositions(lgLayout),
      pins.tiles
    );
    if (!positionsEqual(next, pins.layout)) {
      pins.setLayout(next);
    }
  };

  if (tiles.length === 0) {
    return (
      <EmptyState
        action={
          <Button onClick={onAddTiles} size="sm" variant="outline">
            Add metrics
          </Button>
        }
        className="min-h-80 border"
        description="Pin tiles from any section, or add metrics here, to build your dashboard."
        icon={LayoutDashboardIcon}
        title="No pinned tiles yet"
      />
    );
  }

  return (
    <div ref={containerRef}>
      {mounted && (
        <Responsive
          breakpoints={{ lg: 1200, md: 900, sm: 0 }}
          className="insights-dashboard-grid -mx-1 min-h-0"
          cols={{ lg: GRID_COLS, md: MEDIUM_GRID_COLS, sm: SMALL_GRID_COLS }}
          compactor={verticalCompactor}
          dragConfig={{
            bounded: true,
            cancel: ".insights-widget-control",
            handle: ".insights-drag-handle",
          }}
          layouts={layouts}
          margin={[12, 12]}
          onLayoutChange={(_current, allLayouts) => persistLayout(allLayouts)}
          resizeConfig={{ handles: ["e", "se"] }}
          rowHeight={ROW_HEIGHT}
          width={containerWidth}
        >
          {tiles.map((tile) => (
            <div
              className="group relative h-full"
              data-tile-id={tile.id}
              key={tile.id}
            >
              <InsightsTile
                availability={getTileAvailability?.(tile)}
                comparisonLabel={comparisonLabel}
                comparisonSections={
                  pins.getTileSettings(tile.id).comparisonOverlay
                    ? comparisonSections
                    : undefined
                }
                githubConnect={githubConnect}
                loading={loadingSections?.has(tile.section)}
                onEditTile={onEditTile}
                onResizeWidth={(tileId, width) =>
                  pins.setLayout(
                    mergeVisiblePositions(
                      pins.layout,
                      toPositions(
                        layout.map((item) =>
                          item.i === tileId ? { ...item, w: width } : item
                        )
                      ),
                      pins.tiles
                    )
                  )
                }
                onTogglePin={pins.togglePin}
                pinned
                sections={sections}
                showDragHandle
                showResizeControls
                tile={tile}
              />
            </div>
          ))}
        </Responsive>
      )}
    </div>
  );
}

function buildLayout(
  tiles: TileDescriptor[],
  stored: Record<string, GridPosition>,
  cols: number
): Layout {
  if (cols === SMALL_GRID_COLS) {
    return buildSingleColumnLayout(tiles, stored);
  }

  let cursorX = 0;
  let cursorY = 0;
  let rowHeight = 0;
  return tiles.map((tile) => {
    const saved = stored[tile.id];
    if (saved) {
      return { i: tile.id, ...scalePosition(saved, GRID_COLS, cols) };
    }
    const width = scaleWidthToCols(tile.grid.w, GRID_COLS, cols);
    if (cursorX + width > cols) {
      cursorX = 0;
      cursorY += rowHeight;
      rowHeight = 0;
    }
    const item: LayoutItem = {
      i: tile.id,
      x: cursorX,
      y: cursorY,
      w: width,
      h: tile.grid.h,
    };
    cursorX += width;
    rowHeight = Math.max(rowHeight, tile.grid.h);
    return item;
  });
}

function clampWidth(width: number, cols: number): number {
  return Math.min(Math.max(1, width), cols);
}

function scaleValueToCols(value: number, fromCols: number, toCols: number) {
  return Math.max(0, Math.round((value / fromCols) * toCols));
}

function scaleWidthToCols(
  width: number,
  fromCols: number,
  toCols: number
): number {
  return clampWidth(Math.round((width / fromCols) * toCols), toCols);
}

function scalePosition(
  position: GridPosition,
  fromCols: number,
  toCols: number
): GridPosition {
  const w = scaleWidthToCols(position.w, fromCols, toCols);
  const x = Math.min(
    scaleValueToCols(position.x, fromCols, toCols),
    Math.max(0, toCols - w)
  );
  return { ...position, x, w };
}

function toPositions(
  layout: Layout,
  cols = GRID_COLS
): Record<string, GridPosition> {
  const positions: Record<string, GridPosition> = {};
  for (const item of layout) {
    positions[item.i] = scalePosition(
      { x: item.x, y: item.y, w: item.w, h: item.h },
      cols,
      GRID_COLS
    );
  }
  return positions;
}

function positionsEqual(
  left: Record<string, GridPosition>,
  right: Record<string, GridPosition>
): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  for (const key of leftKeys) {
    const a = left[key];
    const b = right[key];
    if (!(a && b)) {
      return false;
    }
    if (a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h) {
      return false;
    }
  }
  return true;
}

const SINGLE_COLUMN_MIN_ROWS = 3;

function buildSingleColumnLayout(
  tiles: TileDescriptor[],
  stored: Record<string, GridPosition>
): Layout {
  const ordered = tiles
    .map((tile, index) => {
      const saved = stored[tile.id];
      const authoredHeight = Math.max(1, saved?.h ?? tile.grid.h);
      return {
        tile,
        index,
        x: saved?.x ?? 0,
        y: saved?.y ?? 0,
        h:
          tile.kind === TileKind.Kpi
            ? authoredHeight
            : Math.max(authoredHeight, SINGLE_COLUMN_MIN_ROWS),
      };
    })
    .sort((a, b) => a.y - b.y || a.x - b.x || a.index - b.index);

  let cursorY = 0;
  return ordered.map(({ tile, h }) => {
    const item: LayoutItem = { i: tile.id, x: 0, y: cursorY, w: 1, h };
    cursorY += h;
    return item;
  });
}

function mergeVisiblePositions(
  saved: Record<string, GridPosition>,
  visible: Record<string, GridPosition>,
  pinnedTileIds: readonly string[]
): Record<string, GridPosition> {
  const pinned = new Set(pinnedTileIds);
  const merged: Record<string, GridPosition> = {};
  for (const [id, position] of Object.entries(saved)) {
    if (pinned.has(id)) {
      merged[id] = position;
    }
  }
  for (const [id, position] of Object.entries(visible)) {
    merged[id] = position;
  }
  return merged;
}
