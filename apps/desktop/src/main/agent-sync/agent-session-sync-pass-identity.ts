export type SyncPassIdentityInputs = {
  isActivePass: () => boolean;
  shouldRun: () => boolean;
  readLiveSourceKey: () => string | null;
};

export type SyncPassIdentityGuard = {
  capturedSourceKey: string | null;
  isCurrentSourceIdentity: () => boolean;
  isCurrentSourceState: () => boolean;
};

export function createSyncPassIdentityGuard(
  inputs: SyncPassIdentityInputs
): SyncPassIdentityGuard {
  const capturedSourceKey = inputs.readLiveSourceKey();
  const isCurrentSourceIdentity = () =>
    inputs.isActivePass() && inputs.readLiveSourceKey() === capturedSourceKey;
  return {
    capturedSourceKey,
    isCurrentSourceIdentity,
    isCurrentSourceState: () => isCurrentSourceIdentity() && inputs.shouldRun(),
  };
}
