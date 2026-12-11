import { ArtifactType } from "@repo/api/src/types/artifact";
import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { NotificationActorKind } from "@repo/api/src/types/notification";
import { type Result, Status } from "@repo/api/src/types/result";
import {
  SESSION_STATUS,
  type SessionStatus,
} from "@repo/api/src/types/session-status";
import { SlugPrefix } from "@repo/api/src/types/slug-prefix";
import { Prisma, SessionOrigin, type TransactionClient } from "@repo/database";
import type { ActivityActor } from "@/lib/artifact-activity-capture";
import { IndexKeyOrigin } from "@/lib/index-key-lookup";
import {
  indexKeyCandidates,
  resolveStoredIndexKey,
} from "@/lib/index-key-projection";
import { dispatchOwnershipNotification } from "@/lib/ownership-notifications";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import { generateSlug } from "@/lib/slug-generator";
import { acquireSessionAdvisoryLocks } from "./service/advisory-locks";
import { listSessionsByArtifactIds } from "./service/list-by-artifact-ids";
import type { SessionCreateWrite } from "./session-operation-receipt";
import { sessionUpdateService } from "./session-update-service";
import {
  readSessionWriteListItem,
  resolveSessionAssignmentTargets,
  runSessionWrite,
  SessionWriteRefusal,
} from "./session-write-transaction";
import type {
  AgentSessionBulkAssignField,
  AgentSessionBulkAssignResponse,
  AgentSessionCreateResponse,
} from "./write-contract";

export type CreateSessionInput = {
  organizationId: string;
  actorUserId: string;
  actorKind?: NotificationActorKind;
  computeTargetId: string;
  externalSessionId: string;
  name?: string;
  status?: SessionStatus;
  projectId?: string | null;
  ownerUserId?: string | null;
  harness?: string;
  repositoryFullName?: string | null;
  startedAt?: string;
};

export type UpdateSessionInput = {
  organizationId: string;
  sessionId: string;
  actor: ActivityActor;
  surface?: ArtifactStatusEditSurface;
  status?: SessionStatus;
  projectId?: string | null;
  expectedStatus?: SessionStatus;
  expectedProjectId?: string | null;
};

export type BulkAssignChange = {
  artifactId: string;
  before: string | null;
  after: string | null;
};

export type BulkAssignCommit = {
  count: number;
  changes: BulkAssignChange[];
};

export type BulkAssignSessionsResult = {
  response: AgentSessionBulkAssignResponse;
  changes: BulkAssignChange[];
};

export type BulkAssignSessionsInput = {
  organizationId: string;
  sessionIds: readonly string[];
  field: AgentSessionBulkAssignField;
  value: string | null;
};

export const sessionWriteService = {
  async createSession(
    input: CreateSessionInput,
    recordWrite?: RecordWriteInTransaction<SessionCreateWrite>
  ): Promise<Result<AgentSessionCreateResponse>> {
    const result = await runSessionWrite(
      async (tx): Promise<SessionCreateWrite> => {
        const written = await createSessionInTx(tx, input);
        await recordWrite?.(tx, written);
        return written;
      }
    );
    if (!result.ok) {
      return result;
    }

    if (result.value.created && input.ownerUserId) {
      dispatchOwnershipNotification({
        organizationId: input.organizationId,
        artifactId: result.value.artifactId,
        previousAssigneeId: null,
        assigneeId: input.ownerUserId,
        actorId: input.actorUserId,
        actorKind: input.actorKind ?? NotificationActorKind.User,
        isCreate: true,
      });
    }
    const session = await readSessionWriteListItem(
      input.organizationId,
      result.value.artifactId
    );
    if (!session) {
      return { ok: false, error: Status.Error };
    }
    return { ok: true, value: { session, created: result.value.created } };
  },

  updateSession: sessionUpdateService.updateSession,

  async bulkAssignSessions(
    input: BulkAssignSessionsInput,
    recordReceipt?: RecordBulkAssignReceipt
  ): Promise<Result<BulkAssignSessionsResult>> {
    const result = await sessionWriteService.commitBulkAssignment(
      input,
      recordReceipt
    );
    if (!result.ok) {
      return result;
    }

    const ids = [...new Set(input.sessionIds)];
    const sessions = await listSessionsByArtifactIds(
      input.organizationId,
      ids,
      ids.length
    );
    return {
      ok: true,
      value: {
        response: {
          field: input.field,
          assignedCount: result.value.count,
          sessions,
        },
        changes: result.value.changes,
      },
    };
  },

  async commitBulkAssignment(
    input: BulkAssignSessionsInput,
    recordReceipt?: RecordBulkAssignReceipt
  ): Promise<Result<BulkAssignCommit>> {
    const ids = [...new Set(input.sessionIds)];
    if (ids.length === 0) {
      return { ok: false, error: Status.BadRequest };
    }
    return await runSessionWrite(async (tx) => {
      const commit = await bulkAssignInTx(tx, input, ids);
      await recordReceipt?.(tx, commit);
      return commit;
    });
  },
};

