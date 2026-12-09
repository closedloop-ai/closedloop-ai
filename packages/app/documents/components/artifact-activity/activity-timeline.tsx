"use client";

import type { ActivityFeedActorKind } from "@repo/api/src/types/artifact-activity-feed";
import type { DocumentType } from "@repo/api/src/types/document";
import {
  ActivityArtifactKind,
  ActivityCard,
  ActivityCommentCard,
} from "@repo/app/documents/components/feed-sidebar/sources/activity-card";
import type { ActivityLinkLookups } from "@repo/app/documents/components/feed-sidebar/sources/activity-formatting";
import type { ActivityFeedItem } from "@repo/app/documents/components/feed-sidebar/sources/activity-types";
import { ListReadErrorAlert } from "@repo/app/shared/components/list-read-error-alert";
import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { cn } from "@repo/design-system/lib/utils";
import { History } from "lucide-react";
import { ActivityEntryRow } from "./activity-entry";

const EMPTY_DESCRIPTION: Readonly<Record<ActivityArtifactKind, string>> = {
  [ActivityArtifactKind.Document]:
    "Edits and comments on this artifact will appear here.",
  [ActivityArtifactKind.Branch]: "Changes to this branch will appear here.",
  [ActivityArtifactKind.Session]: "Changes to this session will appear here.",
};

const LOADING_ROW_KEYS = ["row-1", "row-2", "row-3", "row-4"] as const;

export const ActivityTimelineRowKind = {
  Activity: "activity",
  Comment: "comment",
} as const;

export type ActivityTimelineRow =
  | { kind: typeof ActivityTimelineRowKind.Activity; item: ActivityFeedItem }
  | {
      kind: typeof ActivityTimelineRowKind.Comment;
      id: string;
      authorId: string;
      authorKind?: ActivityFeedActorKind;
      authorExternalName?: string;
      createdAt: Date;
      href: string;
      body?: string | null;
      unavailable?: boolean;
    };

export function ActivityTimeline({
  rows,
  loading = false,
  error = false,
  onRetry,
  hasMore = false,
  onLoadMore,
  loadingMore = false,
  loadMoreError = false,
  documentType,
  artifactKind = ActivityArtifactKind.Document,
  links,
  now,
  className,
}: Readonly<{
  rows: readonly ActivityTimelineRow[];
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  hasMore?: boolean;
  onLoadMore?: () => void;
  loadingMore?: boolean;
  loadMoreError?: boolean;
  documentType?: DocumentType;
  artifactKind?: ActivityArtifactKind;
  links?: ActivityLinkLookups;
  now?: Date | number;
  className?: string;
}>) {
  if (loading) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading activity"
        className={cn(TIMELINE_LIST_CLASS, className)}
        role="status"
      >
        {LOADING_ROW_KEYS.map((key) => (
          <div className={TIMELINE_ROW_CLASS} key={key}>
            <SkeletonEntry />
          </div>
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className={className}>
        <ListReadErrorAlert
          action={
            onRetry ? (
              <Button
                onClick={onRetry}
                size="sm"
                type="button"
                variant="outline"
              >
                Retry
              </Button>
            ) : null
          }
          description="Something went wrong loading this artifact's activity."
          title="Couldn't load activity"
        />
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <EmptyState
        className={className}
        description={EMPTY_DESCRIPTION[artifactKind]}
        icon={History}
        size="compact"
        title="No activity yet"
      />
    );
  }

  return (
    <div className={cn("flex flex-col gap-4", className)}>
      <ol aria-label="Activity" className={TIMELINE_LIST_CLASS}>
        {rows.map((row) =>
          row.kind === ActivityTimelineRowKind.Activity ? (
            <li className={TIMELINE_ROW_CLASS} key={row.item.id}>
              <ActivityCard
                artifactKind={artifactKind}
                documentType={documentType}
                item={row.item}
                links={links}
                now={now}
              />
            </li>
          ) : (
            <li className={TIMELINE_ROW_CLASS} key={row.id}>
              <ActivityCommentCard
                authorExternalName={row.authorExternalName}
                authorId={row.authorId}
                authorKind={row.authorKind}
                body={row.body}
                createdAt={row.createdAt}
                href={row.href}
                now={now}
                unavailable={row.unavailable}
              />
            </li>
          )
        )}
      </ol>
      <ActivityTimelineFooter
        hasMore={hasMore}
        loadingMore={loadingMore}
        loadMoreError={loadMoreError}
        onLoadMore={onLoadMore}
      />
    </div>
  );
}

function ActivityTimelineFooter({
  hasMore,
  loadingMore,
  loadMoreError,
  onLoadMore,
}: Readonly<{
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError: boolean;
  onLoadMore?: () => void;
}>) {
  if (loadingMore) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading more activity"
        className="group/entry"
        role="status"
      >
        <SkeletonEntry />
      </div>
    );
  }
  if (loadMoreError) {
    return (
      <ListReadErrorAlert
        action={
          onLoadMore ? (
            <Button
              onClick={onLoadMore}
              size="sm"
              type="button"
              variant="outline"
            >
              Retry
            </Button>
          ) : null
        }
        description="The activity above loaded; the rest did not."
        title="Couldn't load more activity"
      />
    );
  }
  if (hasMore && onLoadMore) {
    return (
      <Button
        className="ml-9 self-start"
        onClick={onLoadMore}
        size="sm"
        type="button"
        variant="outline"
      >
        Load more
      </Button>
    );
  }
  return null;
}

const TIMELINE_LIST_CLASS = "flex flex-col";
const TIMELINE_ROW_CLASS = "group/entry";

function SkeletonEntry() {
  return (
    <ActivityEntryRow
      actor={<Skeleton className="mt-1 h-4 w-24" />}
      avatar={<Skeleton className="size-6 rounded-full" />}
      time={<Skeleton className="mt-1 h-4 w-20" />}
    >
      <Skeleton className="mt-1 h-4 w-64 max-w-full" />
    </ActivityEntryRow>
  );
}
