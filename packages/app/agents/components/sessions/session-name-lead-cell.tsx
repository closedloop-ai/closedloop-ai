"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import { InlineNameCell } from "@repo/design-system/components/ui/inline-name-cell";
import {
  useSessionRenameOwnerGate,
  useSessionRenamePreconditions,
} from "../../hooks/use-session-rename-affordance";
import { sessionRowOwnerSubject } from "../../lib/session-owner";
import { SessionsListLeadCell } from "./sessions-list-surface-rows";

export function SessionNameLeadCell({
  getSessionHref,
  row,
  showStatusIcon = false,
}: Readonly<{
  getSessionHref?: (row: SessionTableRow) => string | null;
  row: SessionTableRow;
  showStatusIcon?: boolean;
}>) {
  const ready = useSessionRenamePreconditions(row.id);
  const plainLead = (
    <SessionsListLeadCell
      getSessionHref={getSessionHref}
      row={row}
      showStatusIcon={showStatusIcon}
    />
  );
  const name = row.name;
  if (!(ready && name)) {
    return plainLead;
  }
  return (
    <EditableSessionNameLead
      getSessionHref={getSessionHref}
      name={name}
      row={row}
      showStatusIcon={showStatusIcon}
    />
  );
}

function EditableSessionNameLead({
  getSessionHref,
  name,
  row,
  showStatusIcon,
}: Readonly<{
  getSessionHref?: (row: SessionTableRow) => string | null;
  name: string;
  row: SessionTableRow;
  showStatusIcon: boolean;
}>) {
  const { canRename, rename } = useSessionRenameOwnerGate(
    sessionRowOwnerSubject(row),
    ArtifactStatusEditSurface.InlineCell
  );
  if (!canRename) {
    return (
      <SessionsListLeadCell
        getSessionHref={getSessionHref}
        row={row}
        showStatusIcon={showStatusIcon}
      />
    );
  }
  const label = `Edit session name for ${name}`;
  const onCommit = (
    next: string,
    expectedName: string,
    recoverableErrorOwner?: () => boolean
  ) =>
    rename.mutateAsync({
      sessionId: row.id,
      name: next,
      expectedName,
      ...(recoverableErrorOwner ? { recoverableErrorOwner } : {}),
    });
  const renderValue = (shown: string) => (
    <SessionsListLeadCell
      getSessionHref={getSessionHref}
      row={{ ...row, name: shown }}
      showStatusIcon={showStatusIcon}
    />
  );
  return (
    <InlineNameCell
      label={label}
      onCommit={onCommit}
      renderValue={renderValue}
      retainRejectedDraft
      saveErrorMessage={INLINE_EDIT_SAVE_ERROR_MESSAGE}
      value={name}
    />
  );
}
