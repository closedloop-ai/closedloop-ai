import { WorkspaceMenuProjectionStatus } from "@repo/api/src/types/workspace-menu";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";
import { useDesktopIdentity } from "../../shared-agent-sessions/use-desktop-identity";
import { desktopWorkspaceMenuProjectionStatus } from "../../workspace-menu-host/desktop-workspace-menu-host-adapter";

/**
 * Whether the workspace menu is actually HOLDING the invite entry right now
 * (ISS-11247).
 *
 * The sidebar footer gives its own invite row up when the menu holds one, and
 * both of its consumers (the row and the footer's bottom padding, through
 * `useDesktopFooterKeepsInvite`) read the answer HERE rather than being handed
 * a boolean, so neither can settle at a different moment than the other
 * (`no-threaded-feature-flag`). ISS-14699 retired the second host that used to
 * ask, the workspace-header slot that pointed the arrival nudge at the menu
 * trigger: the nudge is an inline sidebar card now and points at nothing.
 *
 * The key alone is not the answer, which is the whole of ISS-11247:
 * `WorkspaceMenuInviteItem` and its dialog live inside `ReadyWorkspaceMenu`, so
 * a menu in any other standing — a failed `GET /desktop/identity`, which
 * `useDesktopIdentity` settles as `{identity: null, isResolved: true}` for the
 * rest of the session — holds nothing. The standing is asked of the adapter that
 * owns it rather than re-derived, because a second copy of it is how the footer
 * and the menu came to disagree in the first place.
 */
export function useDesktopWorkspaceMenuHoldsInvite(): boolean {
  const { state } = useDesktopAuth();
  const identity = useDesktopIdentity(state.status, state.userId);

  return (
    desktopWorkspaceMenuProjectionStatus({
      authStatus: state.status,
      hasIdentity: identity.identity !== null,
      isResolved: identity.isResolved,
    }) === WorkspaceMenuProjectionStatus.Ready
  );
}
