import { randomBytes } from "node:crypto";
import {
  DesktopProvisioningAttemptStatus,
  type DesktopProvisioningAttemptStatusResponse,
  type DesktopProvisioningReadinessResponse,
  DesktopProvisioningReadinessStatus,
} from "@repo/api/src/types/electron";
import { ApiKeySource, Prisma, withDb } from "@repo/database";
import { usableApiKeyWhere } from "@/lib/auth/usable-api-key-where";

export const DESKTOP_ONBOARDING_ATTEMPT_TTL_MS = 60 * 60 * 1000;

export type DesktopOnboardingAttemptRecord = {
  attemptId: string;
  userId: string;
  organizationId: string;
  webAppOrigin: string;
  expiresAt: Date;
  consumedAt: Date | null;
  flowType?: string | null;
  computeTargetId?: string | null;
  gatewayId?: string | null;
};

type CreateDesktopOnboardingAttemptInput = {
  userId: string;
  organizationId: string;
  webAppOrigin: string;
  flowType?: "installer_handoff" | "desktop_first_connect";
  gatewayId?: string;
};

type ReadyDesktopTarget = {
  computeTargetId: string;
  gatewayId: string;
};

function createAttemptId(): string {
  return randomBytes(32).toString("base64url");
}

/** Record which shared target the attempt's own authenticated gateway reached. */
export async function recordOnboardingGatewayTarget(input: {
  organizationId: string;
  userId: string;
  gatewayId: string;
  computeTargetId: string;
  now: Date;
  previousSharedTargetId?: string;
}): Promise<void> {
  await withDb((db) =>
    db.desktopOnboardingAttempt.updateMany({
      where: {
        organizationId: input.organizationId,
        userId: input.userId,
        gatewayId: input.gatewayId,
        consumedAt: { not: null },
        expiresAt: { gt: input.now },
        computeTargetId: input.previousSharedTargetId ?? null,
      },
      data: { computeTargetId: input.computeTargetId },
    })
  );
}

function findReadyDesktopTarget(input: {
  organizationId: string;
  userId: string;
  gatewayId?: string;
  onboardingAttemptId?: string;
}): Promise<ReadyDesktopTarget | null> {
  return withDb(async (db) => {
    const managedKeys = await db.apiKey.findMany({
      where: {
        organizationId: input.organizationId,
        userId: input.userId,
        ...(input.gatewayId
          ? { gatewayId: input.gatewayId }
          : { gatewayId: { not: null } }),
        source: ApiKeySource.DESKTOP_MANAGED,
        boundPublicKey: { not: null },

        ...usableApiKeyWhere(),
      },
      select: { gatewayId: true },
    });

    const protectedGatewayIds = managedKeys.flatMap((key) =>
      key.gatewayId ? [key.gatewayId] : []
    );
    if (protectedGatewayIds.length === 0) {
      return null;
    }

    const readyTarget = await db.computeTarget.findFirst({
      where: {
        organizationId: input.organizationId,
        userId: input.userId,
        gatewayId: { in: protectedGatewayIds },
        isOnline: true,
      },
      select: { id: true, gatewayId: true },
    });

    if (readyTarget?.gatewayId) {
      return {
        computeTargetId: readyTarget.id,
        gatewayId: readyTarget.gatewayId,
      };
    }

    const [sharedTarget] = await db.$queryRaw<ReadyDesktopTarget[]>`
      SELECT target.id AS "computeTargetId", attempt.gateway_id AS "gatewayId"
      FROM desktop_onboarding_attempts attempt
      JOIN compute_targets target ON target.id = attempt.compute_target_id
      WHERE attempt.organization_id = ${input.organizationId}::uuid
        AND attempt.user_id = ${input.userId}::uuid
        AND attempt.gateway_id IN (${Prisma.join(protectedGatewayIds)})
        AND attempt.consumed_at IS NOT NULL
        AND attempt.expires_at > NOW()
        ${input.onboardingAttemptId ? Prisma.sql`AND attempt.attempt_id = ${input.onboardingAttemptId}` : Prisma.empty}
        AND target.organization_id = attempt.organization_id
        AND target.user_id = attempt.user_id
        AND target.is_online
        AND NOT target.is_cloud_sentinel
        AND NOT EXISTS (
          SELECT 1
          FROM compute_targets bound
          WHERE bound.gateway_id = attempt.gateway_id
            AND bound.organization_id = attempt.organization_id
            AND bound.user_id = attempt.user_id
            AND NOT bound.is_cloud_sentinel
        )
      ORDER BY attempt.consumed_at DESC, attempt.attempt_id
      LIMIT 1
    `;
    return sharedTarget ?? null;
  });
}

