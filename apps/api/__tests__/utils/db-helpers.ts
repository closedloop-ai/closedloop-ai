import { randomUUID } from "node:crypto";
import { LinkType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { User } from "@repo/api/src/types/user";
import { ArtifactType, type Prisma, withDb } from "@repo/database";
import { settleAll } from "@repo/database/__tests__/test-helpers/settle-all";
import {
  type AmbientTransactionOptionsDiscard,
  observeAmbientTransactionOptionDiscards,
} from "@repo/database/ambient-transaction-observer";
import type { TransactionClient } from "@repo/database/generated/internal/prismaNamespace";
import type {
  OrganizationCreateInput,
  ProjectUncheckedCreateInput,
  UserUncheckedCreateInput,
} from "@repo/database/generated/models";
import { type Mock, vi } from "vitest";

export async function createTestOrganization(
  overrides?: Partial<OrganizationCreateInput>
): Promise<string> {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const org = await withDb((db) =>
    db.organization.create({
      data: {
        clerkId: `org_test_${suffix}`,
        name: `Test Organization ${suffix}`,
        slug: `test-org-${suffix}`,
        ...overrides,
      },
    })
  );
  return org.id;
}

export async function createTestUser(
  organizationId: string,
  overrides?: Partial<UserUncheckedCreateInput>
): Promise<User> {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const user = await withDb((db) =>
    db.user.create({
      data: {
        organizationId,
        clerkId: `clerk_test_user_${suffix}`,
        email: `test+${suffix}@example.com`,
        firstName: "Test",
        lastName: "User",
        role: "ENGINEER",
        active: true,
        ...overrides,
      },
    })
  );

  return user as User;
}

export async function createTestProject(
  organizationId: string,
  createdById: string,
  overrides?: Partial<ProjectUncheckedCreateInput>
): Promise<string> {
  const project = await withDb((db) =>
    db.project.create({
      data: {
        organizationId,
        createdById,
        name: "Test Project",
        description: "A test project",
        ...overrides,
      },
    })
  );
  return project.id;
}

class TestTransactionRollback extends Error {
  result: unknown;

  constructor(result: unknown) {
    super();
    this.result = result;
  }
}

export function getMockWithDb() {
  return withDb as unknown as Mock & { tx: Mock };
}

export function asTx<T extends Record<string, unknown>>(mock: T) {
  return mock as unknown as TransactionClient;
}

export function mockWithDbTx(mockDb: Record<string, unknown>) {
  if (!("$queryRaw" in mockDb)) {
    mockDb.$queryRaw = vi.fn().mockResolvedValue([]);
  }
  if (!("$executeRaw" in mockDb)) {
    mockDb.$executeRaw = vi.fn().mockResolvedValue(0);
  }
  getMockWithDb().tx = vi
    .fn()
    .mockImplementation((callback: (tx: unknown) => unknown) =>
      callback(mockDb)
    );
}

export function mockWithDbCall(mockDb: Record<string, unknown>) {
  getMockWithDb().mockImplementation((callback: (db: unknown) => unknown) =>
    callback(mockDb)
  );
}

export function mockWithDbAll(mockDb: Record<string, unknown>) {
  mockWithDbCall(mockDb);
  mockWithDbTx(mockDb);
}

/**
 * Link a VALID agent session to a branch artifact.
 *
 * FEA-4225 made "≥1 valid linked session" a server-side ELIGIBILITY requirement
 * for the Branches corpus: remote evidence (a push webhook or PR) may enrich a
 * session-derived branch but is no longer sufficient provenance to place it in
 * the list, its counts, or its detail read. "Valid" is load-bearing — an
 * `ArtifactLink` whose source SESSION artifact has no `SessionDetail` row is an
 * orphaned/half-synced link and still does not count (FEA-4263).
 *
 * So an integration test that asserts a branch is VISIBLE must give it a
 * session. Tests that specifically exercise the orphaned-link case build the
 * link inline instead — see `branch-requires-session.integration.test.ts`.
 *
 * Safe to call inside `autoRollbackTransaction`; every write goes through the
 * ambient transaction and rolls back with it.
 *
 * @returns the id of the session artifact now linked to the branch
 */
export async function linkValidSessionToBranch(params: {
  organizationId: string;
  userId: string;
  branchArtifactId: string;
  label: string;
  sessionTimestamp?: Date;
  linkKind?: SessionArtifactLinkKind;
  metadata?: Prisma.InputJsonObject;
  cost?: TestSessionCostColumns;
  endsWithError?: boolean | null;
  lastSyncedAt?: Date;
}): Promise<string> {
  const { organizationId, userId, branchArtifactId, label } = params;
  const sessionArtifactId = await createTestSessionDetail({
    organizationId,
    userId,
    label,
    sessionTimestamp: params.sessionTimestamp,
    cost: params.cost,
    endsWithError: params.endsWithError,
    lastSyncedAt: params.lastSyncedAt,
  });
  await withDb((db) =>
    db.artifactLink.create({
      data: {
        organizationId,
        sourceId: sessionArtifactId,
        targetId: branchArtifactId,
        linkType: LinkType.RelatesTo,
        branchParticipation: BranchParticipationKind.Wrote,
        metadata: params.metadata ?? {
          linkKind: params.linkKind ?? SessionArtifactLinkKind.SessionBranch,
        },
      },
    })
  );
  return sessionArtifactId;
}

export type TestSessionCostColumns = {
  estimatedCost?: number | null;
  billingMode?: string;
  dataRevision?: number | null;
  pendingChunkRevision?: number | null;
  pendingChunkTotal?: number | null;
  pendingChunkReceived?: number | null;
  pendingChunkAckContract?: string | null;
};

/**
 * Seed one session artifact plus the `SessionDetail` row that makes it a real
 * session, with no links to anything — the no-push/no-merge shape.
 *
 * Extracted from {@link linkValidSessionToBranch} so a test needing an UNLINKED
 * session does not have to restate the artifact + compute-target + detail
 * sequence and drift from it.
 *
 * Safe to call inside `autoRollbackTransaction`; every write goes through the
 * ambient transaction and rolls back with it.
 *
 * @returns the id of the seeded session artifact
 */
export async function createTestSessionDetail(params: {
  organizationId: string;
  userId: string;
  label: string;
  sessionTimestamp?: Date;
  cost?: TestSessionCostColumns;
  status?: string;
  sessionEndedAt?: Date | null;
  awaitingInputSince?: Date | null;
  endsWithError?: boolean | null;
  lastActivityAt?: Date;
  lastSyncedAt?: Date;
  metadataActivityCoverageStartedAt?: Date | null;
}): Promise<string> {
  const { organizationId, userId, label } = params;
  const timestamp = params.sessionTimestamp ?? new Date("2026-05-15T00:00:00Z");
  const unique = randomUUID().slice(0, 8);

  return await withDb(async (db) => {
    const session = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.SESSION,
        name: `session-${label}-${unique}`,
        status: params.status ?? SESSION_STATUS.ACTIVE,
        createdById: userId,
        assigneeId: userId,
      },
      select: { id: true },
    });
    const computeTarget = await db.computeTarget.create({
      data: {
        organizationId,
        userId,
        machineName: `machine-${label}-${unique}`,
        platform: "darwin",
      },
      select: { id: true },
    });
    await db.sessionDetail.create({
      data: {
        organizationId,
        artifactId: session.id,
        computeTargetId: computeTarget.id,
        externalSessionId: `ext-${label}-${unique}`,
        harness: "claude",
        sessionStartedAt: timestamp,
        sessionUpdatedAt: timestamp,
        lastActivityAt: params.lastActivityAt ?? timestamp,
        ...(params.metadataActivityCoverageStartedAt === undefined
          ? {}
          : {
              metadataActivityCoverageStartedAt:
                params.metadataActivityCoverageStartedAt,
            }),
        ...(params.lastSyncedAt ? { lastSyncedAt: params.lastSyncedAt } : {}),
        sessionEndedAt: params.sessionEndedAt ?? null,
        awaitingInputSince: params.awaitingInputSince ?? null,
        endsWithError: params.endsWithError ?? null,
        ...params.cost,
        estimatedCost:
          params.cost?.estimatedCost === undefined
            ? 0
            : params.cost.estimatedCost,
      },
      select: { artifactId: true },
    });
    return session.id;
  });
}

