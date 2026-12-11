import type {
  ComputeTarget,
  RegisterComputeTargetInput,
} from "@repo/api/src/types/compute-target";
import { COMPUTE_TARGET_REGISTRATION_INTERVAL_MS } from "@repo/api/src/types/compute-target-heartbeat";
import {
  type Result as DomainResult,
  Result,
} from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import {
  COMPUTE_TARGET_RECORD_SELECT,
  toComputeTarget,
  toComputeTargetList,
  toRequiredComputeTarget,
} from "@/app/compute-targets/service/compute-target-record";
import { deleteOwnedComputeTarget } from "@/app/compute-targets/service/delete-owned";
import {
  type ComputeTargetGatewayConflict,
  registerTargetInTransaction,
} from "@/app/compute-targets/service/register-target";
import type { RegistrationCredential } from "@/app/compute-targets/service/registration-gateway-proof";
import { getPrismaErrorCode, matchesPrismaP2002Target } from "@/lib/db-utils";
import type { OrganizationWriteOutcome } from "@/lib/organization-write-receipt";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

export const COMPUTE_TARGET_STALE_MS =
  3 * COMPUTE_TARGET_REGISTRATION_INTERVAL_MS;

export type { ComputeTargetGatewayConflict } from "@/app/compute-targets/service/register-target";

export function isComputeTargetGatewayConflictResult(
  result: DomainResult<unknown, ComputeTargetGatewayConflict>
): result is { ok: false; error: ComputeTargetGatewayConflict } {
  return !result.ok && result.error === "gateway_conflict";
}

function computeTargetGatewayConflictResult<T>(): DomainResult<
  T,
  ComputeTargetGatewayConflict
> {
  return Result.err("gateway_conflict");
}

export const computeTargetsService = {
  async register(
    organizationId: string,
    userId: string,
    payload: RegisterComputeTargetInput,
    recordWrite?: RecordWriteInTransaction<OrganizationWriteOutcome>,
    credential?: RegistrationCredential
  ): Promise<DomainResult<ComputeTarget, ComputeTargetGatewayConflict>> {
    const register = () =>
      withDb.tx(async (tx) => {
        const registered = await registerTargetInTransaction(
          tx,
          { organizationId, userId },
          payload,
          credential
        );
        if (registered.ok) {
          await recordWrite?.(tx, { changed: true });
        }
        return registered;
      });
    for (let attempt = 0; ; attempt += 1) {
      try {
        const target = await register();
        return target.ok
          ? Result.ok(toRequiredComputeTarget(target.value))
          : target;
      } catch (error) {
        // A concurrently deleted target must be resolved in a fresh transaction.
        if (attempt === 0 && getPrismaErrorCode(error) === "P2025") {
          continue;
        }
        if (isGatewayUniqueConstraintViolation(error)) {
          return computeTargetGatewayConflictResult<ComputeTarget>();
        }
        throw error;
      }
    }
  },

  async listByOwner(
    organizationId: string,
    userId: string
  ): Promise<ComputeTarget[]> {
    const targets = await withDb((db) =>
      db.computeTarget.findMany({
        where: {
          organizationId,
          userId,

          isCloudSentinel: false,
        },
        orderBy: [{ isOnline: "desc" }, { updatedAt: "desc" }, { id: "asc" }],
        select: COMPUTE_TARGET_RECORD_SELECT,
      })
    );

    return toComputeTargetList(targets);
  },

  findOwnedById(
    id: string,
    organizationId: string,
    userId: string
  ): Promise<ComputeTarget | null> {
    return findOwnedComputeTarget({ id, organizationId, userId });
  },

  findOwnedDeviceById(
    id: string,
    organizationId: string,
    userId: string
  ): Promise<ComputeTarget | null> {
    return findOwnedComputeTarget({
      id,
      organizationId,
      userId,
      isCloudSentinel: false,
    });
  },

  deleteOwned(
    id: string,
    organizationId: string,
    userId: string,
    recordWrite?: RecordWriteInTransaction<OrganizationWriteOutcome>
  ): Promise<boolean> {
    return deleteOwnedComputeTarget(id, organizationId, userId, recordWrite);
  },

  async markStaleTargetsOffline(scope?: {
    organizationId?: string;
    userId?: string;
  }): Promise<number> {
    const cutoff = staleTargetCutoff();
    const updated = await withDb((db) =>
      db.computeTarget.updateMany({
        where: {
          isOnline: true,
          lastSeenAt: { lt: cutoff },
          ...(scope?.organizationId
            ? { organizationId: scope.organizationId }
            : {}),
          ...(scope?.userId ? { userId: scope.userId } : {}),
        },
        data: {
          isOnline: false,
        },
      })
    );

    return updated.count;
  },

  async hasAnyForOwner(
    organizationId: string,
    userId: string
  ): Promise<boolean> {
    const target = await withDb((db) =>
      db.computeTarget.findFirst({
        where: {
          organizationId,
          userId,

          isCloudSentinel: false,
        },
        select: { id: true },
      })
    );
    return Boolean(target);
  },

  async hasAnyForOrg(organizationId: string): Promise<boolean> {
    const target = await withDb((db) =>
      db.computeTarget.findFirst({
        where: {
          organizationId,
          isCloudSentinel: false,
        },
        select: { id: true },
      })
    );
    return Boolean(target);
  },

  async listAvailableForOrg(
    organizationId: string,
    userId: string
  ): Promise<ComputeTarget[]> {
    const targets = await withDb((db) =>
      db.computeTarget.findMany({
        where: {
          organizationId,

          isCloudSentinel: false,
          userId,
        },
        include: {
          user: { select: { firstName: true, lastName: true } },
        },
        orderBy: [{ isOnline: "desc" }, { updatedAt: "desc" }, { id: "asc" }],
      })
    );

    return toComputeTargetList(targets, userId);
  },
};

const COMPUTE_TARGET_GATEWAY_ID_UNIQUE_INDEX =
  "compute_targets_gateway_id_unique_idx";
const COMPUTE_TARGET_GATEWAY_ID_UNIQUE_TARGETS = new Set([
  COMPUTE_TARGET_GATEWAY_ID_UNIQUE_INDEX,
  "gatewayId",
  "gateway_id",
]);

function isGatewayUniqueConstraintViolation(error: unknown): boolean {
  return matchesPrismaP2002Target(error, isGatewayUniqueConstraintTarget);
}

function isGatewayUniqueConstraintTarget(target: unknown): boolean {
  if (typeof target === "string") {
    return COMPUTE_TARGET_GATEWAY_ID_UNIQUE_TARGETS.has(target);
  }
  if (Array.isArray(target)) {
    return target.some(isGatewayUniqueConstraintTarget);
  }
  return false;
}

async function findOwnedComputeTarget(where: {
  id: string;
  organizationId: string;
  userId: string;
  isCloudSentinel?: false;
}): Promise<ComputeTarget | null> {
  const target = await withDb((db) =>
    db.computeTarget.findFirst({
      where,
      select: COMPUTE_TARGET_RECORD_SELECT,
    })
  );
  return toComputeTarget(target, where.userId);
}

function staleTargetCutoff(): Date {
  return new Date(Date.now() - COMPUTE_TARGET_STALE_MS);
}
