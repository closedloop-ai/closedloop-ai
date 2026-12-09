export function identityBoundComputeTargetId(
  onlineComputeTargetId: string | null,
  identityBoundSyncComputeTargetId: string | null
): string | null {
  return onlineComputeTargetId !== null &&
    onlineComputeTargetId === identityBoundSyncComputeTargetId
    ? onlineComputeTargetId
    : null;
}
