"use client";

import { WorkspaceMenu } from "@repo/app/settings/v2/components/workspace-menu/workspace-menu";
import { WebWorkspaceMenuHostProvider } from "@/lib/workspace-menu-host/web-workspace-menu-host-provider";

export function WorkspaceHeader() {
  return (
    <WebWorkspaceMenuHostProvider>
      <WorkspaceMenu />
    </WebWorkspaceMenuHostProvider>
  );
}
