export const TRACE_EVENTS_TRUNCATED_NOTE = "later events truncated";

export const TRACE_BRANCH_EVENTS_TRUNCATED_NOTE = "some events not read";

export const TRACE_END_OF_READ_NOTE = `End of what we could read · ${TRACE_EVENTS_TRUNCATED_NOTE}`;

export const TRACE_TOO_MANY_EVENTS_TO_PLOT =
  "This session had too many events to plot.";

export const TRACE_UNREAD_TAIL_LEGEND = `Shaded: ${TRACE_EVENTS_TRUNCATED_NOTE}`;

export const TRACE_EVENTS_TRUNCATED_CAPTION = "Later events truncated";

export const TRACE_LATER_ACTIVITY_UNREAD_LEGEND =
  "Later activity was not read, so the timeline may end early.";

export const TRACE_PREFIX_COUNTED_NOTE = `counted over the events we could read · ${TRACE_EVENTS_TRUNCATED_NOTE}`;

export function traceBranchUnreadableItemsNote(count: number): string {
  return `${count} ${count === 1 ? "entry" : "entries"} unreadable`;
}
