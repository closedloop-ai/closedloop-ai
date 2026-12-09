import { WorkspaceMenu } from "@repo/app/settings/v2/components/workspace-menu/workspace-menu";
import { DesktopWorkspaceMenuHostProvider } from "../../workspace-menu-host/desktop-workspace-menu-host-provider";

export function WorkspaceHeader() {
  return (
    <DesktopWorkspaceMenuHostProvider>
      <WorkspaceMenu />
    </DesktopWorkspaceMenuHostProvider>
  );
}
