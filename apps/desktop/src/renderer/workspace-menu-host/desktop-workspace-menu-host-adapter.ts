import {
  type WorkspaceMenuCapabilities,
  WorkspaceMenuCapabilityReason,
  WorkspaceMenuEntryId,
  WorkspaceMenuHostId,
  type WorkspaceMenuProjection,
  WorkspaceMenuProjectionStatus,
} from "@repo/api/src/types/workspace-menu";
import {
  buildDesktopWorkspaceMenuCapabilities,
  narrowCapabilityToStanding,
  STANDINGS_WITHOUT_A_SESSION,
  STANDINGS_WITHOUT_A_WORKSPACE,
} from "@repo/app/shared/workspace-menu-host/workspace-menu-capabilities";
import type { WorkspaceMenuHostAdapter } from "@repo/app/shared/workspace-menu-host/workspace-menu-host-adapter";
import { DesktopAuthStatus } from "../../shared/contracts";

export type DesktopWorkspaceMenuIdentity = {
  organizationName: string | null;
  userName: string | null;
  email: string | null;
  organizationImageUrl: string | null;
  userImageUrl: string | null;
};

export type DesktopWorkspaceMenuHostInput = {
  identity: DesktopWorkspaceMenuIdentity | null;
  authStatus: DesktopAuthStatus;
  isResolved: boolean;
  diagnosticsHref: string;
  signOut: () => Promise<void>;
  requestAccount?: () => void;
  requestSignIn?: () => void;
};

const PROJECTION_FOR_AUTH_STATUS: Record<
  DesktopAuthStatus,
  | typeof WorkspaceMenuProjectionStatus.Guest
  | typeof WorkspaceMenuProjectionStatus.Pending
  | typeof WorkspaceMenuProjectionStatus.Error
  | "defer"
> = {
  [DesktopAuthStatus.Loading]: WorkspaceMenuProjectionStatus.Pending,
  [DesktopAuthStatus.SignedOut]: WorkspaceMenuProjectionStatus.Guest,
  [DesktopAuthStatus.OpeningBrowser]: WorkspaceMenuProjectionStatus.Pending,
  [DesktopAuthStatus.AwaitingRedirect]: WorkspaceMenuProjectionStatus.Pending,
  [DesktopAuthStatus.Exchanging]: WorkspaceMenuProjectionStatus.Pending,
  [DesktopAuthStatus.Authenticated]: "defer",
  [DesktopAuthStatus.RefreshFailed]: WorkspaceMenuProjectionStatus.Error,
};

export function isDesktopWorkspaceMenuGuest(
  authStatus: DesktopAuthStatus
): boolean {
  return authStatus === DesktopAuthStatus.SignedOut;
}

export function toDesktopWorkspaceMenuProjection(
  input: DesktopWorkspaceMenuHostInput
): WorkspaceMenuProjection {
  const status = desktopWorkspaceMenuProjectionStatus({
    authStatus: input.authStatus,
    hasIdentity: input.identity !== null,
    isResolved: input.isResolved,
  });
  if (status === WorkspaceMenuProjectionStatus.Guest) {
    return { status: WorkspaceMenuProjectionStatus.Guest, downloadUrl: null };
  }
  if (status === WorkspaceMenuProjectionStatus.Pending) {
    return { status: WorkspaceMenuProjectionStatus.Pending, downloadUrl: null };
  }
  const readFailed = {
    status: WorkspaceMenuProjectionStatus.Error,
    reason: WorkspaceMenuCapabilityReason.ReadFailed,
    downloadUrl: null,
  } as const;
  if (status === WorkspaceMenuProjectionStatus.Error) {
    return readFailed;
  }
  if (!input.identity) {
    return readFailed;
  }

  const workspace = {
    id: "desktop-workspace",
    name: input.identity.organizationName ?? "Workspace",
    slug: null,
    imageUrl: input.identity.organizationImageUrl,
  };

  return {
    status: WorkspaceMenuProjectionStatus.Ready,
    activeWorkspace: workspace,
    workspaces: [workspace],
    actor: {
      name: input.identity.userName,
      email: input.identity.email,
      imageUrl: input.identity.userImageUrl,
    },
    downloadUrl: null,
  };
}

export function toDesktopWorkspaceMenuCapabilities(
  input: DesktopWorkspaceMenuHostInput
): WorkspaceMenuCapabilities {
  const fromHostPolicy = buildDesktopWorkspaceMenuCapabilities({
    isGuest: isDesktopWorkspaceMenuGuest(input.authStatus),
  });
  const standing = desktopWorkspaceMenuProjectionStatus({
    authStatus: input.authStatus,
    hasIdentity: input.identity !== null,
    isResolved: input.isResolved,
  });
  return {
    ...fromHostPolicy,
    [WorkspaceMenuEntryId.Invite]: narrowCapabilityToStanding(
      fromHostPolicy[WorkspaceMenuEntryId.Invite],
      standing,
      STANDINGS_WITHOUT_A_WORKSPACE
    ),
    [WorkspaceMenuEntryId.LogOut]: narrowCapabilityToStanding(
      fromHostPolicy[WorkspaceMenuEntryId.LogOut],
      standing,
      STANDINGS_WITHOUT_A_SESSION
    ),
  };
}

export function createDesktopWorkspaceMenuHostAdapter(
  input: DesktopWorkspaceMenuHostInput
): WorkspaceMenuHostAdapter {
  return {
    host: WorkspaceMenuHostId.Desktop,
    useWorkspaceMenuProjection: () => toDesktopWorkspaceMenuProjection(input),
    useWorkspaceMenuCapabilities: () =>
      toDesktopWorkspaceMenuCapabilities(input),
    diagnosticsHref: input.diagnosticsHref,
    requestAccount: input.requestAccount,
    requestSignIn: input.requestSignIn,
    signOut: input.signOut,
  };
}

export function desktopWorkspaceMenuProjectionStatus({
  authStatus,
  hasIdentity,
  isResolved,
}: {
  authStatus: DesktopAuthStatus;
  hasIdentity: boolean;
  isResolved: boolean;
}): WorkspaceMenuProjectionStatus {
  const fromStatus = PROJECTION_FOR_AUTH_STATUS[authStatus];
  if (fromStatus !== "defer") {
    return fromStatus;
  }
  if (!isResolved) {
    return WorkspaceMenuProjectionStatus.Pending;
  }
  return hasIdentity
    ? WorkspaceMenuProjectionStatus.Ready
    : WorkspaceMenuProjectionStatus.Error;
}
