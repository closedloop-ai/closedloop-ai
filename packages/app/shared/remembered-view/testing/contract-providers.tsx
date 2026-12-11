import type { ComponentType, ReactNode } from "react";
import { AuthAdapterProvider } from "../../auth/provider";
import { createStaticAuthAdapter } from "../../auth/static-auth-adapter";
import { FeatureFlagAdapterProvider } from "../../feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../feature-flags/static-feature-flag-adapter";
import type { ContractIdentity } from "./remembered-view-contract";

const UNRESOLVED_AUTH = createStaticAuthAdapter({
  isLoaded: false,
  orgId: null,
  userId: null,
});

export function contractProviders(enabledFlags: readonly string[] = []) {
  const flags = createStaticFeatureFlagAdapter({
    enabledFlags: [...enabledFlags],
  });
  return function ContractProviders({
    children,
    identity,
  }: {
    children: ReactNode;
    identity: ContractIdentity | null;
  }) {
    const auth = identity
      ? createStaticAuthAdapter({
          orgId: identity.orgId,
          userId: identity.userId,
        })
      : UNRESOLVED_AUTH;
    return (
      <AuthAdapterProvider adapter={auth}>
        <FeatureFlagAdapterProvider adapter={flags}>
          {children}
        </FeatureFlagAdapterProvider>
      </AuthAdapterProvider>
    );
  };
}

export function userScopedKey(
  base: string,
  identity: ContractIdentity
): string {
  return `${base}:u:${identity.userId}`;
}

export function ContractTree({
  children,
  identity,
  Providers,
  Wrapper,
}: {
  children?: ReactNode;
  identity: ContractIdentity | null;
  Providers: ComponentType<{
    identity: ContractIdentity | null;
    children: ReactNode;
  }>;
  Wrapper: ComponentType<{ children: ReactNode }>;
}) {
  return (
    <Providers identity={identity}>
      <Wrapper>{children}</Wrapper>
    </Providers>
  );
}
