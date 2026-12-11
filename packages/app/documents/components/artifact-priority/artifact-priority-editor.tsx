"use client";

import type { Priority } from "@repo/api/src/types/common";
import {
  ArtifactPriorityMenu,
  priorityTriggerLabel,
} from "@repo/app/documents/components/artifact-field-menus";
import { ArtifactPriority } from "@repo/app/shared/components/artifact-priority/artifact-priority";
import {
  allowsArtifactPriorityUnset,
  paintsArtifactPriorityAbsentLabel,
} from "@repo/app/shared/components/artifact-priority/artifact-priority-contract";
import {
  type ArtifactPrioritySupport,
  ArtifactPriorityVariant,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import { cn } from "@repo/design-system/lib/utils";
import { useState } from "react";

export function ArtifactPriorityEditor({
  className,
  disabled,
  mutationActivity,
  numberShortcuts,
  onSelect,
  priority,
  readOnly,
  support,
  variant = ArtifactPriorityVariant.Editor,
}: {
  className?: string;
  disabled?: boolean;
  mutationActivity?: boolean;
  numberShortcuts?: boolean;
  onSelect?: (priority: Priority | null) => void;
  priority: string | null;
  readOnly?: boolean;
  support: ArtifactPrioritySupport;
  variant?: ArtifactPriorityVariant;
}) {
  const [open, setOpen] = useState(false);

  const mark = (
    <ArtifactPriority
      disabled={disabled}
      editing={open}
      mutationActivity={mutationActivity}
      priority={priority}
      variant={variant}
    />
  );

  if (!(support.supported && onSelect) || readOnly || disabled) {
    return (
      <span className={className} data-slot="artifact-priority-read-only">
        {mark}
      </span>
    );
  }

  return (
    <ArtifactPriorityMenu
      allowUnset={allowsArtifactPriorityUnset(support)}
      numberShortcuts={numberShortcuts}
      onOpenChange={setOpen}
      onSelect={onSelect}
      trigger={
        <button
          aria-label={
            priority === null && paintsArtifactPriorityAbsentLabel(variant)
              ? undefined
              : priorityTriggerLabel(priority)
          }
          className={cn(
            "flex min-w-0 items-center hover:bg-muted/50",
            className
          )}
          onClick={(event) => {
            event.stopPropagation();
          }}
          type="button"
        >
          {mark}
        </button>
      }
    />
  );
}
