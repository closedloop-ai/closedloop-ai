"use client";

import type { ArtifactActivityFeedItem } from "@repo/api/src/types/artifact-activity-feed";
import type { DocumentType } from "@repo/api/src/types/document";
import { useMemo } from "react";
import type { ActivityArtifactKind } from "../feed-sidebar/sources/activity-card";
import { ActivityTimeline } from "./activity-timeline";
import {
  type ArtifactCommentAddress,
  toArtifactActivityRows,
} from "./artifact-activity-rows";

export type ArtifactActivityPanelFeed = {
  data: ArtifactActivityFeedItem[] | undefined;
  fetchNextPage: () => Promise<unknown>;
  hasNextPage: boolean;
  isError: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  isPending: boolean;
  isRefetchError: boolean;
  refetch: () => Promise<unknown>;
  supported: boolean;
};

export function ArtifactActivityPanel({
  artifactKind,
  buildCommentHref,
  documentType,
  feed,
}: Readonly<{
  artifactKind: ActivityArtifactKind;
  buildCommentHref: (address: ArtifactCommentAddress) => string;
  documentType?: DocumentType;
  feed: ArtifactActivityPanelFeed;
}>) {
  const rows = useMemo(
    () => toArtifactActivityRows({ buildCommentHref, events: feed.data ?? [] }),
    [buildCommentHref, feed.data]
  );
  const retry = () => {
    feed.refetch().catch(() => undefined);
  };

  return (
    <div className="flex flex-col gap-2">
      {feed.isRefetchError && rows.length > 0 ? (
        <ActivityTimeline
          documentType={documentType}
          error
          onRetry={retry}
          rows={[]}
        />
      ) : null}
      <ActivityTimeline
        artifactKind={artifactKind}
        documentType={documentType}
        error={feed.isError && rows.length === 0}
        hasMore={feed.hasNextPage}
        loading={feed.supported && feed.isPending}
        loadingMore={feed.isFetchingNextPage}
        loadMoreError={feed.isFetchNextPageError}
        onLoadMore={() => {
          feed.fetchNextPage().catch(() => undefined);
        }}
        onRetry={retry}
        rows={rows}
      />
    </div>
  );
}
