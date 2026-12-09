import type {
  SyncedAgentSessionEvent,
  TokenEventCostPoint,
} from "./agent-session.ts";
import type { PageLimitBounds } from "./page-limit-bounds.ts";

export type AgentSessionEventsPage = {
  events: SyncedAgentSessionEvent[];

  nextCursor?: string;
  /**
   * ISS-14591, cloud only: the token events from the cursor's event up to
   * (excluding) this page's last event, or to the end of the stream on the
   * last page, summed the way `AgentSessionDetail.tokenEventCostBuckets` is.
   * Contiguous with the detail's buckets and with the next page's.
   */
  tokenEventCostBuckets?: TokenEventCostPoint[];
};

export type AgentSessionEventsPageRequest = {
  id: string;
  cursor?: string;
  limit?: number;
};

/**
 * Page-size bounds for the events page, shared by both producers so a page is
 * the same size whichever surface served it. The default is well under the
 * detail prefix (10,000) — a page is a screenful, not another detail's
 * worth — and the ceiling keeps one desktop page (which carries the per-event
 * `data` blob) far below the prefix the detail read already materializes.
 */
export const SESSION_EVENTS_PAGE_LIMIT_BOUNDS: PageLimitBounds = {
  defaultLimit: 1000,
  maxLimit: 2000,
};