type AutoRollbackTransactionOptions = {
  maxWait?: number;
  timeout?: number;
  ambientBoundaryCollapseAcceptedBecause?: string;
};

export function createCommittedTestOrganizationTracker() {
  const organizationIds = new Set<string>();
  return {
    async create(
      overrides?: Partial<OrganizationCreateInput>
    ): Promise<string> {
      const organizationId = await createTestOrganization(overrides);
      organizationIds.add(organizationId);
      return organizationId;
    },
    track(organizationId: string): void {
      organizationIds.add(organizationId);
    },
    run<Result>(run: () => Promise<Result>): Promise<Result> {
      return run();
    },
    async cleanup(): Promise<void> {
      const pending = [...organizationIds];
      organizationIds.clear();
      await settleAll(
        pending.map(
          (organizationId) => () =>
            deleteCommittedTestOrganization(organizationId)
        ),
        "committed test organization cleanup"
      );
    },
  };
}

async function deleteCommittedTestOrganization(
  organizationId: string
): Promise<void> {
  await withDb.tx(
    async (db) => {
      await db.artifact.deleteMany({ where: { organizationId } });
      await db.customField.deleteMany({ where: { organizationId } });
      await db.team.deleteMany({ where: { organizationId } });
      await db.project.deleteMany({ where: { organizationId } });
      await db.gitHubInstallation.deleteMany({ where: { organizationId } });
      await db.publicRepository.deleteMany({ where: { organizationId } });
      await db.tag.deleteMany({ where: { organizationId } });
      await db.sessionTranscript.deleteMany({ where: { organizationId } });
      await db.computeTarget.deleteMany({ where: { organizationId } });
      await db.user.deleteMany({ where: { organizationId } });
      await db.slugCounter.deleteMany({ where: { organizationId } });
      await db.organization.deleteMany({ where: { id: organizationId } });
      await db.storedValueMark.deleteMany({ where: { organizationId } });
      await db.storedValueQueueEntry.deleteMany({ where: { organizationId } });
    },
    { timeout: COMMITTED_ORGANIZATION_CLEANUP_TIMEOUT_MS }
  );
}

