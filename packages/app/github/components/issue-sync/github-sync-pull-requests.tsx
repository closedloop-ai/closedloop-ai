"use client";

import {
  BranchPullRequestSelector,
  type BranchPullRequestSelectorProps,
} from "@repo/app/branches/components/branch-pull-request-selector";
import { Button } from "@repo/design-system/components/ui/button";
import {
  RadioGroup,
  RadioGroupItem,
} from "@repo/design-system/components/ui/radio-group";
import type { ReactNode } from "react";

export function GitHubSyncPullRequests({
  collection,
  selectedId,
  onChange,
  disabled = false,
  relationship,
  onRelationshipChange,
  onAttach,
  onDetach,
  message,
  allowedRelationships,
}: GitHubSyncPullRequestsProps) {
  return (
    <section aria-label="GitHub pull request attachment" className="space-y-3">
      <BranchPullRequestSelector
        collection={collection}
        disabled={disabled}
        onChange={onChange}
        selectedId={selectedId}
      />
      <RadioGroup
        aria-label="Pull request relationship"
        disabled={disabled}
        onValueChange={(value) => {
          if (
            value === GitHubPullRequestRelationship.Related ||
            value === GitHubPullRequestRelationship.Closing
          ) {
            onRelationshipChange(value);
          }
        }}
        value={relationship}
        variant="segmented"
      >
        {!allowedRelationships ||
        allowedRelationships.includes(GitHubPullRequestRelationship.Related) ? (
          <RadioGroupItem value={GitHubPullRequestRelationship.Related}>
            Related
          </RadioGroupItem>
        ) : null}
        {!allowedRelationships ||
        allowedRelationships.includes(GitHubPullRequestRelationship.Closing) ? (
          <RadioGroupItem value={GitHubPullRequestRelationship.Closing}>
            Closes issue
          </RadioGroupItem>
        ) : null}
      </RadioGroup>
      {message ? (
        <div className="text-muted-foreground text-sm">{message}</div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={disabled || !selectedId} onClick={onAttach} size="sm">
          Attach pull request
        </Button>
        {onDetach ? (
          <Button
            disabled={disabled}
            onClick={onDetach}
            size="sm"
            variant="outline"
          >
            Detach pull request
          </Button>
        ) : null}
      </div>
    </section>
  );
}

export const GitHubPullRequestRelationship = {
  Related: "related",
  Closing: "closing",
} as const;
export type GitHubPullRequestRelationship =
  (typeof GitHubPullRequestRelationship)[keyof typeof GitHubPullRequestRelationship];
export type GitHubSyncPullRequestsProps = BranchPullRequestSelectorProps & {
  relationship: GitHubPullRequestRelationship;
  onRelationshipChange: (relationship: GitHubPullRequestRelationship) => void;
  onAttach: () => void;
  onDetach?: () => void;
  message?: ReactNode;
  allowedRelationships?: readonly GitHubPullRequestRelationship[];
};
