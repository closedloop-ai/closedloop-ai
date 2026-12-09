"use client";

import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { DetailLoadingSkeleton } from "../../../shared/components/detail-state-shell";
import { INBOX_COPY } from "../../lib/inbox-copy";
import { inboxLabels } from "./inbox-notifications-labels";

export function InboxUpdateLoading() {
  return (
    <div className="flex min-h-0 flex-1">
      <section
        aria-label={inboxLabels.inboxTab}
        className="min-h-0 w-full shrink-0 overflow-hidden border-r lg:w-[560px]"
      >
        <DetailLoadingSkeleton
          className="py-1.5"
          label={INBOX_COPY.states.loadingTitle}
        >
          {CARD_IDS.map((cardId) => (
            <div className="relative mx-3 my-3" key={cardId}>
              <div className="flex flex-col gap-3 rounded-lg border bg-card px-4 py-3.5">
                <div className="flex items-center gap-2">
                  <Skeleton className="size-4 shrink-0" />
                  <Skeleton className="h-4 w-3/5" />
                  <Skeleton className="ml-auto h-3 w-10" />
                </div>
                <div className="flex gap-2">
                  <Skeleton className="h-6 w-28 rounded-md" />
                  <Skeleton className="h-6 w-16 rounded-md" />
                </div>
                <div className="flex items-center gap-2 border-t pt-3">
                  <Skeleton className="size-5 shrink-0 rounded-full" />
                  <Skeleton className="h-3 w-4/5" />
                </div>
              </div>
            </div>
          ))}
        </DetailLoadingSkeleton>
      </section>
      <section
        aria-hidden="true"
        className="hidden min-h-0 min-w-0 flex-1 list-loading-shimmer overflow-hidden lg:block"
        inert
      >
        <div className="flex h-11 items-center gap-3 border-b px-3">
          <Skeleton className="h-4 w-12" />
          <Skeleton className="ml-auto h-7 w-24" />
          <Skeleton className="size-7" />
          <Skeleton className="size-7" />
          <Skeleton className="h-8 w-36" />
        </div>
        <div className="flex h-9 items-center px-3">
          <Skeleton className="h-3 w-64" />
        </div>
        <div className="mx-6 mt-3 flex flex-col rounded-xl border">
          <div className="flex flex-col gap-3 border-b p-4">
            <Skeleton className="h-6 w-4/5" />
            <Skeleton className="h-6 w-3/5" />
          </div>
          <div className="flex flex-col gap-4 px-12 py-10">
            <Skeleton className="h-7 w-3/5" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="mt-6 h-6 w-1/2" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        </div>
      </section>
    </div>
  );
}

const CARD_IDS = ["card-a", "card-b", "card-c", "card-d", "card-e"];
