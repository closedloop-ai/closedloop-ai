export type SignedInIdentity = {
  userId: string | null;
  organizationId: string | null;
};

type SignedInIdentityChangeListener = () => void;

const identityChangeListeners = new Set<SignedInIdentityChangeListener>();

let observedIdentity: SignedInIdentity | null = null;
let identityChangeCount = 0;

export function subscribeToSignedInIdentityChange(
  onIdentityChange: SignedInIdentityChangeListener
): () => void {
  identityChangeListeners.add(onIdentityChange);
  return () => {
    identityChangeListeners.delete(onIdentityChange);
  };
}

export function observeSignedInIdentity(identity: SignedInIdentity): void {
  const previous = observedIdentity;
  if (previous !== null && isSameSignedInIdentity(previous, identity)) {
    return;
  }
  observedIdentity = identity;
  if (previous === null) {
    return;
  }
  identityChangeCount += 1;
  for (const onIdentityChange of identityChangeListeners) {
    onIdentityChange();
  }
}

export function isSameSignedInIdentity(
  left: SignedInIdentity,
  right: SignedInIdentity
): boolean {
  return (
    left.userId === right.userId && left.organizationId === right.organizationId
  );
}

export function resetObservedSignedInIdentityForTests(): void {
  observedIdentity = null;
}

export function watchSignedInIdentity(): {
  dispose: () => void;
  isCurrent: () => boolean;
} {
  let current = true;
  const dispose = subscribeToSignedInIdentityChange(() => {
    current = false;
    dispose();
  });
  return { dispose, isCurrent: () => current };
}

export function signedInIdentityChangeCount(): number {
  return identityChangeCount;
}
