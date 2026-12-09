import {
  MOVE_ARTIFACT_CONFLICT,
  type MoveArtifactRequest,
  MovePosition,
} from "@repo/api/src/types/project-artifact-move";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import { Prisma, type TransactionClient } from "@repo/database";
import { documentWhere } from "@/lib/artifact-adapters";

export const STACK_RANK_GAP = 1000;

export type MoveArtifactError = {
  status: StatusCode;
  message: string;
};

export async function computeNextSortOrder(
  tx: TransactionClient,
  organizationId: string,
  projectId: string
): Promise<number> {
  const max = await tx.artifact.aggregate({
    where: documentWhere({ projectId, organizationId }),
    _max: { sortOrder: true },
  });
  const current = max._max.sortOrder;
  return current === null ? 0 : current + STACK_RANK_GAP;
}

export function resolveInsertIndex(
  ids: readonly string[],
  input: MoveArtifactRequest,
  projectId: string
): Result<number, MoveArtifactError> {
  const withoutTarget = ids.filter((id) => id !== input.artifactId);

  if (input.position === MovePosition.Top) {
    return Result.ok(0);
  }
  if (input.position === MovePosition.Bottom) {
    return Result.ok(withoutTarget.length);
  }
  if (!input.referenceArtifactId) {
    return Result.err({
      status: Status.BadRequest,
      message: `referenceArtifactId is required for position "${input.position}"`,
    });
  }
  if (input.referenceArtifactId === input.artifactId) {
    return Result.err({
      status: Status.BadRequest,
      message: `referenceArtifactId must differ from artifactId (${input.artifactId})`,
    });
  }
  const refIndex = withoutTarget.indexOf(input.referenceArtifactId);
  if (refIndex < 0) {
    return Result.err({
      status: Status.NotFound,
      message: `Reference artifact ${input.referenceArtifactId} not found in project ${projectId}`,
    });
  }
  return Result.ok(
    input.position === MovePosition.Before ? refIndex : refIndex + 1
  );
}

export function checkExpectedOrder(
  observedOrder: readonly string[],
  expectedOrder: readonly string[] | undefined
): Result<null, MoveArtifactError> {
  if (expectedOrder === undefined) {
    return Result.ok(null);
  }
  const matches =
    expectedOrder.length === observedOrder.length &&
    expectedOrder.every((id, index) => id === observedOrder[index]);
  if (matches) {
    return Result.ok(null);
  }
  return Result.err({
    status: Status.Conflict,
    message: `${MOVE_ARTIFACT_CONFLICT}: expected ${expectedOrder.length} root artifacts in the order supplied, found ${observedOrder.length} in a different order. Re-read the project and retry.`,
  });
}

const PROJECT_RANK_LOCK_NAMESPACE = 8999;

export function lockProjectRank(
  tx: TransactionClient,
  projectId: string
): Promise<number> {
  return tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(${PROJECT_RANK_LOCK_NAMESPACE}::int4, hashtext(${projectId}::text))`
  );
}
