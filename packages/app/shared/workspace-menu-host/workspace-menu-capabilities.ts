import {
  DESKTOP_OMITTED_WORKSPACE_MENU_ENTRIES,
  type WorkspaceMenuCapabilities,
  type WorkspaceMenuCapability,
  WorkspaceMenuCapabilityReason,
  WorkspaceMenuEntryId,
  WorkspaceMenuProjectionStatus,
  workspaceMenuCapabilityError,
  workspaceMenuCapabilityPending,
  workspaceMenuCapabilityReady,
  workspaceMenuCapabilityUnavailable,
} from "@repo/api/src/types/workspace-menu";

export type WebWorkspaceMenuCapabilityInput = {
  download: WorkspaceMenuCapability;
};

export type DesktopWorkspaceMenuCapabilityInput = {
  isGuest: boolean;
};

export function buildWebWorkspaceMenuCapabilities(
  input: WebWorkspaceMenuCapabilityInput
): WorkspaceMenuCapabilities {
  return {
    [WorkspaceMenuEntryId.Settings]: workspaceMenuCapabilityReady(),
    [WorkspaceMenuEntryId.Members]: workspaceMenuCapabilityReady(),
    [WorkspaceMenuEntryId.Invite]: workspaceMenuCapabilityUnavailable(
      WorkspaceMenuCapabilityReason.NotSupportedOnHost
    ),
    [WorkspaceMenuEntryId.DownloadDesktop]: input.download,
    [WorkspaceMenuEntryId.SwitchWorkspace]: workspaceMenuCapabilityReady(),
    [WorkspaceMenuEntryId.CreateWorkspace]: workspaceMenuCapabilityReady(),
    [WorkspaceMenuEntryId.Diagnostics]: workspaceMenuCapabilityUnavailable(
      WorkspaceMenuCapabilityReason.NotSupportedOnHost
    ),
    [WorkspaceMenuEntryId.LogOut]: workspaceMenuCapabilityReady(),
    [WorkspaceMenuEntryId.CreateAccount]: workspaceMenuCapabilityUnavailable(
      WorkspaceMenuCapabilityReason.AlreadySignedIn
    ),
    [WorkspaceMenuEntryId.SignIn]: workspaceMenuCapabilityUnavailable(
      WorkspaceMenuCapabilityReason.AlreadySignedIn
    ),
  };
}

export function buildDesktopWorkspaceMenuCapabilities(
  input: DesktopWorkspaceMenuCapabilityInput
): WorkspaceMenuCapabilities {
  const needsIdentity = workspaceMenuCapabilityUnavailable(
    WorkspaceMenuCapabilityReason.SignedOut
  );

  const capabilities: WorkspaceMenuCapabilities = {
    [WorkspaceMenuEntryId.Settings]: workspaceMenuCapabilityReady(),
    [WorkspaceMenuEntryId.Members]: input.isGuest
      ? needsIdentity
      : workspaceMenuCapabilityReady(),
    [WorkspaceMenuEntryId.Invite]: input.isGuest
      ? needsIdentity
      : workspaceMenuCapabilityReady(),
    [WorkspaceMenuEntryId.DownloadDesktop]: workspaceMenuCapabilityReady(),
    [WorkspaceMenuEntryId.SwitchWorkspace]: workspaceMenuCapabilityReady(),
    [WorkspaceMenuEntryId.CreateWorkspace]: workspaceMenuCapabilityReady(),
    [WorkspaceMenuEntryId.Diagnostics]: workspaceMenuCapabilityReady(),
    [WorkspaceMenuEntryId.LogOut]: input.isGuest
      ? needsIdentity
      : workspaceMenuCapabilityReady(),
    [WorkspaceMenuEntryId.CreateAccount]: input.isGuest
      ? workspaceMenuCapabilityReady()
      : workspaceMenuCapabilityUnavailable(
          WorkspaceMenuCapabilityReason.AlreadySignedIn
        ),
    [WorkspaceMenuEntryId.SignIn]: input.isGuest
      ? workspaceMenuCapabilityReady()
      : workspaceMenuCapabilityUnavailable(
          WorkspaceMenuCapabilityReason.AlreadySignedIn
        ),
  };

  for (const entry of DESKTOP_OMITTED_WORKSPACE_MENU_ENTRIES) {
    capabilities[entry] = workspaceMenuCapabilityUnavailable(
      WorkspaceMenuCapabilityReason.NotSupportedOnHost
    );
  }

  return capabilities;
}

export const STANDINGS_WITHOUT_A_WORKSPACE: readonly WorkspaceMenuProjectionStatus[] =
  Object.freeze([
    WorkspaceMenuProjectionStatus.Pending,
    WorkspaceMenuProjectionStatus.Error,
  ]);

export const STANDINGS_WITHOUT_A_SESSION: readonly WorkspaceMenuProjectionStatus[] =
  Object.freeze([WorkspaceMenuProjectionStatus.Pending]);

export function narrowCapabilityToStanding(
  capability: WorkspaceMenuCapability,
  standing: WorkspaceMenuProjectionStatus,
  withholdIn: readonly WorkspaceMenuProjectionStatus[]
): WorkspaceMenuCapability {
  if (!withholdIn.includes(standing)) {
    return capability;
  }
  if (standing === WorkspaceMenuProjectionStatus.Pending) {
    return workspaceMenuCapabilityPending();
  }
  return workspaceMenuCapabilityError(WorkspaceMenuCapabilityReason.ReadFailed);
}