export const desktopOnboardingAttemptsService = {
  async create(
    input: CreateDesktopOnboardingAttemptInput
  ): Promise<{ onboardingAttemptId: string; expiresAt: Date }> {
    const onboardingAttemptId = createAttemptId();
    const expiresAt = new Date(Date.now() + DESKTOP_ONBOARDING_ATTEMPT_TTL_MS);

    await withDb((db) =>
      db.desktopOnboardingAttempt.create({
        data: {
          attemptId: onboardingAttemptId,
          userId: input.userId,
          organizationId: input.organizationId,
          webAppOrigin: input.webAppOrigin,
          expiresAt,
          consumedAt: null,
          flowType: input.flowType ?? null,
          gatewayId: input.gatewayId ?? null,
        },
        select: { attemptId: true },
      })
    );

    return { onboardingAttemptId, expiresAt };
  },

  get(
    onboardingAttemptId: string
  ): Promise<DesktopOnboardingAttemptRecord | null> {
    return withDb((db) =>
      db.desktopOnboardingAttempt.findUnique({
        where: { attemptId: onboardingAttemptId },
      })
    );
  },

  async consume(
    onboardingAttemptId: string,
    options?: { gatewayId?: string }
  ): Promise<boolean> {
    const now = new Date();
    const { count } = await withDb((db) =>
      db.desktopOnboardingAttempt.updateMany({
        where: {
          attemptId: onboardingAttemptId,
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: {
          consumedAt: now,
          ...(options?.gatewayId ? { gatewayId: options.gatewayId } : {}),
        },
      })
    );

    return count === 1;
  },

  async getStatus(
    onboardingAttemptId: string,
    organizationId: string,
    userId: string
  ): Promise<DesktopProvisioningAttemptStatusResponse | null> {
    const attempt = await withDb((db) =>
      db.desktopOnboardingAttempt.findFirst({
        where: {
          attemptId: onboardingAttemptId,
          organizationId,
          userId,
        },
        select: ATTEMPT_STATUS_SELECT,
      })
    );
    if (!attempt) {
      return null;
    }

    const now = new Date();
    const base = {
      onboardingAttemptId: attempt.attemptId,
      expiresAt: attempt.expiresAt.toISOString(),
      ...(attempt.gatewayId ? { gatewayId: attempt.gatewayId } : {}),
      ...(attempt.computeTargetId
        ? { computeTargetId: attempt.computeTargetId }
        : {}),
    };
    if (!(attempt.consumedAt && attempt.gatewayId)) {
      if (attempt.expiresAt <= now) {
        return { ...base, status: DesktopProvisioningAttemptStatus.Expired };
      }
      return { ...base, status: DesktopProvisioningAttemptStatus.Pending };
    }

    const readyTarget = await findReadyDesktopTarget({
      organizationId,
      userId,
      gatewayId: attempt.gatewayId,
      onboardingAttemptId: attempt.attemptId,
    });

    if (readyTarget) {
      return {
        ...base,
        status: DesktopProvisioningAttemptStatus.Complete,
        computeTargetId: readyTarget.computeTargetId,
      };
    }

    if (attempt.expiresAt <= new Date()) {
      return { ...base, status: DesktopProvisioningAttemptStatus.Expired };
    }

    return { ...base, status: DesktopProvisioningAttemptStatus.Claimed };
  },

  async getReadiness(
    organizationId: string,
    userId: string
  ): Promise<DesktopProvisioningReadinessResponse> {
    const readyTarget = await findReadyDesktopTarget({
      organizationId,
      userId,
    });
    if (!readyTarget) {
      return { status: DesktopProvisioningReadinessStatus.Incomplete };
    }

    return {
      status: DesktopProvisioningReadinessStatus.Complete,
      gatewayId: readyTarget.gatewayId,
      computeTargetId: readyTarget.computeTargetId,
    };
  },
};

type AttemptStatusRow = {
  attemptId: string;
  expiresAt: Date;
  consumedAt: Date | null;
  computeTargetId: string | null;
  gatewayId: string | null;
};

const ATTEMPT_STATUS_SELECT = {
  attemptId: true,
  expiresAt: true,
  consumedAt: true,
  computeTargetId: true,
  gatewayId: true,
} as const satisfies Record<keyof AttemptStatusRow, true>;
