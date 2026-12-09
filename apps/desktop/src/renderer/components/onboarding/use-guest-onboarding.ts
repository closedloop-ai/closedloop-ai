import {
  WORKSPACE_MENU_ENTRY_LABEL,
  WorkspaceMenuEntryId,
} from "@repo/api/src/types/workspace-menu";
import { DesktopAuthStatus } from "../../../shared/contracts";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";

export type GuestOnboardingState = {
  authStatus: DesktopAuthStatus;
};

export function useGuestOnboarding(): GuestOnboardingState {
  const { state } = useDesktopAuth();
  return { authStatus: state.status };
}

export function canOfferAccount(guest: GuestOnboardingState): boolean {
  return guest.authStatus === DesktopAuthStatus.SignedOut;
}

export function tourCompleteLabel(
  canRequestAccount: boolean
): string | undefined {
  if (canRequestAccount) {
    return WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.CreateAccount];
  }
  return undefined;
}
