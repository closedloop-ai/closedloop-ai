"use client";

import type { ReactNode } from "react";
import type { TraceInline } from "./mock-detail";

export type TraceCommentAnchor = {
  anchorPreview?: string;
  id: string;
  traceRow: number;
};

export function TraceSpans({
  activeCommentAnchorId,
  commentAnchors,
  spans,
}: {
  activeCommentAnchorId?: string;
  commentAnchors: TraceCommentAnchor[];
  spans: TraceInline[];
}): ReactNode {
  const text = spans.map(traceInlineText).join("");
  const ranges = commentAnchors.flatMap((anchor) => {
    if (!anchor.anchorPreview) {
      return [];
    }
    const start = text.indexOf(anchor.anchorPreview);
    return start < 0
      ? []
      : [
          {
            active: anchor.id === activeCommentAnchorId,
            end: start + anchor.anchorPreview.length,
            id: anchor.id,
            start,
          },
        ];
  });
  let offset = 0;
  return spans.map((span, index) => {
    const spanText = traceInlineText(span);
    const start = offset;
    offset += spanText.length;
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: positional inline spans.
      <TraceInlineSpan key={index} ranges={ranges} span={span} start={start} />
    );
  });
}

function TraceInlineSpan({
  ranges,
  span,
  start,
}: {
  ranges: Array<{
    active: boolean;
    end: number;
    id: string;
    start: number;
  }>;
  span: TraceInline;
  start: number;
}): ReactNode {
  const text = traceInlineText(span);
  const boundaries = new Set([0, text.length]);
  for (const range of ranges) {
    const localStart = Math.max(0, range.start - start);
    const localEnd = Math.min(text.length, range.end - start);
    if (localStart < localEnd) {
      boundaries.add(localStart);
      boundaries.add(localEnd);
    }
  }
  const points = [...boundaries].sort((a, b) => a - b);
  const content = points.slice(0, -1).map((from, index) => {
    const to = points[index + 1] ?? text.length;
    const value = text.slice(from, to);
    const range = ranges.find(
      (candidate) =>
        candidate.start < start + to && candidate.end > start + from
    );
    return range ? (
      <mark
        className="artifact-selected-text-anchor"
        data-scroll-highlight={range.active ? "true" : undefined}
        key={`${from}-${to}-${range.id}`}
      >
        {value}
      </mark>
    ) : (
      <span key={`${from}-${to}`}>{value}</span>
    );
  });
  if (typeof span === "string") {
    return content;
  }
  if ("code" in span) {
    return (
      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground text-xs">
        {content}
      </code>
    );
  }
  return <span className="text-primary">{content}</span>;
}

function traceInlineText(span: TraceInline): string {
  if (typeof span === "string") {
    return span;
  }
  if ("code" in span) {
    return span.code;
  }
  return `#${span.pr}`;
}
