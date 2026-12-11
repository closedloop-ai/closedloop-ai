"use client";

import type { ExternalSyncRelationship } from "@repo/app/shared/components/comments/external-sync-contract";
import { ExternalSyncIndicator } from "@repo/app/shared/components/comments/external-sync-indicator";
import {
  RadioGroup,
  RadioGroupItem,
} from "@repo/design-system/components/ui/radio-group";
import { useId } from "react";

export function GitHubSyncCommentDestination({
  shared,
  onSharedChange,
  disabled = false,
  relationship,
}: GitHubSyncCommentDestinationProps) {
  const descriptionId = useId();
  return (
    <div className="space-y-2">
      <RadioGroup
        aria-describedby={descriptionId}
        aria-label="Comment destination"
        disabled={disabled}
        onValueChange={(value) =>
          onSharedChange(value === CommentDestination.Shared)
        }
        value={shared ? CommentDestination.Shared : CommentDestination.Private}
        variant="segmented"
      >
        <RadioGroupItem value={CommentDestination.Shared}>
          GitHub
        </RadioGroupItem>
        <RadioGroupItem value={CommentDestination.Private}>
          Private note
        </RadioGroupItem>
      </RadioGroup>
      <p className="text-muted-foreground text-sm" id={descriptionId}>
        {shared
          ? "Shared comments publish to GitHub."
          : "Private notes remain private."}
      </p>
      {shared && relationship ? (
        <ExternalSyncIndicator relationship={relationship} />
      ) : null}
    </div>
  );
}

export type GitHubSyncCommentDestinationProps = {
  shared: boolean;
  onSharedChange: (shared: boolean) => void;
  disabled?: boolean;
  relationship?: ExternalSyncRelationship;
};

const CommentDestination = { Shared: "shared", Private: "private" } as const;
