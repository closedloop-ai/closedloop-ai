"use client";

import {
  WORKSPACE_MENU_ENTRY_LABEL,
  type WorkspaceMenuCapabilities,
  WorkspaceMenuCapabilityReason,
  WorkspaceMenuEntryId,
  type WorkspaceMenuProjection,
  WorkspaceMenuProjectionStatus,
  type WorkspaceMenuWorkspaceSummary,
} from "@repo/api/src/types/workspace-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@repo/design-system/components/ui/dialog";
import { DropdownMenuSeparator } from "@repo/design-system/components/ui/dropdown-menu";
import { useCallback, useState } from "react";
import { useWorkspaceMenuHostAdapter } from "../../../../shared/workspace-menu-host/provider";
import type { WorkspaceMenuHostAdapter } from "../../../../shared/workspace-menu-host/workspace-menu-host-adapter";
import { WorkspaceMenuAccountLabel } from "./workspace-menu-account-label";
import { DownloadDesktopItem } from "./workspace-menu-download-item";
import {
  useWorkspaceMenuInvite,
  WorkspaceMenuInviteDialog,
} from "./workspace-menu-invite-item";
import {
  DestinationItems,
  ProjectedWorkspaceMenu,
  SignOutItem,
  WorkspaceMenuShell,
} from "./workspace-menu-projected";
import { useSignOut } from "./workspace-menu-sign-out";
import { WorkspaceMenuTrigger } from "./workspace-menu-trigger";
import {
  hasSwitcherSubmenu,
  WorkspaceSwitcherSubmenu,
} from "./workspace-switcher-submenu";

function useMenuActions(
  adapter: WorkspaceMenuHostAdapter,
  activeWorkspaceId: string
) {
  const { signOut, signOutFailed } = useSignOut(adapter);

  const switchWorkspace = useCallback(
    (workspace: WorkspaceMenuWorkspaceSummary) => {
      if (workspace.id === activeWorkspaceId) {
        return;
      }
      adapter.switchWorkspace?.(workspace).catch(() => undefined);
    },
    [activeWorkspaceId, adapter]
  );

  return { signOut, signOutFailed, switchWorkspace };
}

function ReadyWorkspaceMenu({
  adapter,
  capabilities,
  onOpenChange,
  open,
  projection,
}: {
  adapter: WorkspaceMenuHostAdapter;
  capabilities: WorkspaceMenuCapabilities;
  onOpenChange: (next: boolean) => void;
  open: boolean;
  projection: Extract<
    WorkspaceMenuProjection,
    { status: typeof WorkspaceMenuProjectionStatus.Ready }
  >;
}) {
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false);
  const invite = useWorkspaceMenuInvite(capabilities);
  const { signOut, signOutFailed, switchWorkspace } = useMenuActions(
    adapter,
    projection.activeWorkspace.id
  );

  return (
    <>
      <WorkspaceMenuShell
        onOpenChange={onOpenChange}
        open={open}
        projection={projection}
      >
        <DestinationItems
          adapter={adapter}
          capabilities={capabilities}
          invite={invite}
        />

        <DownloadDesktopItem
          capabilities={capabilities}
          downloadUrl={projection.downloadUrl}
        />

        <DropdownMenuSeparator />

        <WorkspaceSwitcherSubmenu
          activeWorkspaceId={projection.activeWorkspace.id}
          actor={projection.actor}
          capabilities={capabilities}
          onCreateWorkspace={() => setCreateWorkspaceOpen(true)}
          onSwitchWorkspace={switchWorkspace}
          workspaces={projection.workspaces}
        />

        {hasSwitcherSubmenu(capabilities) ? null : (
          <WorkspaceMenuAccountLabel actor={projection.actor} />
        )}

        <SignOutItem
          capabilities={capabilities}
          signOut={signOut}
          signOutFailed={signOutFailed}
        />
      </WorkspaceMenuShell>

      <WorkspaceMenuInviteDialog invite={invite} />

      {adapter.createWorkspaceSlot ? (
        <Dialog
          onOpenChange={setCreateWorkspaceOpen}
          open={createWorkspaceOpen}
        >
          <DialogContent className="max-w-fit border-none bg-transparent p-0 shadow-none">
            <DialogHeader className="sr-only">
              <DialogTitle>
                {
                  WORKSPACE_MENU_ENTRY_LABEL[
                    WorkspaceMenuEntryId.CreateWorkspace
                  ]
                }
              </DialogTitle>
            </DialogHeader>
            {adapter.createWorkspaceSlot}
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

function HostedWorkspaceMenu({
  adapter,
}: {
  adapter: WorkspaceMenuHostAdapter;
}) {
  const [open, setOpen] = useState(false);
  const projection = adapter.useWorkspaceMenuProjection({ open });
  const capabilities = adapter.useWorkspaceMenuCapabilities({ open });

  if (projection.status === WorkspaceMenuProjectionStatus.Ready) {
    return (
      <ReadyWorkspaceMenu
        adapter={adapter}
        capabilities={capabilities}
        onOpenChange={setOpen}
        open={open}
        projection={projection}
      />
    );
  }

  return (
    <ProjectedWorkspaceMenu
      adapter={adapter}
      capabilities={capabilities}
      onOpenChange={setOpen}
      open={open}
      projection={projection}
    />
  );
}

export function WorkspaceMenu() {
  const adapter = useWorkspaceMenuHostAdapter();

  if (!adapter) {
    return (
      <WorkspaceMenuTrigger
        disabled
        projection={{
          status: WorkspaceMenuProjectionStatus.Error,
          reason: WorkspaceMenuCapabilityReason.ReadFailed,
          downloadUrl: null,
        }}
      />
    );
  }

  return <HostedWorkspaceMenu adapter={adapter} />;
}
