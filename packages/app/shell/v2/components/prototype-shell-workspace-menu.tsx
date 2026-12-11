"use client";

import {
  type WorkspaceMenuCapabilities,
  WorkspaceMenuCapabilityReason,
  WorkspaceMenuEntryId,
  type WorkspaceMenuProjection,
  workspaceMenuCapabilityReady,
  workspaceMenuCapabilityUnavailable,
} from "@repo/api/src/types/workspace-menu";
import { WorkspaceMenu } from "@repo/app/settings/v2/components/workspace-menu/workspace-menu";
import { useMemo, useState } from "react";
import { WorkspaceMenuHostAdapterProvider } from "../../../shared/workspace-menu-host/provider";
import { buildWebWorkspaceMenuCapabilities } from "../../../shared/workspace-menu-host/workspace-menu-capabilities";
import type { WorkspaceMenuHostAdapter } from "../../../shared/workspace-menu-host/workspace-menu-host-adapter";
import {
  createWebWorkspaceMenuHostAdapterFixture,
  READY_WORKSPACE_MENU_PROJECTION,
} from "../../../shared/workspace-menu-host/workspace-menu-host-fixtures";

const PROTOTYPE_WORKSPACE_MENU_CAPABILITIES: WorkspaceMenuCapabilities = {
  ...buildWebWorkspaceMenuCapabilities({
    download: workspaceMenuCapabilityReady(),
  }),
  [WorkspaceMenuEntryId.CreateWorkspace]: workspaceMenuCapabilityUnavailable(
    WorkspaceMenuCapabilityReason.NotSupportedOnHost
  ),
  [WorkspaceMenuEntryId.LogOut]: workspaceMenuCapabilityUnavailable(
    WorkspaceMenuCapabilityReason.NotSupportedOnHost
  ),
};

const PROTOTYPE_WORKSPACES = READY_WORKSPACE_MENU_PROJECTION.workspaces;

export function PrototypeShellWorkspaceMenu() {
  const adapter = usePrototypeWorkspaceMenuAdapter();

  return (
    <WorkspaceMenuHostAdapterProvider adapter={adapter}>
      <WorkspaceMenu />
    </WorkspaceMenuHostAdapterProvider>
  );
}

function usePrototypeWorkspaceMenuAdapter(): WorkspaceMenuHostAdapter {
  const [activeWorkspaceId, setActiveWorkspaceId] = useState(
    READY_WORKSPACE_MENU_PROJECTION.activeWorkspace.id
  );

  return useMemo(() => {
    const projection: WorkspaceMenuProjection = {
      ...READY_WORKSPACE_MENU_PROJECTION,
      activeWorkspace:
        PROTOTYPE_WORKSPACES.find(
          (workspace) => workspace.id === activeWorkspaceId
        ) ?? READY_WORKSPACE_MENU_PROJECTION.activeWorkspace,
    };

    return createWebWorkspaceMenuHostAdapterFixture({
      createWorkspaceSlot: undefined,
      switchWorkspace: (workspace) => {
        setActiveWorkspaceId(workspace.id);
        return Promise.resolve();
      },
      useWorkspaceMenuCapabilities: () => PROTOTYPE_WORKSPACE_MENU_CAPABILITIES,
      useWorkspaceMenuProjection: () => projection,
    });
  }, [activeWorkspaceId]);
}
