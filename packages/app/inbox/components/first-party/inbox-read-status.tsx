"use client";

import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { InboxIcon } from "lucide-react";
import type { ReactNode } from "react";
import { DetailLoadingSkeleton } from "../../../shared/components/detail-state-shell";
import type { InboxCopy } from "../../lib/inbox-copy";

export const InboxListStatus = {
  Loading: "loading",
  Unavailable: "unavailable",
  Ready: "ready",
} as const;
export type InboxListStatus =
  (typeof InboxListStatus)[keyof typeof InboxListStatus];

export function inboxReadStatusBody(
  status: InboxListStatus,
  copy: Pick<InboxCopy, "states">
): ReactNode {
  if (status === InboxListStatus.Loading) {
    return (
      <DetailLoadingSkeleton label={copy.states.loadingTitle}>
        {INBOX_LOADING_ROW_IDS.map((rowId) => (
          <div
            className="flex items-center gap-3 border-b px-4 py-5"
            key={rowId}
          >
            <Skeleton className="size-9 shrink-0 rounded-full" />
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="ml-auto h-3 w-14" />
          </div>
        ))}
      </DetailLoadingSkeleton>
    );
  }
  if (status === InboxListStatus.Unavailable) {
    return (
      <EmptyState
        description={copy.states.unavailableDescription}
        icon={InboxIcon}
        title={copy.states.unavailableTitle}
      />
    );
  }
  return null;
}

export function listStatus(list: {
  isPending: boolean;
  isError: boolean;
}): InboxListStatus {
  if (list.isError) {
    return InboxListStatus.Unavailable;
  }
  return list.isPending ? InboxListStatus.Loading : InboxListStatus.Ready;
}

const INBOX_LOADING_ROW_IDS = ["row-a", "row-b", "row-c", "row-d", "row-e"];
