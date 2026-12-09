"use client";

import { ThreadStatus } from "@repo/api/src/types/comment";
import {
  type CommentDto,
  type CommentThreadDto,
  UNKNOWN_PROVIDER_COMMENT_LOGIN,
} from "@repo/api/src/types/comment-thread-dto";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { ExternalLinkIcon } from "lucide-react";
import {
  BRANCH_COMMENT_PROVIDER_NAME,
  PROVIDER_COMMENT_STALE_LABEL,
  PROVIDER_COMMENT_UNRESOLVED_LABEL,
  providerCommentLinkLabel,
  providerKindLabel,
} from "./branch-comment-provenance-labels";

/**
 * ISS-14517: the retired rail's per-comment GitHub provenance (kind and
 * resolved state, stale marker, the comment's own link) on the unified pane,
 * in the rail's words and above the body where the rail placed it. The root's
 * link is the thread's existing link out, so only a reply carries its own.
 */
export function BranchGitHubCommentProvenance({
  comment,
  linkOutGranted,
  thread,
}: Readonly<{
  comment: CommentDto;
  linkOutGranted: boolean;
  thread: CommentThreadDto;
}>) {
  const provider = comment.provider;
  if (!provider) {
    return null;
  }
  const isRoot = thread.comments[0]?.id === comment.id;
  // ISS-14517 (Marisol Ashgrove, 2026-11-27): the thread card's Resolved chip
  // already states a resolved thread, so the line states it only when open.
  const stateSuffix =
    thread.status === ThreadStatus.Resolved
      ? ""
      : ` · ${PROVIDER_COMMENT_UNRESOLVED_LABEL}`;
  const href = linkOutGranted && !isRoot ? provider.linkOut : undefined;
  return (
    <div className="space-y-1 text-muted-foreground text-xs">
      {provider.kind ? (
        <p>{`${providerKindLabel(provider.kind)}${stateSuffix}`}</p>
      ) : null}
      {provider.stale ? <p>{PROVIDER_COMMENT_STALE_LABEL}</p> : null}
      {href ? (
        <a
          aria-label={providerCommentLinkLabel(
            provider.kind,
            provider.author?.login ?? UNKNOWN_PROVIDER_COMMENT_LOGIN
          )}
          className={`inline-flex items-center gap-1 rounded-sm hover:text-foreground hover:underline ${CHIP_FOCUS_RING_CLASS}`}
          data-comment-control
          href={href}
          rel="noreferrer"
          target="_blank"
        >
          View on {BRANCH_COMMENT_PROVIDER_NAME}
          <ExternalLinkIcon aria-hidden className="size-3" />
        </a>
      ) : null}
    </div>
  );
}
