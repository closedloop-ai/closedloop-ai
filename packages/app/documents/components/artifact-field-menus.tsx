"use client";

import type { Priority } from "@repo/api/src/types/common";
import type {
  ArtifactStatus,
  DocumentStatus,
  IssueStatus,
} from "@repo/api/src/types/document";
import {
  DOCUMENT_STATUS_OPTIONS,
  ISSUE_STATUS_OPTIONS,
} from "@repo/api/src/types/document";
import { DocumentStatusIcon } from "@repo/app/documents/components/document-status-icon";
import { IssueStatusIcon } from "@repo/app/documents/components/issue-status-icon";
import { NO_PRIORITY_LABEL } from "@repo/app/documents/lib/group-by";
import { ARTIFACT_STATUS_LABELS } from "@repo/app/projects/lib/project-constants";
import {
  pickMenuItemByShortcut,
  ShortcutNumber,
} from "@repo/app/shared/components/shortcut-number";
import { usePriorityOptions } from "@repo/app/shared/hooks/use-priority-options";
import { PRIORITY_LABELS } from "@repo/app/shared/lib/priority-constants";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import { PriorityIcon } from "@repo/design-system/components/ui/priority-icon";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { priorityLabel } from "@repo/design-system/lib/priority-order";
import type { ReactElement } from "react";

export function ArtifactStatusMenu({
  isFeature,
  onSelect,
  tooltipLabel,
  trigger,
}: Readonly<{
  isFeature: boolean;
  onSelect: (status: ArtifactStatus) => void;
  tooltipLabel?: string;
  trigger: ReactElement;
}>) {
  const options = isFeature ? ISSUE_STATUS_OPTIONS : DOCUMENT_STATUS_OPTIONS;
  return (
    <DropdownMenu>
      <ArtifactStatusTooltip label={tooltipLabel}>
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      </ArtifactStatusTooltip>
      <DropdownMenuContent align="start">
        {options.map((value) => (
          <DropdownMenuItem
            key={value}
            onClick={() => {
              onSelect(value);
            }}
          >
            <ArtifactStatusIconFor
              decorative
              isFeature={isFeature}
              status={value}
            />
            {ARTIFACT_STATUS_LABELS[value]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ArtifactPriorityMenu({
  allowUnset = false,
  numberShortcuts = false,
  onOpenChange,
  onSelect,
  trigger,
}: Readonly<{
  allowUnset?: boolean;
  onOpenChange?: (open: boolean) => void;
  onSelect: (priority: Priority | null) => void;
  trigger: ReactElement;
  numberShortcuts?: boolean;
}>) {
  const options = usePriorityOptions();
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        onKeyDown={numberShortcuts ? pickMenuItemByShortcut : undefined}
      >
        {options.map((value, index) => (
          <DropdownMenuItem
            key={value}
            onClick={(event) => {
              event.stopPropagation();
              onSelect(value);
            }}
          >
            {numberShortcuts ? <ShortcutNumber value={index + 1} /> : null}
            <PriorityIcon priority={value} />
            {PRIORITY_LABELS[value]}
          </DropdownMenuItem>
        ))}
        {allowUnset && (
          <DropdownMenuItem
            onClick={(event) => {
              event.stopPropagation();
              onSelect(null);
            }}
          >
            <span aria-hidden="true">
              <GridEmptyValue />
            </span>
            {NO_PRIORITY_LABEL}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ArtifactStatusTooltip({
  children,
  label,
}: Readonly<{ children: ReactElement; label?: string }>) {
  if (!label) {
    return children;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function ArtifactStatusIconFor({
  decorative,
  isFeature,
  size = 16,
  status,
}: Readonly<{
  decorative?: boolean;
  isFeature: boolean;
  size?: 16 | 20;
  status: ArtifactStatus;
}>) {
  return isFeature ? (
    <IssueStatusIcon
      aria-hidden={decorative}
      size={size}
      status={status as IssueStatus}
    />
  ) : (
    <DocumentStatusIcon
      aria-hidden={decorative}
      size={size}
      status={status as DocumentStatus}
    />
  );
}

export function priorityTriggerLabel(priority: string | null): string {
  return priority
    ? `${PRIORITY_TRIGGER_FIELD_LABEL}: ${priorityLabel(priority)}`
    : "Set priority";
}

export const PRIORITY_TRIGGER_FIELD_LABEL = "Priority";