async function createSessionInTx(
  tx: TransactionClient,
  input: CreateSessionInput
): Promise<SessionCreateWrite> {
  await acquireSessionAdvisoryLocks(
    tx,
    input.externalSessionId,
    IndexKeyOrigin.Wire
  );

  const computeTarget = await tx.computeTarget.findFirst({
    where: { id: input.computeTargetId, organizationId: input.organizationId },
    select: { id: true },
  });
  if (!computeTarget) {
    throw new SessionWriteRefusal(Status.BadRequest);
  }

  const found = await findExistingSessionDetail(tx, input);
  if (found.detail) {
    return { artifactId: found.detail.artifactId, created: false };
  }

  const externalSessionIdKey = resolveStoredIndexKey(
    input.externalSessionId,
    found.storedExternalSessionId
  );

  const targets = await resolveSessionAssignmentTargets(tx, input);
  const startedAt = input.startedAt ? new Date(input.startedAt) : new Date();
  const slug = await generateSlug(input.organizationId, SlugPrefix.Session);
  const created = await tx.sessionDetail.create({
    data: {
      artifact: {
        create: {
          organization: { connect: { id: input.organizationId } },
          ...(targets.projectId
            ? { project: { connect: { id: targets.projectId } } }
            : {}),
          type: ArtifactType.Session,
          name: input.name ?? input.externalSessionId,
          status: input.status ?? SESSION_STATUS.ACTIVE,
          slug,
          createdBy: { connect: { id: input.actorUserId } },
          ...(targets.ownerUserId
            ? { assignee: { connect: { id: targets.ownerUserId } } }
            : {}),
        },
      },
      computeTarget: { connect: { id: input.computeTargetId } },
      organization: { connect: { id: input.organizationId } },
      externalSessionId: externalSessionIdKey.value,
      metadataActivityCoverageStartedAt: new Date(),
      origin: SessionOrigin.DESKTOP_SYNC,
      ...(input.harness === undefined ? {} : { harness: input.harness }),
      ...(input.repositoryFullName === undefined
        ? {}
        : { repositoryFullName: input.repositoryFullName }),
      sessionStartedAt: startedAt,
      sessionUpdatedAt: startedAt,
      estimatedCost: null,
      lastActivityAt: startedAt,
    },
    select: { artifactId: true },
  });
  return { artifactId: created.artifactId, created: true };
}

async function bulkAssignInTx(
  tx: TransactionClient,
  input: BulkAssignSessionsInput,
  ids: readonly string[]
): Promise<BulkAssignCommit> {
  const targets = await resolveSessionAssignmentTargets(tx, {
    organizationId: input.organizationId,
    projectId: input.value,
  });

  const locked = await lockSessionAssignments(tx, input.organizationId, ids);
  const before = new Map([...locked].map(([id, row]) => [id, row.projectId]));

  const after = targets.projectId;

  const lockedIds = ids.filter((id) => before.has(id));

  const { count } = await tx.artifact.updateMany({
    where: bulkAssignWhere(input.organizationId, lockedIds),
    data: { projectId: targets.projectId },
  });

  if (count !== ids.length) {
    throw new SessionWriteRefusal(Status.NotFound);
  }
  return {
    count,
    changes: ids.map((artifactId) => ({
      artifactId,
      before: before.get(artifactId) ?? null,
      after,
    })),
  };
}

type LockedSessionAssignment = {
  projectId: string | null;
};

async function lockSessionAssignments(
  tx: TransactionClient,
  organizationId: string,
  ids: readonly string[]
): Promise<Map<string, LockedSessionAssignment>> {
  if (ids.length === 0) {
    return new Map();
  }
  const idSql = Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`));
  const rows = await tx.$queryRaw<({ id: string } & LockedSessionAssignment)[]>(
    Prisma.sql`
      SELECT "id", "project_id" AS "projectId"
      FROM "artifacts"
      WHERE "id" IN (${idSql})
        AND "organization_id" = ${organizationId}::uuid
        AND "type" = ${ArtifactType.Session}::"ArtifactType"
      ORDER BY "id" ASC
      FOR NO KEY UPDATE
    `
  );
  return new Map(rows.map((row) => [row.id, { projectId: row.projectId }]));
}

async function findExistingSessionDetail(
  tx: TransactionClient,
  input: Pick<CreateSessionInput, "computeTargetId" | "externalSessionId">
): Promise<{
  detail: { artifactId: string } | null;
  storedExternalSessionId: string | null;
}> {
  for (const candidate of indexKeyCandidates(input.externalSessionId)) {
    const detail = await tx.sessionDetail.findUnique({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId: input.computeTargetId,
          externalSessionId: candidate,
        },
      },
      select: { artifactId: true },
    });
    if (detail) {
      return { detail, storedExternalSessionId: candidate };
    }
  }
  return { detail: null, storedExternalSessionId: null };
}

export function bulkAssignWhere(
  organizationId: string,
  ids: readonly string[]
): Prisma.ArtifactWhereInput {
  return {
    id: { in: [...ids] },
    organizationId,
    type: ArtifactType.Session,
  };
}

export type RecordBulkAssignReceipt = (
  tx: TransactionClient,
  commit: BulkAssignCommit
) => Promise<void>;
