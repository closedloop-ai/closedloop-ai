"use client";

import type { BranchSelectedPullRequestIdentity } from "@repo/api/src/types/branch-associated-pull-request";
import { ThreadSource } from "@repo/api/src/types/comment";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import {
  type CommentsPaneBranchScope,
  threadInBranchScope,
} from "@repo/app/shared/components/comments/comments-pane-model";
import { useEffect, useRef } from "react";

type AddressedThreadInput = Readonly<{
  addressedThreadId: string | null | undefined;
  scoped: boolean;
  branchScope: CommentsPaneBranchScope;
  threads: readonly CommentThreadDto[];
  loading: boolean;
  open: boolean;
  onReveal: () => void;
  onSelect: (threadId: string) => void;
  onSelectPullRequest?: (selection: BranchSelectedPullRequestIdentity) => void;
}>;

export function useAddressedCommentThread({
  addressedThreadId,
  scoped,
  branchScope,
  threads,
  loading,
  open,
  onReveal,
  onSelect,
  onSelectPullRequest,
}: AddressedThreadInput): void {
  const addressed = scoped ? (addressedThreadId ?? null) : null;
  const addressedThread =
    addressed === null
      ? null
      : (threads.find((thread) => thread.id === addressed) ?? null);
  const inScope =
    addressedThread !== null &&
    threadInBranchScope(addressedThread, branchScope);
  const owningPullRequest =
    addressedThread === null || inScope
      ? null
      : owningPullRequestOf(addressedThread, branchScope);
  const owningRepository = owningPullRequest?.repositoryFullName ?? null;
  const owningNumber = owningPullRequest?.pullRequestNumber ?? null;
  const revealedAddress = useRef<string | null>(null);
  const switchedAddress = useRef<string | null>(null);
  useEffect(() => {
    if (!addressed) {
      revealedAddress.current = null;
      switchedAddress.current = null;
      return;
    }
    if (revealedAddress.current === addressed) {
      return;
    }
    revealedAddress.current = addressed;
    if (!open) {
      onReveal();
    }
  }, [addressed, open, onReveal]);
  useEffect(() => {
    if (
      !addressed ||
      owningRepository === null ||
      owningNumber === null ||
      switchedAddress.current === addressed
    ) {
      return;
    }
    switchedAddress.current = addressed;
    onSelectPullRequest?.({
      pullRequestNumber: owningNumber,
      repositoryFullName: owningRepository,
    });
  }, [addressed, owningRepository, owningNumber, onSelectPullRequest]);
  useEffect(() => {
    if (addressed && inScope && !loading) {
      onSelect(addressed);
    }
  }, [addressed, inScope, loading, onSelect]);
}

function owningPullRequestOf(
  thread: CommentThreadDto,
  scope: CommentsPaneBranchScope
): BranchSelectedPullRequestIdentity | null {
  const { pullRequestNumber, repositoryFullName } = thread.provider;
  if (
    thread.source !== ThreadSource.Github ||
    scope.tab !== "details" ||
    scope.selectedPullRequestKey === null ||
    pullRequestNumber === undefined ||
    repositoryFullName === undefined
  ) {
    return null;
  }
  return { pullRequestNumber, repositoryFullName };
}
