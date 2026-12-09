"use client";

import { createContext, type ReactNode, useContext, useEffect } from "react";
import type { AuthAdapter } from "./auth-adapter";
import { observeSignedInIdentity } from "./signed-in-identity";

const AuthAdapterContext = createContext<AuthAdapter | null>(null);

export function AuthAdapterProvider({
  adapter,
  children,
}: {
  adapter: AuthAdapter;
  children?: ReactNode;
}) {
  return (
    <AuthAdapterContext.Provider value={adapter}>
      <SignedInIdentityObserver adapter={adapter} />
      {children}
    </AuthAdapterContext.Provider>
  );
}

function SignedInIdentityObserver({
  adapter,
}: Readonly<{ adapter: AuthAdapter }>) {
  const { isLoaded, userId, orgId } = adapter.useAuthSnapshot();

  useEffect(() => {
    if (isLoaded) {
      observeSignedInIdentity({ organizationId: orgId, userId });
    }
  }, [isLoaded, userId, orgId]);

  return null;
}

export function useAuthAdapter(): AuthAdapter {
  const adapter = useContext(AuthAdapterContext);
  if (adapter) {
    return adapter;
  }
  throw new Error(
    "Auth hooks require an <AuthAdapterProvider> ancestor. Mount one at the app root with a surface adapter (web: clerkAuthAdapter in apps/app)."
  );
}

export function useOptionalAuthAdapter(): AuthAdapter | null {
  return useContext(AuthAdapterContext);
}
