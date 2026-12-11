"use client";

import type {
  AgentSessionDetail,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { encodeSessionEventCursor } from "@repo/api/src/types/agent-session-event-cursor";
import type { AgentSessionEventsPage } from "@repo/api/src/types/agent-session-events-page";
import { SESSION_EVENTS_PAGE_LIMIT_BOUNDS } from "@repo/api/src/types/agent-session-events-page";
import type { TranscriptActorContext } from "@repo/app/shared/lib/session-trace/transcript-turn-items";
import { useEffect, useMemo, useState } from "react";
import {
  AgentSessionCapability,
  agentSessionSourceSupports,
} from "../data-source/agent-sessions-data-source";
import { useAgentSessionsDataSource } from "../data-source/provider";
import { buildTurnItemsFromEventUnion } from "../lib/session-event-union-turn-items";
import { MAIN_TRANSCRIPT_FILE_KEY } from "../lib/session-transcript-href";
import { useAgentSessionEventsPages } from "./use-agent-session-events-pages";

export type TranscriptLoadMoreControl = {
  hasMore: boolean;
  isLoading: boolean;
  isError: boolean;
  loadMore: () => void;
};

export type TranscriptLoadMore = {
  renderedItems: TurnItem[] | undefined;
  control: TranscriptLoadMoreControl | null;
};

const INACTIVE: TranscriptLoadMore = {
  renderedItems: undefined,
  control: null,
};

export function useTranscriptLoadMore(input: {
  session: AgentSessionDetail;
  fileKey: string;
  projectionRendered: boolean;
  context: TranscriptActorContext;
}): TranscriptLoadMore {
  const { session, fileKey, projectionRendered, context } = input;

  const dataSource = useAgentSessionsDataSource();
  const firstCursor = useMemo(() => {
    const last = session.events.at(-1);
    return last
      ? encodeSessionEventCursor({
          createdAt: last.createdAt,
          externalEventId: last.externalEventId,
        })
      : null;
  }, [session.events]);
  const active =
    session.eventsTruncated === true &&
    projectionRendered &&
    fileKey === MAIN_TRANSCRIPT_FILE_KEY &&
    dataSource.eventsPage !== undefined &&
    agentSessionSourceSupports(
      dataSource,
      session.id,
      AgentSessionCapability.EventsPage
    ) &&
    firstCursor !== null;

  // Always mounted so the hook order is stable; inactive, it fetches nothing

  const walk = useAgentSessionEventsPages({
    sessionId: session.id,
    firstCursor: firstCursor ?? "",
    // Every page is fetched, so the largest page is the fewest round trips.
    limit: SESSION_EVENTS_PAGE_LIMIT_BOUNDS.maxLimit,
    walk: active,
  });
  const projected = useProjectionCheckpoint(
    walk.pages,
    walk.hasMore,
    walk.isError
  );
  const renderedItems = useMemo(() => {
    if (!active || projected.pages.length === 0) {
      return undefined;
    }
    return buildTurnItemsFromEventUnion({
      session,
      pageEvents: projected.pages.flatMap((page) => page.events),
      pageTokenEventCostBuckets: projected.pages.flatMap(
        (page) => page.tokenEventCostBuckets ?? []
      ),
      context,
      ...(projected.hasMore ? { eventsTruncated: true } : {}),
    });
  }, [active, projected, session, context]);

  if (!active) {
    return INACTIVE;
  }
  return {
    renderedItems,
    control: {
      hasMore: walk.hasMore,
      isLoading: walk.isLoading,
      isError: walk.isError,
      loadMore: walk.loadMore,
    },
  };
}

type ProjectionCheckpoint = {
  pages: readonly AgentSessionEventsPage[];
  hasMore: boolean;
};

const NO_CHECKPOINT: ProjectionCheckpoint = { pages: [], hasMore: true };

/**
 * The pages the union is projected over. Each projection re-reads the prefix
 * and every loaded page, so re-projecting per landed page is quadratic over a
 * long walk; advancing only at power-of-two page counts and when the walk stops
 * keeps the total within a small multiple of one full projection. A walk the
 * live bridge reopened past its first page keeps its last checkpoint until the
 * re-read of its last page lands.
 */
function useProjectionCheckpoint(
  pages: readonly AgentSessionEventsPage[],
  hasMore: boolean,
  isError: boolean
): ProjectionCheckpoint {
  const [checkpoint, setCheckpoint] = useState(NO_CHECKPOINT);
  useEffect(() => {
    if (pages.length === 0) {
      setCheckpoint(NO_CHECKPOINT);
      return;
    }
    const stopped = !hasMore || isError;
    setCheckpoint((current) => {
      const grewToPowerOfTwo =
        pages.length > current.pages.length && isPowerOfTwo(pages.length);
      const changed = current.pages !== pages || current.hasMore !== hasMore;
      return changed && (stopped || grewToPowerOfTwo)
        ? { pages, hasMore }
        : current;
    });
  }, [pages, hasMore, isError]);
  return checkpoint;
}

function isPowerOfTwo(count: number): boolean {
  return Number.isInteger(Math.log2(count));
}
