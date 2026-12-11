"use client";

import { cn } from "@closedloop-ai/design-system/lib/utils";
import { useId, useRef } from "react";
import {
  ACTIVITY_HEATMAP_EMPTY_LEVEL_COLOR,
  ACTIVITY_HEATMAP_RAMP_ALPHA,
} from "./activity-heatmap-colors";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../tooltip";
import type { AnalyticsHeatmapWeek } from "../types";

type ActivityHeatmapProps = {
  weeks: AnalyticsHeatmapWeek[];
  className?: string;
  label?: string;
  valueFormatter?: (count: number) => string;
  accentVar?: string;
};

const CELL_SIZE = 13;
const CELL_GAP = 3;
const COLUMN_STRIDE = CELL_SIZE + CELL_GAP;
const DAYS_PER_WEEK = 7;

const RAMP_ALPHA = ACTIVITY_HEATMAP_RAMP_ALPHA;
const RAMP_LEVELS = RAMP_ALPHA.length;

const WEEKDAY_ROWS = [
  { day: 0, label: "" },
  { day: 1, label: "Mon" },
  { day: 2, label: "" },
  { day: 3, label: "Wed" },
  { day: 4, label: "" },
  { day: 5, label: "Fri" },
  { day: 6, label: "" },
] as const;

function formatEventCount(count: number): string {
  return `${count.toLocaleString()} events`;
}

function parseDate(date: string): Date {
  return new Date(`${date}T12:00:00Z`);
}

