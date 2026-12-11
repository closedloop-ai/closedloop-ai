export type SessionCopyIdentity = {
  harness: string;
  externalSessionId: string;
  computeTargetId: string;
};

export function isSameSession(
  a: Pick<SessionCopyIdentity, "harness" | "externalSessionId">,
  b: Pick<SessionCopyIdentity, "harness" | "externalSessionId">
): boolean {
  return a.harness === b.harness && a.externalSessionId === b.externalSessionId;
}

export function isCanonicalComputeTarget(
  candidate: string,
  other: string
): boolean {
  return candidate.toLowerCase() < other.toLowerCase();
}

export function canonicalCopy<T>(
  copies: readonly T[],
  computeTargetIdOf: (copy: T) => string
): T | undefined {
  return copies.reduce<T | undefined>(
    (best, copy) =>
      best === undefined ||
      isCanonicalComputeTarget(computeTargetIdOf(copy), computeTargetIdOf(best))
        ? copy
        : best,
    undefined
  );
}
