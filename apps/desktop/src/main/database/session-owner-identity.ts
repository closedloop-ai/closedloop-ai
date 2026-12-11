import { SessionOwnerBasis } from "@repo/api/src/types/session-owner-basis";
import { isClosedloopUser } from "./activity-metrics.js";
import { safe } from "./db-helpers.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { canonicalRankingKeySql } from "./session-timestamp-form.js";

export type SessionIdentity = {
  userId: string | null;
  organizationId: string | null;
};

export type SessionIdentityProvider = () => SessionIdentity | null;

export type OwnerStampedSession = { importOwner?: SessionIdentity };

export const SESSION_IDENTITY_COLUMNS = "user_id, organization_id, owner_basis";

export type SessionIdentityInsertBinding = {
  columns: string;
  placeholders: string;
  values: readonly [string | null, string | null, SessionOwnerBasis | null];
};

export const SessionOwnerClaimSkip = {
  NoIdentity: "no_identity",
  ForeignOwnerPresent: "foreign_owner_present",
} as const;
export type SessionOwnerClaimSkip =
  (typeof SessionOwnerClaimSkip)[keyof typeof SessionOwnerClaimSkip];

export type SessionOwnerClaimResult = {
  claimed: number;
  skipped: SessionOwnerClaimSkip | null;
};

export function buildSessionIdentityInsert(
  getUserIdentity: SessionIdentityProvider | undefined,
  precedingParamCount: number
): SessionIdentityInsertBinding {
  const identity = safe(() => getUserIdentity?.()) ?? null;
  const userId = identity?.userId ?? null;
  return {
    columns: SESSION_IDENTITY_COLUMNS,
    placeholders: `$${precedingParamCount + 1}, $${precedingParamCount + 2}, $${precedingParamCount + 3}`,
    values: [
      userId,
      identity?.organizationId ?? null,
      userId ? SESSION_OWNER_BASIS_BY_WRITE[SessionOwnerWrite.Insert] : null,
    ],
  };
}

