import { SettingsPanelHost } from "./settings-panel.ts";

export const WorkspaceMenuEntryId = {
  Settings: "settings",
  Members: "members",
  Invite: "invite",
  DownloadDesktop: "download-desktop",
  SwitchWorkspace: "switch-workspace",
  CreateWorkspace: "create-workspace",
  Diagnostics: "diagnostics",
  LogOut: "log-out",
  CreateAccount: "create-account",
  SignIn: "sign-in",
} as const;

export type WorkspaceMenuEntryId =
  (typeof WorkspaceMenuEntryId)[keyof typeof WorkspaceMenuEntryId];

export const WorkspaceMenuCapabilityStatus = {
  Ready: "ready",

  Pending: "pending",
  Unavailable: "unavailable",
  Error: "error",
} as const;

export type WorkspaceMenuCapabilityStatus =
  (typeof WorkspaceMenuCapabilityStatus)[keyof typeof WorkspaceMenuCapabilityStatus];

export const WorkspaceMenuCapabilityReason = {
  NotSupportedOnHost: "not-supported-on-host",

  ReadFailed: "read-failed",

  SignedOut: "signed-out",
  /** The download is not offered while the reader's own Desktop is online. */
  DesktopAlreadyActive: "desktop-already-active",

  AlreadySignedIn: "already-signed-in",
} as const;

export type WorkspaceMenuCapabilityReason =
  (typeof WorkspaceMenuCapabilityReason)[keyof typeof WorkspaceMenuCapabilityReason];

export type WorkspaceMenuCapability =
  | { status: typeof WorkspaceMenuCapabilityStatus.Ready }
  | { status: typeof WorkspaceMenuCapabilityStatus.Pending }
  | {
      status:
        | typeof WorkspaceMenuCapabilityStatus.Unavailable
        | typeof WorkspaceMenuCapabilityStatus.Error;
      reason: WorkspaceMenuCapabilityReason;
    };

export type WorkspaceMenuCapabilities = Record<
  WorkspaceMenuEntryId,
  WorkspaceMenuCapability
>;

export const WORKSPACE_MENU_ENTRY_LABEL: Record<WorkspaceMenuEntryId, string> =
  {
    [WorkspaceMenuEntryId.Settings]: "Settings",
    [WorkspaceMenuEntryId.Members]: "Invite and manage members",

    [WorkspaceMenuEntryId.Invite]: "Invite members",
    [WorkspaceMenuEntryId.DownloadDesktop]: "Download desktop app",
    [WorkspaceMenuEntryId.SwitchWorkspace]: "Switch workspace",
    [WorkspaceMenuEntryId.CreateWorkspace]: "Create a workspace",
    [WorkspaceMenuEntryId.Diagnostics]: "Diagnostics",
    [WorkspaceMenuEntryId.LogOut]: "Log out",
    [WorkspaceMenuEntryId.CreateAccount]: "Create account",

    [WorkspaceMenuEntryId.SignIn]: "Sign in",
  };

export const WORKSPACE_MENU_ENTRY_IDS = Object.keys(
  WORKSPACE_MENU_ENTRY_LABEL
) as readonly WorkspaceMenuEntryId[];

export const WORKSPACE_MENU_TRIGGER_LABEL = "Open account menu";

export const WorkspaceMenuProjectionStatus = {
  Ready: "ready",

  Guest: "guest",

  Pending: "pending",
  Error: "error",
} as const;

export type WorkspaceMenuProjectionStatus =
  (typeof WorkspaceMenuProjectionStatus)[keyof typeof WorkspaceMenuProjectionStatus];

export type WorkspaceMenuWorkspaceSummary = {
  id: string;
  name: string;

  slug: string | null;
  imageUrl: string | null;
};

export type WorkspaceMenuActor = {
  name: string | null;
  email: string | null;
  imageUrl: string | null;
};

export type WorkspaceMenuProjection = {
  downloadUrl: string | null;
} & (
  | {
      status: typeof WorkspaceMenuProjectionStatus.Ready;
      activeWorkspace: WorkspaceMenuWorkspaceSummary;
      workspaces: readonly WorkspaceMenuWorkspaceSummary[];
      actor: WorkspaceMenuActor;
    }
  | { status: typeof WorkspaceMenuProjectionStatus.Guest }
  | { status: typeof WorkspaceMenuProjectionStatus.Pending }
  | {
      status: typeof WorkspaceMenuProjectionStatus.Error;
      reason: WorkspaceMenuCapabilityReason;
    }
);

export function workspaceMenuCapabilityReady(): WorkspaceMenuCapability {
  return { status: WorkspaceMenuCapabilityStatus.Ready };
}

export function workspaceMenuCapabilityPending(): WorkspaceMenuCapability {
  return { status: WorkspaceMenuCapabilityStatus.Pending };
}

export function workspaceMenuCapabilityUnavailable(
  reason: WorkspaceMenuCapabilityReason
): WorkspaceMenuCapability {
  return { status: WorkspaceMenuCapabilityStatus.Unavailable, reason };
}

export function workspaceMenuCapabilityError(
  reason: WorkspaceMenuCapabilityReason
): WorkspaceMenuCapability {
  return { status: WorkspaceMenuCapabilityStatus.Error, reason };
}

export function isWorkspaceMenuEntryRendered(
  capability: WorkspaceMenuCapability
): boolean {
  return capability.status === WorkspaceMenuCapabilityStatus.Ready;
}

export const DESKTOP_OMITTED_WORKSPACE_MENU_ENTRIES: readonly WorkspaceMenuEntryId[] =
  Object.freeze([
    WorkspaceMenuEntryId.SwitchWorkspace,
    WorkspaceMenuEntryId.CreateWorkspace,
    WorkspaceMenuEntryId.DownloadDesktop,
    WorkspaceMenuEntryId.Members,
  ]);

export const WorkspaceMenuHostId = SettingsPanelHost;
export type WorkspaceMenuHostId = SettingsPanelHost;
