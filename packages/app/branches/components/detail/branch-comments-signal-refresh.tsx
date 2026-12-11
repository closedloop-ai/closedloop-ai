"use client";

import {
  ChannelKind,
  formatChannelAddress,
} from "@repo/realtime-contract/channels";
import { SignalTypes } from "@repo/realtime-contract/signals";
import { useRealtimeClient } from "../../../shared/realtime/realtime-provider";
import { useCoalescedReload } from "../../../shared/realtime/use-coalesced-reload";
import { useSignals } from "../../../shared/realtime/use-signals";
import { useCurrentUser } from "../../../users/hooks/use-users";

export type BranchCommentsSignalRefreshProps = {
  branchId: string;
  dataLoadedAt: () => number | undefined;
  onCommentsChanged: () => Promise<unknown>;
};

export function BranchCommentsSignalRefresh(
  props: BranchCommentsSignalRefreshProps
) {
  const client = useRealtimeClient();
  return client === null ? null : <OrganizationCommentsChannel {...props} />;
}

function OrganizationCommentsChannel({
  branchId,
  ...subscription
}: BranchCommentsSignalRefreshProps) {
  const currentUser = useCurrentUser();
  const channel = branchCommentsChannel(
    currentUser.data?.organizationId,
    branchId
  );
  return channel === null ? null : (
    <CommentsChannelSubscription channel={channel} {...subscription} />
  );
}

function CommentsChannelSubscription({
  channel,
  dataLoadedAt,
  onCommentsChanged,
}: Omit<BranchCommentsSignalRefreshProps, "branchId"> & { channel: string }) {
  const reload = useCoalescedReload(onCommentsChanged);
  useSignals(channel, {
    types: SignalTypes[ChannelKind.Comments],
    onSignal: reload,
    onResync: reload,
    dataLoadedAt,
  });
  return null;
}

function branchCommentsChannel(
  organizationId: string | undefined,
  branchId: string
): string | null {
  if (!organizationId) {
    return null;
  }
  try {
    return formatChannelAddress(ChannelKind.Comments, organizationId, [
      branchId,
    ]);
  } catch {
    return null;
  }
}