export function claimUnownedSessionIdentity(
  prisma: DesktopPrisma,
  identity: SessionIdentity | null
): Promise<SessionOwnerClaimResult> {
  const userId = identity?.userId ?? null;
  if (!userId) {
    return Promise.resolve({
      claimed: 0,
      skipped: SessionOwnerClaimSkip.NoIdentity,
    });
  }
  const organizationId = identity?.organizationId ?? null;
  return prisma.write(async (client) => {
    const targets = await client.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT id FROM sessions WHERE ${UNOWNED_SESSION_PREDICATE}`
    );
    if (targets.length === 0) {
      return { claimed: 0, skipped: null };
    }
    const foreign = await client.$queryRawUnsafe<
      Array<{ foreign_owners: number | bigint }>
    >(
      `SELECT COUNT(*) AS foreign_owners FROM sessions
        WHERE (user_id IS NOT NULL AND user_id IS NOT $1)
           OR (organization_id IS NOT NULL AND organization_id IS NOT $2)`,
      userId,
      organizationId
    );
    if (Number(foreign[0]?.foreign_owners ?? 0) > 0) {
      return await claimGuestSessionsSinceLastOwner(client, {
        organizationId,
        userId,
      });
    }
    const claimed = await client.$executeRawUnsafe(
      `UPDATE sessions SET ${CLAIM_OWNER_ASSIGNMENT} WHERE ${UNOWNED_SESSION_PREDICATE}`,
      userId,
      organizationId,
      SESSION_OWNER_BASIS_BY_WRITE[SessionOwnerWrite.SoleAccountClaim]
    );
    await refreshClaimedActivityMetricsCohort(
      client,
      targets.map((row) => row.id),
      { userId, organizationId }
    );
    return { claimed, skipped: null };
  });
}

export const UNOWNED_SESSION_PREDICATE =
  "user_id IS NULL AND organization_id IS NULL";

const CLAIM_METRICS_CHUNK = 200;

type RawWriteExecutor = {
  $executeRawUnsafe: (query: string, ...values: unknown[]) => Promise<number>;
};

async function refreshClaimedActivityMetricsCohort(
  client: RawWriteExecutor,
  sessionIds: readonly string[],
  identity: SessionIdentity
): Promise<void> {
  const closedloopUser = isClosedloopUser(identity) ? 1 : 0;
  for (let i = 0; i < sessionIds.length; i += CLAIM_METRICS_CHUNK) {
    const chunk = sessionIds.slice(i, i + CLAIM_METRICS_CHUNK);
    const placeholders = chunk.map((_, index) => `$${index + 2}`).join(", ");
    await client.$executeRawUnsafe(
      `UPDATE session_activity_metrics SET closedloop_user = $1
        WHERE session_id IN (${placeholders})`,
      closedloopUser,
      ...chunk
    );
  }
}

const OWNED_SESSION_PREDICATE =
  "user_id IS NOT NULL OR organization_id IS NOT NULL";

const canonicalStartedAtRankingKey = canonicalRankingKeySql("started_at");

function guestWindowPredicate(boundaryParam: number): string {
  return `${UNOWNED_SESSION_PREDICATE}
      AND (${canonicalStartedAtRankingKey}) IS NOT NULL
      AND (${canonicalStartedAtRankingKey}) > $${boundaryParam}`;
}

async function claimGuestSessionsSinceLastOwner(
  client: RawWriteExecutor & {
    $queryRawUnsafe: <T>(query: string, ...values: unknown[]) => Promise<T>;
  },
  identity: { userId: string; organizationId: string | null }
): Promise<SessionOwnerClaimResult> {
  const boundaryRows = await client.$queryRawUnsafe<
    Array<{ boundary: string | null; owned: number; placeable: number }>
  >(
    `SELECT MAX(${canonicalStartedAtRankingKey}) AS boundary,
            COUNT(*) AS owned,
            COUNT(${canonicalStartedAtRankingKey}) AS placeable
       FROM sessions WHERE ${OWNED_SESSION_PREDICATE}`
  );
  const row = boundaryRows[0];
  const boundary = row?.boundary ?? null;
  if (!boundary || Number(row?.owned ?? 0) !== Number(row?.placeable ?? -1)) {
    return { claimed: 0, skipped: SessionOwnerClaimSkip.ForeignOwnerPresent };
  }
  const targets = await client.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT id FROM sessions WHERE ${guestWindowPredicate(1)}`,
    boundary
  );
  if (targets.length === 0) {
    return { claimed: 0, skipped: SessionOwnerClaimSkip.ForeignOwnerPresent };
  }
  const claimed = await client.$executeRawUnsafe(
    `UPDATE sessions SET ${CLAIM_OWNER_ASSIGNMENT} WHERE ${guestWindowPredicate(4)}`,
    identity.userId,
    identity.organizationId,
    SESSION_OWNER_BASIS_BY_WRITE[SessionOwnerWrite.GuestWindowClaim],
    boundary
  );
  await refreshClaimedActivityMetricsCohort(
    client,
    targets.map((row) => row.id),
    identity
  );
  return { claimed, skipped: null };
}

const SessionOwnerWrite = {
  Insert: "insert",
  SoleAccountClaim: "sole_account_claim",
  GuestWindowClaim: "guest_window_claim",
} as const;
type SessionOwnerWrite =
  (typeof SessionOwnerWrite)[keyof typeof SessionOwnerWrite];

const SESSION_OWNER_BASIS_BY_WRITE: Record<
  SessionOwnerWrite,
  SessionOwnerBasis
> = {
  [SessionOwnerWrite.Insert]: SessionOwnerBasis.SignedInAtImport,
  [SessionOwnerWrite.SoleAccountClaim]: SessionOwnerBasis.SoleAccountClaim,
  [SessionOwnerWrite.GuestWindowClaim]: SessionOwnerBasis.GuestWindowClaim,
};

const CLAIM_OWNER_ASSIGNMENT =
  "user_id = $1, organization_id = $2, owner_basis = $3";