function formatDayLabel(date: string): string {
  return parseDate(date).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function cellLevel(count: number, max: number): number {
  if (count <= 0) {
    return 0;
  }
  const t = Math.log(count + 1) / Math.log(Math.max(max, 2) + 1);
  return Math.min(RAMP_LEVELS, 1 + Math.floor(t * (RAMP_LEVELS - 1)));
}

function levelStyle(level: number, accentVar: string) {
  if (level === 0) {
    return { backgroundColor: ACTIVITY_HEATMAP_EMPTY_LEVEL_COLOR };
  }
  return {
    backgroundColor: `color-mix(in oklch, var(${accentVar}) ${
      RAMP_ALPHA[level - 1]! * 100
    }%, transparent)`,
  };
}

type PositionedCell = { date: string; count: number };

function buildGrid(weeks: AnalyticsHeatmapWeek[]): {
  columns: number;
  cellAt: Map<string, PositionedCell>;
  maxCount: number;
  monthLabels: Array<{ column: number; label: string }>;
} {
  const cellAt = new Map<string, PositionedCell>();
  const monthLabels: Array<{ column: number; label: string }> = [];
  let column = 0;
  let maxCount = 0;
  let lastMonth = "";

  for (const week of weeks) {
    const firstCell = week[0];
    if (!firstCell) {
      continue;
    }
    const startWeekday = parseDate(firstCell.date).getUTCDay();
    for (let i = 0; i < week.length; i++) {
      const cell = week[i]!;
      const weekday = (startWeekday + i) % DAYS_PER_WEEK;
      const wrapped = i > 0 && weekday === 0;
      if (wrapped) {
        column += 1;
      }
      cellAt.set(`${column}:${weekday}`, cell);
      maxCount = Math.max(maxCount, cell.count);
    }
    const month = parseDate(firstCell.date).toLocaleString("en-US", {
      month: "short",
      timeZone: "UTC",
    });
    if (month !== lastMonth) {
      monthLabels.push({ column, label: month });
      lastMonth = month;
    }
    column += 1;
  }

  return { columns: column, cellAt, maxCount, monthLabels };
}

export function ActivityHeatmap({
  weeks,
  className,
  label = "Activity by day",
  valueFormatter = formatEventCount,
  accentVar = "--primary",
}: ActivityHeatmapProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const { columns, cellAt, maxCount, monthLabels } = buildGrid(weeks);
  const effectiveMax = Math.max(1, maxCount);

  let firstFocusableKey = "";
  for (let c = 0; c < columns && !firstFocusableKey; c++) {
    for (const { day } of WEEKDAY_ROWS) {
      if (cellAt.has(`${c}:${day}`)) {
        firstFocusableKey = `${c}:${day}`;
        break;
      }
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const delta = arrowDelta(event.key);
    if (!delta) {
      return;
    }
    const active = globalThis.document.activeElement as HTMLElement | null;
    const col = Number(active?.dataset.col);
    const day = Number(active?.dataset.day);
    if (Number.isNaN(col) || Number.isNaN(day)) {
      return;
    }
    const next = nextFocusable(cellAt, columns, col, day, delta);
    if (next) {
      event.preventDefault();
      gridRef.current
        ?.querySelector<HTMLElement>(
          `[data-col="${next.col}"][data-day="${next.day}"]`
        )
        ?.focus();
    }
  };

  return (
    <TooltipProvider delayDuration={100}>
      <div className={cn("space-y-3", className)}>
        <div className="relative ml-8 h-4">
          {monthLabels.map((item) => (
            <span
              className="absolute text-muted-foreground text-xs"
              key={`${item.label}-${item.column}`}
              style={{ left: item.column * COLUMN_STRIDE }}
            >
              {item.label}
            </span>
          ))}
        </div>
        <span className="sr-only" id={labelId}>
          {label}
        </span>
        <div
          aria-labelledby={labelId}
          className="flex gap-2"
          onKeyDown={handleKeyDown}
          ref={gridRef}
          role="grid"
        >
          <div aria-hidden="true" className="flex flex-col gap-[3px]">
            {WEEKDAY_ROWS.map((row) => (
              <div
                className="flex items-center justify-end pr-1 text-muted-foreground text-xs"
                key={row.day}
                style={{ height: CELL_SIZE, width: 28 }}
              >
                {row.label}
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-[3px]">
            {WEEKDAY_ROWS.map((row) => (
              <div className="flex gap-[3px]" key={row.day} role="row">
                {Array.from({ length: columns }, (_, columnIndex) => {
                  const key = `${columnIndex}:${row.day}`;
                  const cell = cellAt.get(key);
                  if (!cell) {
                    return (
                      <div
                        aria-hidden="true"
                        key={key}
                        style={{ width: CELL_SIZE, height: CELL_SIZE }}
                      />
                    );
                  }
                  const level = cellLevel(cell.count, effectiveMax);
                  const readout = `${formatDayLabel(cell.date)}: ${valueFormatter(
                    cell.count
                  )}`;
                  return (
                    <Tooltip key={key}>
                      <TooltipTrigger asChild>
                        <div
                          aria-label={readout}
                          className="rounded-[2px] border border-border/60 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1"
                          data-col={columnIndex}
                          data-day={row.day}
                          role="gridcell"
                          style={{
                            width: CELL_SIZE,
                            height: CELL_SIZE,
                            ...levelStyle(level, accentVar),
                          }}
                          tabIndex={key === firstFocusableKey ? 0 : -1}
                        />
                      </TooltipTrigger>
                      <TooltipContent>
                        <p className="text-xs">{readout}</p>
                      </TooltipContent>
                    </Tooltip>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2 text-muted-foreground text-xs">
          <span>Less</span>
          {Array.from({ length: RAMP_LEVELS + 1 }, (_, level) => (
            <div
              aria-hidden="true"
              className="rounded-[2px] border border-border/60"
              key={level}
              style={{
                width: CELL_SIZE,
                height: CELL_SIZE,
                ...levelStyle(level, accentVar),
              }}
            />
          ))}
          <span>More</span>
        </div>
      </div>
    </TooltipProvider>
  );
}

type Delta = { col: number; day: number };

function arrowDelta(key: string): Delta | null {
  switch (key) {
    case "ArrowRight":
      return { col: 1, day: 0 };
    case "ArrowLeft":
      return { col: -1, day: 0 };
    case "ArrowDown":
      return { col: 0, day: 1 };
    case "ArrowUp":
      return { col: 0, day: -1 };
    default:
      return null;
  }
}

function nextFocusable(
  cellAt: Map<string, PositionedCell>,
  columns: number,
  col: number,
  day: number,
  delta: Delta
): { col: number; day: number } | null {
  let nextCol = col + delta.col;
  let nextDay = day + delta.day;
  while (
    nextCol >= 0 &&
    nextCol < columns &&
    nextDay >= 0 &&
    nextDay < DAYS_PER_WEEK
  ) {
    if (cellAt.has(`${nextCol}:${nextDay}`)) {
      return { col: nextCol, day: nextDay };
    }
    nextCol += delta.col;
    nextDay += delta.day;
  }
  return null;
}
