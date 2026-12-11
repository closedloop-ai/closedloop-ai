"use client";

import {
  isWorkspaceMenuEntryRendered,
  WORKSPACE_MENU_ENTRY_LABEL,
  type WorkspaceMenuCapabilities,
  WorkspaceMenuEntryId,
} from "@repo/api/src/types/workspace-menu";
import { InviteTeamDialog } from "@repo/app/organizations/components/invite-team-dialog";
import { DropdownMenuItem } from "@repo/design-system/components/ui/dropdown-menu";
import { useCallback, useEffect, useState } from "react";
import { ITEM_CLASSNAME } from "./workspace-menu-styles";

export type WorkspaceMenuInviteController = {
  rendered: boolean;
  open: boolean;
  setOpen: (next: boolean) => void;
  openDialog: () => void;
};

export function useWorkspaceMenuInvite(
  capabilities: WorkspaceMenuCapabilities
): WorkspaceMenuInviteController {
  const [open, setOpen] = useState(false);
  const openDialog = useCallback(() => setOpen(true), []);
  const rendered = isWorkspaceMenuEntryRendered(
    capabilities[WorkspaceMenuEntryId.Invite]
  );

  useEffect(() => {
    if (!rendered) {
      setOpen(false);
    }
  }, [rendered]);

  return {
    rendered,
    open,
    setOpen,
    openDialog,
  };
}

export function WorkspaceMenuInviteItem({
  invite,
}: {
  invite: WorkspaceMenuInviteController;
}) {
  if (!invite.rendered) {
    return null;
  }
  return (
    <DropdownMenuItem
      aria-haspopup="dialog"
      className={ITEM_CLASSNAME}
      onSelect={invite.openDialog}
    >
      {WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Invite]}
    </DropdownMenuItem>
  );
}

export function WorkspaceMenuInviteDialog({
  invite,
}: {
  invite: WorkspaceMenuInviteController;
}) {
  if (!invite.rendered) {
    return null;
  }
  return <InviteTeamDialog onOpenChange={invite.setOpen} open={invite.open} />;
}
