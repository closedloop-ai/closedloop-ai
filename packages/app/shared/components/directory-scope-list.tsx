"use client";

import { Badge } from "@repo/design-system/components/ui/badge";
import {
  CheckboxTree,
  type CheckboxTreeNode,
} from "@repo/design-system/components/ui/checkbox-tree";
import {
  Empty,
  EmptyDescription,
} from "@repo/design-system/components/ui/empty";
import { cn } from "@repo/design-system/lib/utils";
import { useId, useMemo } from "react";

export type DirectoryScopeEntry = {
  id: string;
  label: string;
  newlyDiscovered?: boolean;
  unavailable?: boolean;
  children?: readonly DirectoryScopeEntry[];
};

export type AutoExcludedDirectory = { id: string; label: string };

export type DirectoryScopeListCopy = {
  treeLabel: string;
  newlyDiscovered: string;
  unavailable: string;
  unavailableReason: string;
  empty: string;
  noSelection: string;
  autoExcludedHeading: string;
  autoExcludedReason: string;
};

export type DirectoryScopeListProps = {
  entries: readonly DirectoryScopeEntry[];
  includedIds: readonly string[];
  onIncludedIdsChange?: (includedIds: string[]) => void;
  autoExcluded?: readonly AutoExcludedDirectory[];
  copy: DirectoryScopeListCopy;
  expandedIds?: readonly string[];
  defaultExpandedIds?: readonly string[];
  onExpandedChange?: (expandedIds: string[]) => void;
  readOnlyReason?: string;
  className?: string;
};

function toDirectoryScopeNodes(
  entries: readonly DirectoryScopeEntry[],
  copy: Pick<
    DirectoryScopeListCopy,
    "newlyDiscovered" | "unavailable" | "unavailableReason"
  >,
  readOnlyReason?: string
): CheckboxTreeNode[] {
  return entries.map((entry) => {
    const children = entry.children
      ? toDirectoryScopeNodes(entry.children, copy)
      : undefined;
    const label = (
      <DirectoryScopeLabel
        key={entry.id}
        label={entry.label}
        newlyDiscovered={entry.newlyDiscovered ? copy.newlyDiscovered : null}
        unavailable={
          entry.unavailable
            ? { badge: copy.unavailable, reason: copy.unavailableReason }
            : null
        }
      />
    );
    if (readOnlyReason !== undefined) {
      return {
        children,
        id: entry.id,
        label,
        readOnly: true,
        reason: readOnlyReason,
      };
    }
    return { children, id: entry.id, label };
  });
}

function toAutoExcludedNodes(
  folders: readonly AutoExcludedDirectory[],
  reason: string
): CheckboxTreeNode[] {
  return folders.map((folder) => ({
    id: folder.id,
    label: (
      <DirectoryScopeLabel
        key={folder.id}
        label={folder.label}
        newlyDiscovered={null}
        unavailable={null}
      />
    ),
    readOnly: true,
    reason,
  }));
}

function DirectoryScopeLabel({
  label,
  newlyDiscovered,
  unavailable,
}: {
  label: string;
  newlyDiscovered: string | null;
  unavailable: { badge: string; reason: string } | null;
}) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate">{label}</span>
        {newlyDiscovered === null ? null : (
          <>
            {" "}
            <Badge data-slot="directory-scope-new" variant="info">
              {newlyDiscovered}
            </Badge>
          </>
        )}
        {unavailable === null ? null : (
          <>
            {" "}
            <Badge data-slot="directory-scope-unavailable" variant="warning">
              {unavailable.badge}
            </Badge>
          </>
        )}
      </span>
      {unavailable === null ? null : (
        <>
          {" "}
          <span
            className="whitespace-normal text-muted-foreground text-xs"
            data-slot="directory-scope-unavailable-reason"
          >
            {unavailable.reason}
          </span>
        </>
      )}
    </span>
  );
}

export function DirectoryScopeList({
  entries,
  includedIds,
  onIncludedIdsChange,
  autoExcluded = NO_FOLDERS,
  copy,
  expandedIds,
  defaultExpandedIds,
  onExpandedChange,
  readOnlyReason,
  className,
}: DirectoryScopeListProps) {
  const autoExcludedHeadingId = useId();
  const lockReason = readOnlyReason?.trim() ? readOnlyReason : undefined;
  const {
    newlyDiscovered,
    unavailable,
    unavailableReason,
    autoExcludedReason,
  } = copy;
  const nodes = useMemo(
    () =>
      toDirectoryScopeNodes(
        entries,
        {
          newlyDiscovered,
          unavailable,
          unavailableReason,
        },
        lockReason
      ),
    [entries, newlyDiscovered, unavailable, unavailableReason, lockReason]
  );
  const autoExcludedNodes = useMemo(
    () => toAutoExcludedNodes(autoExcluded, autoExcludedReason),
    [autoExcluded, autoExcludedReason]
  );
  const hasSelection = includedIds.some(
    (id) => !autoExcluded.some((folder) => folder.id === id)
  );
  return (
    <div
      className={cn("flex flex-col gap-3", className)}
      data-slot="directory-scope-list"
    >
      {entries.length === 0 ? (
        <Empty
          className="border px-3 py-4 md:px-3 md:py-4"
          data-slot="directory-scope-empty"
        >
          <EmptyDescription>{copy.empty}</EmptyDescription>
        </Empty>
      ) : (
        <>
          <p
            className="text-muted-foreground text-sm empty:hidden"
            data-slot="directory-scope-no-selection"
            role="status"
          >
            {hasSelection ? null : copy.noSelection}
          </p>
          <CheckboxTree
            aria-label={copy.treeLabel}
            checkedIds={includedIds}
            defaultExpandedIds={defaultExpandedIds}
            expandedIds={expandedIds}
            nodes={nodes}
            onCheckedChange={
              lockReason === undefined ? onIncludedIdsChange : undefined
            }
            onExpandedChange={onExpandedChange}
          />
        </>
      )}
      {autoExcluded.length > 0 ? (
        <section
          className="flex flex-col gap-1 border-t pt-3"
          data-slot="directory-scope-auto-excluded"
        >
          <p
            className="font-medium text-muted-foreground text-xs"
            id={autoExcludedHeadingId}
          >
            {copy.autoExcludedHeading}
          </p>
          <CheckboxTree
            aria-labelledby={autoExcludedHeadingId}
            checkedIds={NOTHING_INCLUDED}
            nodes={autoExcludedNodes}
          />
        </section>
      ) : null}
    </div>
  );
}

const NOTHING_INCLUDED: readonly string[] = [];
const NO_FOLDERS: readonly AutoExcludedDirectory[] = [];
