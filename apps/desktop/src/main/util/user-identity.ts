export type UserIdentityPair = {
  userId: string | null;
  organizationId: string | null;
} | null;

export type UserIdentityChangeSubscription = (
  listener: () => void
) => () => void;

export type UserIdentityChangeSources = {
  apiKeyStore: { subscribe: UserIdentityChangeSubscription };
  identityResolver: { subscribe: UserIdentityChangeSubscription };
};

export function sameUserIdentity(
  a: UserIdentityPair,
  b: UserIdentityPair
): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.userId === b.userId && a.organizationId === b.organizationId;
}

export function createUserIdentityChangeSubscription(
  sources: UserIdentityChangeSources
): UserIdentityChangeSubscription {
  return (listener: () => void) => {
    const unsubscribeApiKey = sources.apiKeyStore.subscribe(listener);
    const unsubscribeResolved = sources.identityResolver.subscribe(listener);
    return () => {
      unsubscribeApiKey();
      unsubscribeResolved();
    };
  };
}

export type SignedInUserIdentity = {
  organizationId: string;
  userId: string;
};

export type SessionOwnerIdentityPair = {
  userId?: string | null;
  organizationId?: string | null;
};

export function isForeignOwnedSession(
  owner: SessionOwnerIdentityPair | null | undefined,
  identity: SignedInUserIdentity
): owner is { userId: string; organizationId: string } {
  return (
    owner != null &&
    owner.userId != null &&
    owner.organizationId != null &&
    (owner.userId !== identity.userId ||
      owner.organizationId !== identity.organizationId)
  );
}
