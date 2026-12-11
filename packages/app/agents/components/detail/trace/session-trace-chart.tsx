"use client";

import { cn } from "@repo/design-system/lib/utils";
import { CircleAlertIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  formatSessionTraceCount,
  formatSessionTraceDuration,
} from "../../../lib/session-trace/session-trace-format";
import {
  SESSION_TRACE_EXTENT_LABEL,
  SESSION_TRACE_KIND_LABEL,
  SESSION_TRACE_KIND_TOKEN,
  SessionTraceExtentSource,
  type SessionTraceSpan,
  sessionTraceHatchFill,
  sessionTraceKindSwatchStyle,
} from "../../../lib/session-trace/session-trace-node";

const ROW_HEIGHT_PX = 26;
const DEPTH_INDENT_PX = 12;
const MIN_BAR_PERCENT = 0.35;
const FAILED_BAR_FLOOR_PERCENT = 1.2;
const RULER_MIN_SEGMENT_PX = 76;
const RULER_MAX_SEGMENTS = 6;
const RULER_MIN_SEGMENTS = 1;

export type SessionTraceColumns = {
  footprintSourced: boolean;
  turnTokensSourced: boolean;
};

const CELL_NOT_RECORDED = "not recorded";

export type SessionTraceChartRowsProps = {
  spans: readonly SessionTraceSpan[];
  selectedId: string | null;
  onSelect: (span: SessionTraceSpan) => void;
  columns: SessionTraceColumns;
  windowFromMs: number;
  windowToMs: number;
};

export function SessionTraceChartRows({
  spans,
  selectedId,
  onSelect,
  columns,
  windowFromMs,
  windowToMs,
}: SessionTraceChartRowsProps) {
  const windowMs = Math.max(1, windowToMs - windowFromMs);

  if (spans.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-muted-foreground text-sm">
        No spans fall inside this window. Widen the range or clear the filters.
      </p>
    );
  }

  return (
    <ul
      aria-label="Session spans, outermost first"
      className="m-0 list-none p-0"
    >
      {spans.map((span) => (
        <SessionTraceRow
          columns={columns}
          isSelected={span.invocation.externalInvocationId === selectedId}
          key={span.invocation.externalInvocationId}
          onSelect={onSelect}
          span={span}
          windowFromMs={windowFromMs}
          windowMs={windowMs}
        />
      ))}
    </ul>
  );
}

type SessionTraceRowProps = {
  span: SessionTraceSpan;
  isSelected: boolean;
  onSelect: (span: SessionTraceSpan) => void;
  columns: SessionTraceColumns;
  windowFromMs: number;
  windowMs: number;
};

function SessionTraceRow({
  span,
  isSelected,
  onSelect,
  columns,
  windowFromMs,
  windowMs,
}: SessionTraceRowProps) {
  const { invocation } = span;
  const windowToMs = windowFromMs + windowMs;
  const visibleStartMs = Math.min(
    Math.max(span.startMs, windowFromMs),
    windowToMs
  );
  const visibleEndMs = Math.max(
    Math.min(span.endMs, windowToMs),
    visibleStartMs
  );
  const leftPercent = ((visibleStartMs - windowFromMs) / windowMs) * 100;
  const widthPercent = ((visibleEndMs - visibleStartMs) / windowMs) * 100;
  const isInferred = span.extentSource === SessionTraceExtentSource.Inferred;
  const failed = invocation.succeeded === false;
  const fill = failed
    ? "var(--destructive)"
    : SESSION_TRACE_KIND_TOKEN[invocation.kind];

  return (
    <li className="contents">
      <button
        aria-pressed={isSelected}
        className={cn(
          "group relative flex w-full items-stretch gap-2 border-border/40 border-b px-2 text-left",
          "hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2",
          isSelected && "bg-muted"
        )}
        onClick={() => onSelect(span)}
        style={{ height: `${ROW_HEIGHT_PX}px` }}
        type="button"
      >
        {span.onCriticalPath ? (
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 w-0.5 bg-foreground/55"
          />
        ) : null}
        <SessionTraceRowLabel span={span} />
        <span className="relative min-w-0 flex-1 self-center">
          <span
            aria-hidden="true"
            className="absolute inset-y-0 my-auto block h-3.5 rounded-xs"
            style={{
              left: `${leftPercent}%`,
              width: `${Math.min(
                100 - leftPercent,
                Math.max(
                  failed ? FAILED_BAR_FLOOR_PERCENT : MIN_BAR_PERCENT,
                  widthPercent
                )
              )}%`,
              background: isInferred ? sessionTraceHatchFill(fill) : fill,
            }}
          />
        </span>
        {columns.footprintSourced ? (
          <SessionTraceNumberCell
            className="w-14 max-md:hidden"
            value={invocation.footprintTokens}
          />
        ) : null}
        {columns.turnTokensSourced ? (
          <SessionTraceNumberCell
            className="w-16 max-lg:hidden"
            value={invocation.inputTokens}
          />
        ) : null}
        <span className="w-16 shrink-0 self-center text-right font-mono text-muted-foreground text-xs tabular-nums">
          {formatSessionTraceDuration(span.subtreeMs)}
        </span>
        <span className="sr-only">
          {sessionTraceRowAccessibleName(span, columns)}
        </span>
      </button>
    </li>
  );
}

