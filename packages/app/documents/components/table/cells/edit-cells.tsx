"use client";

import { ArtifactPriorityEditor } from "@repo/app/documents/components/artifact-priority/artifact-priority-editor";
import { useDocumentCellClasses } from "@repo/app/documents/components/table/cells/cell-frame";
import { CellTooltip } from "@repo/app/documents/components/table/cells/cell-tooltip";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { RowEditContext } from "@repo/app/documents/components/table/row-edit-context";
import { getRowTypeConfig } from "@repo/app/documents/components/table/row-type-registry";
import { documentRowPrioritySupport } from "@repo/app/documents/lib/document-row-priority-surface";
import { AssigneeAvatar } from "@repo/app/shared/components/assignee-avatar";
import { ArtifactPriorityVariant } from "@repo/app/shared/lib/artifact-priority-ownership";
import {
  ensureDate,
  formatDateForInput,
  formatUtcDateForInput,
  parseDateUtc,
} from "@repo/app/shared/lib/date-utils";
import { DUE_DATE_LABEL } from "@repo/app/shared/lib/due-date-label";
import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import {
  getUserDisplayName,
  UNASSIGNED_ASSIGNEE_LABEL,
} from "@repo/app/shared/lib/user-utils";
import { InlineScalarCell } from "@repo/design-system/components/ui/inline-scalar-cell";
import { UserSelectPopover } from "@repo/design-system/components/ui/user-select-popover";
import { cn } from "@repo/design-system/lib/utils";
import { useCallback, useContext, useEffect, useRef } from "react";

export function DueDateCell({ item }: { item: DocumentRowItem }) {
  const { onUpdateDueDate } = useContext(RowEditContext);
  const cells = useDocumentCellClasses();

  const rowEditable = getRowTypeConfig(item)?.editable !== false;
  const feedbackOwnerAvailableRef = useRef(false);
  const feedbackOwnerAvailable = rowEditable && Boolean(onUpdateDueDate);
  feedbackOwnerAvailableRef.current = feedbackOwnerAvailable;
  useEffect(() => {
    feedbackOwnerAvailableRef.current = feedbackOwnerAvailable;
    return () => {
      feedbackOwnerAvailableRef.current = false;
    };
  }, [feedbackOwnerAvailable]);
  const recoverableErrorOwner = useCallback(
    () => feedbackOwnerAvailableRef.current,
    []
  );
  if (!rowEditable) {
    return (
      <div className={cn(cells.box, "text-muted-foreground text-xs")}>—</div>
    );
  }

  const onCommit = (next: string) =>
    onUpdateDueDate?.(
      item.data.id,
      dueDateFromInput(item, next),
      recoverableErrorOwner
    );
  return (
    <div className={cn(cells.bareBox, "flex items-center px-3")}>
      <InlineScalarCell
        label={DUE_DATE_LABEL}
        onCommit={onCommit}
        readOnly={!onUpdateDueDate}
        retainRejectedDraft
        saveErrorMessage={INLINE_EDIT_SAVE_ERROR_MESSAGE}
        type="date"
        value={dueDateInputValue(item)}
      />
    </div>
  );
}

function AssigneeContent({
  assignee,
}: {
  assignee: DocumentRowItem["data"]["assignee"] | null;
}) {
  return (
    <>
      <div className="flex shrink-0 items-center justify-center p-1.5">
        <AssigneeAvatar
          assignee={assignee}
          className="size-5"
          decorative={Boolean(assignee)}
          disableLink
          disableTooltip
        />
      </div>
      {assignee && (
        <span className="truncate font-medium text-muted-foreground text-xs">
          {getUserDisplayName(assignee)}
        </span>
      )}
    </>
  );
}

export function AssigneeCell({ item }: { item: DocumentRowItem }) {
  const { onUpdateAssignee, teamMembers } = useContext(RowEditContext);
  const cells = useDocumentCellClasses();
  if (getRowTypeConfig(item)?.editable === false) {
    return (
      <div className={cn(cells.box, "text-muted-foreground text-xs")}>—</div>
    );
  }
  const assignee = item.data.assignee ?? null;
  const assigneeLabel = assignee
    ? getUserDisplayName(assignee)
    : UNASSIGNED_ASSIGNEE_LABEL;

  if (!(onUpdateAssignee && teamMembers)) {
    return (
      <CellTooltip text={assigneeLabel}>
        <div className={cn(cells.box, "gap-0")}>
          <AssigneeContent assignee={assignee} />
        </div>
      </CellTooltip>
    );
  }

  return (
    <CellTooltip text={assigneeLabel}>
      <div className={cells.trackBox}>
        <UserSelectPopover
          onSelect={(user) => onUpdateAssignee(item.data.id, user?.id ?? null)}
          trigger={
            <button
              className={cn(cells.trackControl, "gap-0 hover:bg-muted/50")}
              onClick={(e) => e.stopPropagation()}
              type="button"
            >
              <AssigneeContent assignee={assignee} />
            </button>
          }
          users={teamMembers}
          value={
            assignee
              ? {
                  id: assignee.id,
                  name: getUserDisplayName(assignee),
                  avatarUrl: assignee.avatarUrl || undefined,
                }
              : null
          }
        />
      </div>
    </CellTooltip>
  );
}

export function PriorityCell({ item }: { item: DocumentRowItem }) {
  const { onUpdatePriority, surfaceVariant } = useContext(RowEditContext);
  const cells = useDocumentCellClasses();
  const support = documentRowPrioritySupport(item.kind);
  if (!support.supported) {
    return (
      <div className={cn(cells.box, "text-muted-foreground text-xs")}>—</div>
    );
  }
  const readOnly = getRowTypeConfig(item)?.editable === false;
  const priority = item.data.priority ?? null;
  const variant =
    surfaceVariant === "my-tasks"
      ? ArtifactPriorityVariant.CompactCell
      : ArtifactPriorityVariant.Label;

  return (
    <ArtifactPriorityEditor
      className={cn(cells.box, "gap-0")}
      onSelect={
        onUpdatePriority && ((value) => onUpdatePriority(item.data.id, value))
      }
      priority={priority}
      readOnly={readOnly}
      support={support}
      variant={variant}
    />
  );
}

function dueDateInputValue(item: DocumentRowItem): string {
  if (item.kind === "project") {
    return item.data.targetDate ? formatDateForInput(item.data.targetDate) : "";
  }
  return item.data.dueDate ? formatUtcDateForInput(item.data.dueDate) : "";
}

function dueDateFromInput(item: DocumentRowItem, value: string): Date | null {
  if (!value) {
    return null;
  }
  return item.kind === "project" ? ensureDate(value) : parseDateUtc(value);
}
