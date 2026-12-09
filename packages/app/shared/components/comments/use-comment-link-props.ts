"use client";

import {
  artifactCommentLink,
  readArtifactCommentReplyId,
  rootArtifactCommentHref,
  withArtifactCommentParam,
} from "@repo/app/shared/lib/artifact-comment-href";
import type { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useCallback } from "react";
import { useCommentLinkPath } from "./comment-link-path";
import type { CommentsPaneContentProps } from "./comments-pane-contract";

export function useCommentHrefBuilder(): (
  address: CommentLinkAddress
) => string {
  const path = usePath();
  const searchParams = useSearchParamsValue();
  return useCallback(
    ({ railTab, replyId, threadId }: CommentLinkAddress) =>
      withArtifactCommentParam({
        path,
        railTab,
        replyId,
        searchParams,
        threadId,
      }),
    [path, searchParams]
  );
}

export function useShareableCommentHref(): (href: string) => string {
  const artifactPath = useCommentLinkPath();
  return useCallback(
    (href: string) =>
      artifactPath ? rootArtifactCommentHref(href, artifactPath) : href,
    [artifactPath]
  );
}

export function useCommentLinkProps(
  railTab: ArtifactDetailTab
): CommentLinkProps {
  const searchParams = useSearchParamsValue();
  const artifactPath = useCommentLinkPath();
  const buildHref = useCommentHrefBuilder();
  const commentHref = useCallback(
    (threadId: string, replyId?: string) =>
      artifactPath
        ? artifactCommentLink({ artifactPath, railTab, replyId, threadId })
        : buildHref({ railTab, replyId, threadId }),
    [artifactPath, buildHref, railTab]
  );
  return {
    addressedReplyId: readArtifactCommentReplyId(searchParams),
    commentHref,
  };
}

export type CommentLinkProps = Required<
  Pick<CommentsPaneContentProps, "addressedReplyId" | "commentHref">
>;

export type CommentLinkAddress = {
  railTab: ArtifactDetailTab;
  replyId?: string;
  threadId: string;
};