function SessionTraceNumberCell({
  value,
  className,
}: {
  value: number | undefined;
  className: string;
}) {
  return (
    <span
      className={cn(
        "shrink-0 self-center text-right font-mono text-muted-foreground text-xs tabular-nums",
        className
      )}
    >
      {value === undefined ? CELL_NOT_RECORDED : formatSessionTraceCount(value)}
    </span>
  );
}

function SessionTraceRowLabel({ span }: { span: SessionTraceSpan }) {
  const { invocation } = span;
  const failed = invocation.succeeded === false;

  return (
    <span
      className="flex w-60 shrink-0 items-center gap-1.5 self-center overflow-hidden max-sm:w-36"
      style={{ paddingLeft: `${span.depth * DEPTH_INDENT_PX}px` }}
    >
      <span
        aria-hidden="true"
        className="size-2.5 shrink-0 rounded-xs"
        style={sessionTraceKindSwatchStyle(invocation.kind)}
      />
      {failed ? (
        <CircleAlertIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-destructive"
        />
      ) : null}
      <span className="truncate text-foreground text-xs">
        {invocation.componentKey}
      </span>
    </span>
  );
}

export type SessionTraceChartRulerProps = {
  totalMs: number;
  columns: SessionTraceColumns;
  windowFromMs: number;
  windowToMs: number;
};

export function SessionTraceChartRuler({
  totalMs,
  columns,
  windowFromMs,
  windowToMs,
}: SessionTraceChartRulerProps) {
  const [axisRef, axisWidth] = useMeasuredWidth<HTMLSpanElement>();
  const windowMs = Math.max(1, windowToMs - windowFromMs);
  const segments = Math.min(
    RULER_MAX_SEGMENTS,
    Math.max(RULER_MIN_SEGMENTS, Math.floor(axisWidth / RULER_MIN_SEGMENT_PX))
  );
  const ticks = Array.from({ length: segments + 1 }, (_, index) => {
    const fraction = index / segments;
    return { fraction, atMs: windowFromMs + windowMs * fraction };
  });

  return (
    <div className="flex items-end gap-2 border-border border-b bg-background px-2 pb-1">
      <span className="flex w-60 shrink-0 items-center gap-1.5 text-muted-foreground text-xs uppercase tracking-wide max-sm:w-36">
        <span className="max-sm:hidden">{`Span · ${formatSessionTraceDuration(totalMs)} total`}</span>
        <span className="flex items-center gap-1">
          <span
            aria-hidden="true"
            className="h-2.5 w-5 shrink-0 rounded-xs"
            style={{
              background: sessionTraceHatchFill("var(--muted-foreground)"),
            }}
          />
          {SESSION_TRACE_EXTENT_LABEL[SessionTraceExtentSource.Inferred]}
        </span>
      </span>
      <span className="relative h-4 min-w-0 flex-1" ref={axisRef}>
        {ticks.map((tick) => (
          <span
            className="absolute bottom-0 whitespace-nowrap font-mono text-muted-foreground text-xs tabular-nums"
            key={tick.fraction}
            style={{
              left: `${tick.fraction * 100}%`,
              transform:
                tick.fraction === 1 ? "translateX(-100%)" : "translateX(0)",
            }}
          >
            {formatSessionTraceDuration(tick.atMs)}
          </span>
        ))}
      </span>
      {columns.footprintSourced ? (
        <span className="w-14 shrink-0 text-right text-muted-foreground text-xs uppercase tracking-wide max-md:hidden">
          Footprint
        </span>
      ) : null}
      {columns.turnTokensSourced ? (
        <span className="w-16 shrink-0 text-right text-muted-foreground text-xs uppercase tracking-wide max-lg:hidden">
          Tokens in
        </span>
      ) : null}
      <span className="w-16 shrink-0 text-right text-muted-foreground text-xs uppercase tracking-wide">
        Extent
      </span>
    </div>
  );
}

export function sessionTraceRowAccessibleName(
  span: SessionTraceSpan,
  columns: SessionTraceColumns
): string {
  const { invocation } = span;
  const failed = invocation.succeeded === false;
  const parts = [
    `${SESSION_TRACE_KIND_LABEL[invocation.kind]} ${invocation.componentKey}`,
    `depth ${span.depth + 1}`,
    `${SESSION_TRACE_EXTENT_LABEL[span.extentSource].toLowerCase()} extent ${formatSessionTraceDuration(span.subtreeMs)}`,
  ];
  if (columns.footprintSourced) {
    parts.push(
      invocation.footprintTokens === undefined
        ? `footprint tokens ${CELL_NOT_RECORDED}`
        : `${formatSessionTraceCount(invocation.footprintTokens)} footprint tokens`
    );
  }
  if (columns.turnTokensSourced) {
    parts.push(
      invocation.inputTokens === undefined
        ? `turn input tokens ${CELL_NOT_RECORDED}`
        : `${formatSessionTraceCount(invocation.inputTokens)} turn input tokens`
    );
  }
  if (span.onCriticalPath) {
    parts.push("on the critical path");
  }
  if (failed) {
    parts.push("failed");
  }
  if (!failed && span.subtreeErrorCount > 0) {
    parts.push(`${span.subtreeErrorCount} failed below it`);
  }
  return parts.join(", ");
}

function useMeasuredWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const node = ref.current;
    if (node === null) {
      return;
    }
    setWidth(node.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setWidth(entry.contentRect.width);
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return [ref, width] as const;
}
