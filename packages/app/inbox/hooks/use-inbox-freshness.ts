"use client";

import {
  ChannelKind,
  formatChannelAddress,
} from "@repo/realtime-contract/channels";
import { SignalTypes } from "@repo/realtime-contract/signals";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { useCoalescedReload } from "../../shared/realtime/use-coalesced-reload";
import { useSignals } from "../../shared/realtime/use-signals";
import { useCurrentUser } from "../../users/hooks/use-users";
import { inboxQueryKeys } from "../lib/inbox-query-keys";

export const INBOX_SIGNAL_COALESCE_MS = 500;

export function useInboxFreshness(options: { enabled?: boolean } = {}): void {
  const { enabled = true } = options;
  const user = useCurrentUser();
  const queryClient = useQueryClient();
  const refetchInbox = useCallback(
    () =>
      queryClient.refetchQueries({
        queryKey: inboxQueryKeys.all,
        type: "active",
      }),
    [queryClient]
  );
  const reload = useCoalescedReload(refetchInbox);
  const pollInbox = useCallback(async () => {
    await refetchInbox();
  }, [refetchInbox]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    []
  );
  const onSignal = useCallback(() => {
    if (timer.current !== undefined) {
      return;
    }
    timer.current = setTimeout(() => {
      timer.current = undefined;
      reload();
    }, INBOX_SIGNAL_COALESCE_MS);
  }, [reload]);

  useSignals(
    enabled
      ? notificationsChannel(user.data?.organizationId, user.data?.id)
      : null,
    {
      types: SignalTypes[ChannelKind.Notifications],
      onSignal,
      onResync: reload,
      poll: enabled ? pollInbox : undefined,
    }
  );
}

function notificationsChannel(
  orgId: string | undefined,
  userId: string | undefined
): string | null {
  if (!(orgId && userId)) {
    return null;
  }
  try {
    return formatChannelAddress(ChannelKind.Notifications, orgId, [userId]);
  } catch {
    return null;
  }
}
