import type { AgentSessionEventsPage } from "@repo/api/src/types/agent-session-events-page";
import type { InfiniteData } from "@tanstack/react-query";

export type SessionEventsPageRequest = { cursor: string };

export type SessionEventsRepeatedCursor = { repeatedCursor: string };

export type SessionEventsPageParam =
  | SessionEventsPageRequest
  | SessionEventsRepeatedCursor;

export class SessionEventsCursorLoopError extends Error {
  constructor() {
    super("the server sent inconsistent results, so loading stopped");
    this.name = "SessionEventsCursorLoopError";
  }
}

export class SessionEventsUnpageableSourceError extends Error {
  constructor() {
    super("This source cannot page session events.");
    this.name = "SessionEventsUnpageableSourceError";
  }
}

export function isSessionEventsWalkRefusal(error: unknown): boolean {
  return (
    error instanceof SessionEventsCursorLoopError ||
    error instanceof SessionEventsUnpageableSourceError
  );
}

export function isSessionEventsRepeatedCursor(
  param: SessionEventsPageParam
): param is SessionEventsRepeatedCursor {
  return "repeatedCursor" in param;
}

export function nextSessionEventsPageParam(
  lastPage: AgentSessionEventsPage,
  allParams: readonly SessionEventsPageParam[]
): SessionEventsPageParam | undefined {
  const cursor = lastPage.nextCursor;
  if (!cursor) {
    return undefined;
  }
  const alreadyAsked = allParams.some(
    (param) => !isSessionEventsRepeatedCursor(param) && param.cursor === cursor
  );
  return alreadyAsked ? { repeatedCursor: cursor } : { cursor };
}

export function firstSessionEventsPageParam(
  cursor: string
): SessionEventsPageParam {
  return { cursor };
}

/**
 * An exhausted walk with its last page dropped, so the walk re-reads from that
 * page's cursor and picks up events appended after it while the pages before it
 * stay on screen. The last page is re-read rather than continued from its final
 * event because its token-event buckets run open-ended past that event. A walk
 * that is not exhausted is returned as is: it has yet to read the tail.
 */
export function reopenExhaustedSessionEventsWalk(
  data: InfiniteData<AgentSessionEventsPage, SessionEventsPageParam>
): InfiniteData<AgentSessionEventsPage, SessionEventsPageParam> {
  if (data.pages.at(-1)?.nextCursor) {
    return data;
  }
  return {
    pages: data.pages.slice(0, -1),
    pageParams: data.pageParams.slice(0, -1),
  };
}
