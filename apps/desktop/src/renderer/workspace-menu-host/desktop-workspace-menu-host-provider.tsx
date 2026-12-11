import { getUserNamePart } from "@repo/app/shared/lib/user-utils";
import { WorkspaceMenuHostAdapterProvider } from "@repo/app/shared/workspace-menu-host/provider";
import type { ReactNode } from "react";
import { useMemo } from "react";
import { isRendererDisplayableImageUrl } from "../../shared/content-security-policy";
import { useRequestGuestAccount } from "../components/onboarding/use-request-guest-account";
import { useRequestGuestSignIn } from "../components/onboarding/use-request-guest-sign-in";
import { hrefForNavId, NavId } from "../navigation/route-table";
import { useDesktopAuth } from "../shared-agent-sessions/desktop-auth-provider";
import { useDesktopIdentity } from "../shared-agent-sessions/use-desktop-identity";
import { createDesktopWorkspaceMenuHostAdapter } from "./desktop-workspace-menu-host-adapter";

export function DesktopWorkspaceMenuHostProvider({
  children,
}: {
  children?: ReactNode;
}) {
  const { state, signOut } = useDesktopAuth();
  const { identity, isResolved } = useDesktopIdentity(
    state.status,
    state.userId
  );
  const requestAccount = useRequestGuestAccount();
  const requestSignIn = useRequestGuestSignIn();

  const adapter = useMemo(
    () =>
      createDesktopWorkspaceMenuHostAdapter({
        identity: identity
          ? {
              organizationName: identity.organizationName ?? null,
              userName: getUserNamePart(identity) || null,
              email: identity.email,
              organizationImageUrl: toDisplayableImageUrl(
                identity.organizationImageUrl
              ),
              userImageUrl: toDisplayableImageUrl(identity.userImageUrl),
            }
          : null,
        authStatus: state.status,
        isResolved,
        diagnosticsHref: hrefForNavId(NavId.Diagnostics),
        signOut,
        requestAccount,
        requestSignIn,
      }),
    [identity, isResolved, requestAccount, requestSignIn, signOut, state.status]
  );

  return (
    <WorkspaceMenuHostAdapterProvider adapter={adapter}>
      {children}
    </WorkspaceMenuHostAdapterProvider>
  );
}

function toDisplayableImageUrl(url: string | null | undefined): string | null {
  if (!url) {
    return null;
  }
  return isRendererDisplayableImageUrl(url) ? url : null;
}
