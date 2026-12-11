import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { Skeleton } from "@closedloop-ai/design-system/components/ui/skeleton";
import type { ReactNode } from "react";
import { DesktopAuthStatus } from "../../../shared/contracts";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";

const SIGN_IN_AVAILABLE_STATUSES: readonly DesktopAuthStatus[] = [
  DesktopAuthStatus.SignedOut,
  DesktopAuthStatus.RefreshFailed,
];

export function DesktopSignedInGate({
  children,
}: {
  children: (organizationId: string | null) => ReactNode;
}) {
  const { state, beginSignIn } = useDesktopAuth();
  if (state.status === DesktopAuthStatus.Authenticated) {
    return children(state.organizationId);
  }
  if (SIGN_IN_AVAILABLE_STATUSES.includes(state.status)) {
    return (
      <div className="flex h-full items-center justify-center">
        <Button onClick={() => beginSignIn()}>Sign in</Button>
      </div>
    );
  }
  return <Skeleton className="m-6 h-96" />;
}
