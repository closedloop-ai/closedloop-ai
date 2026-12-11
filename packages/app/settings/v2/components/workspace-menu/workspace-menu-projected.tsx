"use client";

import {
  buildMembersSettingsRoute,
  buildSettingsPanelRoute,
} from "@repo/api/src/types/settings-route-links";
import {
  isWorkspaceMenuEntryRendered,
  WORKSPACE_MENU_ENTRY_LABEL,
  type WorkspaceMenuCapabilities,
  WorkspaceMenuEntryId,
  type WorkspaceMenuProjection,
} from "@repo/api/src/types/workspace-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { ThemeSubmenu } from "@repo/design-system/components/ui/theme-submenu";
import { Link } from "@repo/navigation/link";
import { useOrgPath } from "@repo/navigation/use-org-path";
import type { ReactNode } from "react";
import type { WorkspaceMenuHostAdapter } from "../../../../shared/workspace-menu-host/workspace-menu-host-adapter";
import { DownloadDesktopItem } from "./workspace-menu-download-item";
import {
  type WorkspaceMenuInviteController,
  WorkspaceMenuInviteItem,
} from "./workspace-menu-invite-item";
import { useSignOut } from "./workspace-menu-sign-out";
import { ITEM_CLASSNAME, PANEL_CLASSNAME } from "./workspace-menu-styles";
import { WorkspaceMenuTrigger } from "./workspace-menu-trigger";

export function WorkspaceMenuShell({
  children,
  onOpenChange,
  open,
  projection,
}: {
  children: ReactNode;
  onOpenChange: (next: boolean) => void;
  open: boolean;
  projection: WorkspaceMenuProjection;
}) {
  return (
    <DropdownMenu onOpenChange={onOpenChange} open={open}>
      <DropdownMenuTrigger asChild>
        <WorkspaceMenuTrigger projection={projection} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className={`w-72 ${PANEL_CLASSNAME}`}
        side="bottom"
        sideOffset={6}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DestinationItems({
  adapter,
  capabilities,
  invite,
}: {
  adapter: WorkspaceMenuHostAdapter;
  capabilities: WorkspaceMenuCapabilities;
  invite?: WorkspaceMenuInviteController;
}) {
  const buildOrgPath = useOrgPath();
  const diagnosticsHref = adapter.diagnosticsHref;
  const showDiagnostics =
    isWorkspaceMenuEntryRendered(
      capabilities[WorkspaceMenuEntryId.Diagnostics]
    ) && Boolean(diagnosticsHref);

  return (
    <>
      {isWorkspaceMenuEntryRendered(
        capabilities[WorkspaceMenuEntryId.Settings]
      ) ? (
        <DropdownMenuItem asChild className={ITEM_CLASSNAME}>
          <Link href={buildOrgPath(buildSettingsPanelRoute())}>
            {WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings]}
          </Link>
        </DropdownMenuItem>
      ) : null}

      {showDiagnostics && diagnosticsHref ? (
        <DropdownMenuItem asChild className={ITEM_CLASSNAME}>
          <Link href={diagnosticsHref}>
            {WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Diagnostics]}
          </Link>
        </DropdownMenuItem>
      ) : null}

      {isWorkspaceMenuEntryRendered(
        capabilities[WorkspaceMenuEntryId.Members]
      ) ? (
        <DropdownMenuItem asChild className={ITEM_CLASSNAME}>
          <Link href={buildOrgPath(buildMembersSettingsRoute())}>
            {WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Members]}
          </Link>
        </DropdownMenuItem>
      ) : null}

      {invite ? <WorkspaceMenuInviteItem invite={invite} /> : null}

      <ThemeSubmenu
        contentClassName={PANEL_CLASSNAME}
        icon={null}
        itemClassName={ITEM_CLASSNAME}
      />
    </>
  );
}

export function SignOutItem({
  capabilities,
  signOut,
  signOutFailed,
}: {
  capabilities: WorkspaceMenuCapabilities;
  signOut: () => void;
  signOutFailed: boolean;
}) {
  return (
    <>
      {isWorkspaceMenuEntryRendered(
        capabilities[WorkspaceMenuEntryId.LogOut]
      ) ? (
        <DropdownMenuItem
          className={ITEM_CLASSNAME}
          onSelect={(event) => {
            event.preventDefault();
            signOut();
          }}
        >
          {WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.LogOut]}
        </DropdownMenuItem>
      ) : null}

      {signOutFailed ? (
        <DropdownMenuLabel className="font-normal text-destructive text-xs">
          Could not sign out. You are still signed in — try again.
        </DropdownMenuLabel>
      ) : null}
    </>
  );
}

export function ProjectedWorkspaceMenu({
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
  projection: WorkspaceMenuProjection;
}) {
  const canCreateAccount = isWorkspaceMenuEntryRendered(
    capabilities[WorkspaceMenuEntryId.CreateAccount]
  );
  const canSignIn = isWorkspaceMenuEntryRendered(
    capabilities[WorkspaceMenuEntryId.SignIn]
  );
  const { signOut, signOutFailed } = useSignOut(adapter);

  return (
    <WorkspaceMenuShell
      onOpenChange={onOpenChange}
      open={open}
      projection={projection}
    >
      {canSignIn && adapter.requestSignIn ? (
        <DropdownMenuItem
          className={ITEM_CLASSNAME}
          onSelect={adapter.requestSignIn}
        >
          {WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.SignIn]}
        </DropdownMenuItem>
      ) : null}
      {canCreateAccount && adapter.requestAccount ? (
        <DropdownMenuItem
          className={ITEM_CLASSNAME}
          onSelect={adapter.requestAccount}
        >
          {WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.CreateAccount]}
        </DropdownMenuItem>
      ) : null}
      {(canSignIn && adapter.requestSignIn) ||
      (canCreateAccount && adapter.requestAccount) ? (
        <DropdownMenuSeparator />
      ) : null}
      <DestinationItems adapter={adapter} capabilities={capabilities} />

      <DownloadDesktopItem
        capabilities={capabilities}
        downloadUrl={projection.downloadUrl}
      />

      <SignOutItem
        capabilities={capabilities}
        signOut={signOut}
        signOutFailed={signOutFailed}
      />
    </WorkspaceMenuShell>
  );
}
