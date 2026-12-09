import type { BranchPageDetail } from "@repo/api/src/types/branch";
import type { BranchUsageActorBucket } from "@repo/api/src/types/branch-usage";
import type { PrismaClient } from "@repo/database";
import { POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";
import { displayUserName, formatUserFullName } from "@/lib/user-display-name";
import type { SessionUsage, UsageTotals } from "./session-usage-window";

type BranchOwnerReadClient = Pick<PrismaClient, "user">;

export async function resolveOwnerNames(
  db: BranchOwnerReadClient,
  organizationId: string,
  userIds: Iterable<string>
): Promise<Map<string, string>> {
  return ownerDisplayNames(
    await readOwnerDirectory(db, organizationId, userIds)
  );
}

export function ownerDisplayNames(
  users: readonly OwnerDirectoryUser[]
): Map<string, string> {
  const names = new Map<string, string>();
  for (const user of users) {
    names.set(user.id, displayUserName(user));
  }
  return names;
}

export function attachSessionOwnerNames(
  usage: SessionUsage,
  detail: BranchPageDetail,
  nameById: Map<string, string>
): void {
  for (const session of detail.sessions) {
    const ownerId = usage.sessionOwnerById.get(session.sessionId) ?? null;
    session.ownerUserId = ownerId;
    session.ownerUserName = ownerId ? (nameById.get(ownerId) ?? null) : null;
  }
}

export function collectBranchOwnerIds(
  usageByBranch: Map<string, SessionUsage>
): Set<string> {
  const ownerIds = new Set<string>();
  for (const usage of usageByBranch.values()) {
    for (const ownerId of usage.sessionOwnerById.values()) {
      if (ownerId) {
        ownerIds.add(ownerId);
      }
    }
  }
  return ownerIds;
}

export async function buildBranchByActor(
  db: BranchOwnerReadClient,
  organizationId: string,
  usageByBranch: Map<string, SessionUsage>
): Promise<BranchUsageActorBucket[]> {
  const totalsByOwner = new Map<string | null, UsageTotals>();
  const seen = new Set<string>();
  for (const usage of usageByBranch.values()) {
    for (const session of usage.sessions) {
      if (seen.has(session.sessionId)) {
        continue;
      }
      seen.add(session.sessionId);
      const ownerId = usage.sessionOwnerById.get(session.sessionId) ?? null;
      const bucket = totalsByOwner.get(ownerId) ?? {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCostUsd: 0,
      };
      bucket.inputTokens += session.inputTokens;
      bucket.outputTokens += session.outputTokens;
      bucket.cacheReadTokens += session.cacheReadTokens;
      bucket.cacheWriteTokens += session.cacheWriteTokens;
      bucket.estimatedCostUsd += session.estimatedCostUsd ?? 0;
      totalsByOwner.set(ownerId, bucket);
    }
  }
  const ownerIds = [...totalsByOwner.keys()].filter(
    (id): id is string => id !== null
  );
  const nameById = await resolveOwnerNames(db, organizationId, ownerIds);
  const buckets: BranchUsageActorBucket[] = [];
  const unattributed: UsageTotals = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCostUsd: 0,
  };
  let hasUnattributed = false;
  for (const [ownerId, totals] of totalsByOwner) {
    const owner = ownerId ? (nameById.get(ownerId) ?? null) : null;
    if (owner === null) {
      hasUnattributed = true;
      unattributed.inputTokens += totals.inputTokens;
      unattributed.outputTokens += totals.outputTokens;
      unattributed.cacheReadTokens += totals.cacheReadTokens;
      unattributed.cacheWriteTokens += totals.cacheWriteTokens;
      unattributed.estimatedCostUsd += totals.estimatedCostUsd;
      continue;
    }
    buckets.push({ owner, ...totals });
  }
  if (hasUnattributed) {
    buckets.push({ owner: null, ...unattributed });
  }
  return buckets.sort((a, b) => {
    if (a.owner === null) {
      return 1;
    }
    if (b.owner === null) {
      return -1;
    }
    return b.estimatedCostUsd - a.estimatedCostUsd;
  });
}

export type OwnerProfile = {
  name: string;
  avatarUrl?: string;
};

const OWNER_PROFILE_FIXED_BIND_PARAMETERS = 16;

export const OWNER_PROFILE_ID_CHUNK_SIZE =
  POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS - OWNER_PROFILE_FIXED_BIND_PARAMETERS;

export async function resolveOwnerProfiles(
  db: BranchOwnerReadClient,
  organizationId: string,
  userIds: Iterable<string>
): Promise<Map<string, OwnerProfile>> {
  const profiles = new Map<string, OwnerProfile>();
  for (const user of await readOwnerDirectory(db, organizationId, userIds)) {
    profiles.set(user.id, {
      name: displayUserName(user),
      ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
    });
  }
  return profiles;
}

export type OwnerDirectoryUser = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
};

export async function readOwnerDirectory(
  db: BranchOwnerReadClient,
  organizationId: string,
  userIds: Iterable<string>
): Promise<OwnerDirectoryUser[]> {
  const distinct = [...new Set(userIds)];
  const users: OwnerDirectoryUser[] = [];
  for (
    let start = 0;
    start < distinct.length;
    start += OWNER_PROFILE_ID_CHUNK_SIZE
  ) {
    const idChunk = distinct.slice(start, start + OWNER_PROFILE_ID_CHUNK_SIZE);
    const chunk = await db.user.findMany({
      where: { id: { in: idChunk }, organizationId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        avatarUrl: true,
      },
    });
    users.push(...chunk);
  }
  return users;
}

export function sessionOwnerProfileFromUser(
  user: OwnerDirectoryUser
): OwnerProfile | null {
  const name = formatUserFullName(user);
  if (!name) {
    return null;
  }
  return {
    name,
    ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
  };
}

export function sessionOwnerProfiles(
  users: readonly OwnerDirectoryUser[]
): Map<string, OwnerProfile> {
  const profiles = new Map<string, OwnerProfile>();
  for (const user of users) {
    const profile = sessionOwnerProfileFromUser(user);
    if (profile) {
      profiles.set(user.id, profile);
    }
  }
  return profiles;
}

export function attachSessionOwnerProfiles(
  usageByBranch: Map<string, SessionUsage>,
  profileByUserId: ReadonlyMap<string, OwnerProfile>
): void {
  for (const usage of usageByBranch.values()) {
    for (const [sessionId, ownerId] of usage.sessionOwnerById) {
      const profile = ownerId ? profileByUserId.get(ownerId) : undefined;
      if (profile) {
        usage.sessionOwnerProfileById.set(sessionId, profile);
      }
    }
  }
}
