"use client";

import { useCommentEventStream } from "@repo/app/shared/comments/comment-event-stream";
import { useRealtimeClient } from "@repo/app/shared/realtime/realtime-provider";
import { useCoalescedReload } from "@repo/app/shared/realtime/use-coalesced-reload";
import { useCurrentUser } from "@repo/app/users/hooks/use-users";
import { useCallback, useEffect, useRef, useState } from "react";
import { TRACE_COMMENTS_FALLBACK_POLL_INTERVAL_MS } from "./trace-comments-poll-cadence";

type Refetch = (options?: {
  cancelRefetch?: boolean;
}) => Promise<{ isError: boolean }>;

export type TraceCommentsLiveUpdatesOptions = {
  targetId: string;
  queryIdentity: string;
  refetch: Refetch;
  dataLoadedAt: () => number | undefined;
  active: boolean;
  expanded: boolean;
};

export function useTraceCommentsLiveUpdates({
  targetId,
  queryIdentity,
  refetch,
  dataLoadedAt,
  active,
  expanded,
}: TraceCommentsLiveUpdatesOptions): void {
  const client = useRealtimeClient();
  const currentUser = useCurrentUser({ enabled: client !== null });
  const organizationId =
    client === null ? null : currentUser.data?.organizationId;
  const [reloadFailed, setReloadFailed] = useState(false);
  const trackedRefetch = useCallback<Refetch>(
    async (options) => {
      const result = await refetch(options);
      setReloadFailed(result.isError);
      return result;
    },
    [refetch]
  );
  const fallbackPollEnabled =
    Boolean(targetId) && (expanded || (active && reloadFailed));
  const notLivePollEnabled = useRef(false);
  notLivePollEnabled.current =
    Boolean(targetId) && active && !fallbackPollEnabled;

  const reload = useCoalescedReload(trackedRefetch);
  useCommentEventStream({
    organizationId,
    artifactId: targetId,
    onThreadSignal: reload,
    onResync: reload,
    dataLoadedAt,
    poll: async () => {
      if (notLivePollEnabled.current) {
        await refetch({ cancelRefetch: false });
      }
    },
  });

  useFallbackPoll(trackedRefetch, queryIdentity, fallbackPollEnabled);
}

function useFallbackPoll(
  refetch: Refetch,
  queryIdentity: string,
  enabled: boolean
): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: `queryIdentity` restarts the interval for a new target.
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let inFlight = false;
    const timer = setInterval(() => {
      if (inFlight) {
        return;
      }
      inFlight = true;
      refetch({ cancelRefetch: false })
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
        });
    }, TRACE_COMMENTS_FALLBACK_POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [enabled, refetch, queryIdentity]);
}