export async function autoRollbackTransaction<T>(
  fn: () => Promise<T>,
  options?: AutoRollbackTransactionOptions
): Promise<T> {
  const discards: AmbientTransactionOptionsDiscard[] = [];
  const stopObserving = observeAmbientTransactionOptionDiscards((discard) => {
    discards.push(discard);
  });
  let result: T;
  try {
    result = await runRollingBackTransaction(fn, options);
  } finally {
    stopObserving();
  }
  assertNoCollapsedTransactionBoundary(discards, options);
  return result;
}

export function autoRollbackTransactionJoining(
  reason: string
): <T>(
  fn: () => Promise<T>,
  options?: AutoRollbackTransactionOptions
) => Promise<T> {
  if (reason.trim().length === 0) {
    throw new Error(
      "autoRollbackTransactionJoining: state why the ambient transaction is correct for this suite — an empty reason is the silent collapse ISS-11104 closed."
    );
  }
  return (fn, options) =>
    autoRollbackTransaction(fn, {
      ...options,
      ambientBoundaryCollapseAcceptedBecause: reason,
    });
}

async function runRollingBackTransaction<T>(
  fn: () => Promise<T>,
  options?: AutoRollbackTransactionOptions
): Promise<T> {
  try {
    return await withDb.tx(async () => {
      const result = await fn();
      throw new TestTransactionRollback(result);
    }, options);
  } catch (e) {
    if (e instanceof TestTransactionRollback) {
      return e.result as T;
    }
    throw e;
  }
}

function assertNoCollapsedTransactionBoundary(
  discards: readonly AmbientTransactionOptionsDiscard[],
  options?: AutoRollbackTransactionOptions
): void {
  if (
    discards.length === 0 ||
    (options?.ambientBoundaryCollapseAcceptedBecause ?? "").trim().length > 0
  ) {
    return;
  }
  const sites = discards
    .map((discard) => formatDiscardSite(discard))
    .join("\n");
  throw new Error(
    `autoRollbackTransaction: ${discards.length} nested withDb.tx call(s) asked for their own transaction budget and this wrapper's ambient transaction discarded it, so those boundaries did not exist and this case cannot fail if they are removed (ISS-11104). Move the case onto createCommittedTestOrganizationTracker, or pass ambientBoundaryCollapseAcceptedBecause: "<why joining is the behaviour under test>".\n${sites}`
  );
}

function formatDiscardSite(discard: AmbientTransactionOptionsDiscard): string {
  const asked = [
    discard.discarded.timeout === undefined
      ? null
      : `timeout=${discard.discarded.timeout}`,
    discard.discarded.maxWait === undefined
      ? null
      : `maxWait=${discard.discarded.maxWait}`,
  ]
    .filter((part) => part !== null)
    .join(" ");
  const frame =
    discard.stack
      ?.split("\n")
      .find(
        (line) =>
          line.includes("at ") &&
          !line.includes("db-helpers") &&
          !line.includes("packages/database/")
      ) ?? "<no stack>";
  return `  - asked ${asked} ${frame.trim()}`;
}

export const joinAmbientTransactionForSessionSyncWrites =
  autoRollbackTransactionJoining(
    "these cases pin what the session-sync batch WRITES — upsert semantics, links, analytics, priority, repair — not the per-session commit boundary `upsertSessionsBatch` opens; that boundary has its own committed fixture in app/agent-sessions/service/upsert-sessions-batch-commit-boundary.integration.test.ts (ISS-11312)"
  );

const COMMITTED_ORGANIZATION_CLEANUP_TIMEOUT_MS = 25_000;
