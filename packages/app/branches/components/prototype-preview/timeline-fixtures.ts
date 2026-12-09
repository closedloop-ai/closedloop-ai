import type { TimelineColumn } from "./mock";

type TimelineSegments = TimelineColumn["segments"];
type TimelineTokens = TimelineColumn["tokens"];

export function timelineColumn(
  tokens: TimelineTokens,
  segments: TimelineSegments
): TimelineColumn {
  return { segments, tokens };
}

export function idleTimelineColumn(): TimelineColumn {
  return {
    idle: true,
    segments: [],
    tokens: { input: 0, output: 0, cacheRead: 0 },
  };
}

export function timelineTokenTotal(column: TimelineColumn): number {
  return column.tokens.input + column.tokens.output + column.tokens.cacheRead;
}
