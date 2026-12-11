import { canonicalCopy, type SessionCopyIdentity } from "./transcript-copies";

export type ForkSide = {
  invokedAt: Date | null;
  sessionStartedAt: Date | null;
};

export const ClaimPrecedence = {
  First: "first",
  Second: "second",
  Tied: "tied",
} as const;
export type ClaimPrecedence =
  (typeof ClaimPrecedence)[keyof typeof ClaimPrecedence];

export function claimPrecedence(
  first: ForkSide,
  second: ForkSide
): ClaimPrecedence {
  const firstAt = first.invokedAt?.getTime() ?? null;
  const secondAt = second.invokedAt?.getTime() ?? null;
  if (firstAt !== null && firstAt === secondAt) {
    const firstStart = first.sessionStartedAt?.getTime() ?? null;
    const secondStart = second.sessionStartedAt?.getTime() ?? null;
    if (
      firstStart === null ||
      secondStart === null ||
      firstStart === secondStart
    ) {
      return ClaimPrecedence.Tied;
    }
    return firstStart < secondStart
      ? ClaimPrecedence.First
      : ClaimPrecedence.Second;
  }
  return firstAt !== null && (secondAt === null || firstAt < secondAt)
    ? ClaimPrecedence.First
    : ClaimPrecedence.Second;
}

export type ReceiptClaimant = ForkSide & {
  agentSessionId: string;
  session: SessionCopyIdentity;
  byIdentity: boolean;
};

export type ClaimantResolution<T> = {
  holder?: T;
  duplicates: T[];
  contested: T[];
};

export function resolveReceiptClaimants<T extends ReceiptClaimant>(
  claimants: readonly T[]
): ClaimantResolution<T> | null {
  const sessions = new Set(claimants.map((claim) => claim.agentSessionId));
  if (claimants.length === 0 || sessions.size !== claimants.length) {
    return null;
  }
  const groups = new Map<string, T[]>();
  for (const claim of claimants) {
    const key = `${claim.session.harness}\u0000${claim.session.externalSessionId}`;
    groups.set(key, [...(groups.get(key) ?? []), claim]);
  }
  const representatives = [...groups.values()].flatMap(
    (group) =>
      canonicalCopy(group, (claim) => claim.session.computeTargetId) ?? []
  );
  const holder =
    representatives.length === 1
      ? representatives[0]
      : forkHolder(representatives, claimants);
  if (!holder) {
    return { duplicates: [], contested: [...claimants] };
  }
  return {
    holder,
    duplicates: claimants.filter((claim) => claim !== holder),
    contested: [],
  };
}

function forkHolder<T extends ReceiptClaimant>(
  representatives: readonly T[],
  claimants: readonly T[]
): T | undefined {
  if (!claimants.every((claim) => claim.byIdentity)) {
    return undefined;
  }
  return representatives.find((candidate) =>
    representatives.every(
      (other) =>
        other === candidate ||
        claimPrecedence(candidate, other) === ClaimPrecedence.First
    )
  );
}
