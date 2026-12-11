import "server-only";

import { randomBytes, randomUUID } from "node:crypto";
import { DesktopDeviceSessionStatus } from "@repo/api/src/types/onboarding";
import { Result } from "@repo/api/src/types/result";
import { issueDesktopAccessToken } from "@repo/auth/desktop-session-jwt";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { desktopOnboardingAttemptsService } from "@/app/desktop/onboarding-attempt/service";
import { verifyDesktopSessionPop } from "@/lib/auth/desktop-session-pop";
import { hashToken } from "@/lib/auth/token-hash";

export const DESKTOP_REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type DesktopSessionTokens = {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  userId: string;
  organizationId: string;
};

export type DesktopSessionExchangeError =
  | "invalid"
  | "org_required"
  | "pop_failed"
  | "already_used";
export type DesktopSessionRefreshError = "invalid" | "pop_failed";
export type DesktopSessionRevokeError = "pop_failed";

export type DesktopSessionExchangeInput = {
  deviceSessionId: string;
  deviceSessionSecret: string;
  request: Request;
  now?: Date;
};

export type DesktopSessionRefreshInput = {
  refreshToken: string;
  request: Request;
  now?: Date;
};

export type DesktopSessionRevokeInput = {
  refreshToken: string;
  request: Request;
  now?: Date;
};

function generateRefreshToken(): string {
  return randomBytes(32).toString("base64url");
}

async function revokeFamilyAndSession(input: {
  familyId: string;
  sessionId: string;
  now: Date;
}): Promise<void> {
  await withDb.tx(async (tx) => {
    await tx.desktopRefreshToken.updateMany({
      where: { familyId: input.familyId, revokedAt: null },
      data: { revokedAt: input.now },
    });
    await tx.desktopSession.updateMany({
      where: { id: input.sessionId, revokedAt: null },
      data: { revokedAt: input.now },
    });
  });
}

export type DesktopSessionMetadata = Record<string, string>;

export type DesktopSessionIssuanceInput = {
  userId: string;
  organizationId: string;
  gatewayId: string;
  boundPublicKey: string;
  metadata: DesktopSessionMetadata;
  now: Date;
};

export async function issueDesktopSessionCredentials(
  input: DesktopSessionIssuanceInput
): Promise<DesktopSessionTokens> {
  const refreshTokenExpiresAt = new Date(
    input.now.getTime() + DESKTOP_REFRESH_TOKEN_TTL_MS
  );
  const refreshToken = generateRefreshToken();
  const issued = await withDb.tx(async (tx) => {
    const session = await tx.desktopSession.create({
      data: {
        userId: input.userId,
        organizationId: input.organizationId,
        gatewayId: input.gatewayId,
        boundPublicKey: input.boundPublicKey,
        metadata: input.metadata,
        expiresAt: refreshTokenExpiresAt,
        lastUsedAt: input.now,
      },
    });
    const access = await issueDesktopAccessToken({
      userId: input.userId,
      organizationId: input.organizationId,
      sessionId: session.id,
      gatewayId: input.gatewayId,
    });
    await tx.desktopRefreshToken.create({
      data: {
        sessionId: session.id,
        familyId: randomUUID(),
        tokenHash: hashToken(refreshToken),
        expiresAt: refreshTokenExpiresAt,
      },
      select: { id: true },
    });
    return access;
  });
  return {
    accessToken: issued.token,
    accessTokenExpiresAt: issued.expiresAt.toISOString(),
    refreshToken,
    refreshTokenExpiresAt: refreshTokenExpiresAt.toISOString(),
    userId: input.userId,
    organizationId: input.organizationId,
  };
}

export type ActiveDeviceSession = {
  id: string;
  gatewayId: string;
  boundPublicKey: string;
};

export async function findActiveDeviceSession(input: {
  userId: string;
  organizationId: string;
  gatewayId: string;
  now?: Date;
}): Promise<ActiveDeviceSession | null> {
  const now = input.now ?? new Date();
  const session = await withDb((db) =>
    db.desktopSession.findFirst({
      where: {
        userId: input.userId,
        organizationId: input.organizationId,
        gatewayId: input.gatewayId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, gatewayId: true, boundPublicKey: true },
    })
  );
  return session;
}

export const desktopSessionService = {
  async exchange(
    input: DesktopSessionExchangeInput
  ): Promise<Result<DesktopSessionTokens, DesktopSessionExchangeError>> {
    const now = input.now ?? new Date();
    const deviceSession = await withDb((db) =>
      db.desktopOnboardingDeviceSession.findFirst({
        where: {
          id: input.deviceSessionId,
          deviceSessionSecretHash: hashToken(input.deviceSessionSecret),
        },
        select: DEVICE_SESSION_EXCHANGE_SELECT,
      })
    );

    if (
      !deviceSession ||
      deviceSession.status !== DesktopDeviceSessionStatus.Approved ||
      deviceSession.expiresAt <= now
    ) {
      return Result.err("invalid");
    }
    if (!(deviceSession.userId && deviceSession.organizationId)) {
      return Result.err("org_required");
    }
    if (!deviceSession.onboardingAttemptId) {
      return Result.err("invalid");
    }

    const pop = verifyDesktopSessionPop({
      request: input.request,
      boundPublicKeyPem: deviceSession.gatewayPublicKeyPem,
      expectedGatewayId: deviceSession.gatewayId,
      now,
    });
    if (!pop.ok) {
      log.warn("desktop_session_exchange_pop_rejected", {
        deviceSessionId: deviceSession.id,
        gatewayId: deviceSession.gatewayId,
        reason: pop.reason,
      });
      return Result.err("pop_failed");
    }

    const userId = deviceSession.userId;
    const organizationId = deviceSession.organizationId;
    const gatewayId = deviceSession.gatewayId;
    const onboardingAttemptId = deviceSession.onboardingAttemptId;

    const activeAccount = await withDb((db) =>
      db.user.findFirst({
        where: {
          id: userId,
          active: true,
          organizationId,
          organization: { active: true },
        },
        select: { id: true },
      })
    );
    if (!activeAccount) {
      return Result.err("invalid");
    }

    const issuedTokens = await withDb.tx(async () => {
      const consumed = await desktopOnboardingAttemptsService.consume(
        onboardingAttemptId,
        { gatewayId }
      );
      if (!consumed) {
        return null;
      }
      return await issueDesktopSessionCredentials({
        userId,
        organizationId,
        gatewayId,
        boundPublicKey: deviceSession.gatewayPublicKeyPem,
        metadata: {
          machineName: deviceSession.machineName,
          platform: deviceSession.platform,
          desktopVersion: deviceSession.desktopVersion,
        },
        now,
      });
    });

    if (!issuedTokens) {
      return Result.err("already_used");
    }

    return Result.ok(issuedTokens);
  },

  async refresh(
    input: DesktopSessionRefreshInput
  ): Promise<Result<DesktopSessionTokens, DesktopSessionRefreshError>> {
    const now = input.now ?? new Date();
    const current = await withDb((db) =>
      db.desktopRefreshToken.findUnique({
        where: { tokenHash: hashToken(input.refreshToken) },
        include: {
          session: {
            include: {
              user: { select: { active: true, organizationId: true } },
              organization: { select: { active: true } },
            },
          },
        },
      })
    );
    if (!current) {
      return Result.err("invalid");
    }

    if (current.revokedAt || current.replacedByTokenId) {
      await revokeFamilyAndSession({
        familyId: current.familyId,
        sessionId: current.sessionId,
        now,
      });
      log.warn("desktop_session_refresh_reuse_detected", {
        sessionId: current.sessionId,
        familyId: current.familyId,
      });
      return Result.err("invalid");
    }
    if (current.expiresAt <= now) {
      return Result.err("invalid");
    }

    const session = current.session;
    if (session.revokedAt || session.expiresAt <= now) {
      return Result.err("invalid");
    }
    if (
      !(session.user.active && session.organization.active) ||
      session.user.organizationId !== session.organizationId
    ) {
      return Result.err("invalid");
    }

    const pop = verifyDesktopSessionPop({
      request: input.request,
      boundPublicKeyPem: session.boundPublicKey,
      expectedGatewayId: session.gatewayId,
      now,
    });
    if (!pop.ok) {
      log.warn("desktop_session_refresh_pop_rejected", {
        sessionId: session.id,
        gatewayId: session.gatewayId,
        reason: pop.reason,
      });
      return Result.err("pop_failed");
    }

    const refreshTokenExpiresAt = new Date(
      now.getTime() + DESKTOP_REFRESH_TOKEN_TTL_MS
    );
    const nextRefreshToken = generateRefreshToken();
    const gatewayId = session.gatewayId;

    const rotated = await withDb.tx(async (tx) => {
      const claimed = await tx.desktopRefreshToken.updateMany({
        where: { id: current.id, revokedAt: null },
        data: { revokedAt: now, lastUsedAt: now },
      });
      if (claimed.count !== 1) {
        await revokeFamilyAndSession({
          familyId: current.familyId,
          sessionId: current.sessionId,
          now,
        });
        return null;
      }
      const created = await tx.desktopRefreshToken.create({
        data: {
          sessionId: current.sessionId,
          familyId: current.familyId,
          tokenHash: hashToken(nextRefreshToken),
          expiresAt: refreshTokenExpiresAt,
          rotatedFromTokenId: current.id,
        },
        select: { id: true },
      });
      await tx.desktopRefreshToken.update({
        where: { id: current.id },
        data: { replacedByTokenId: created.id },
        select: { id: true },
      });
      await tx.desktopSession.update({
        where: { id: current.sessionId },
        data: { expiresAt: refreshTokenExpiresAt, lastUsedAt: now },
        select: { id: true },
      });
      return issueDesktopAccessToken({
        userId: session.userId,
        organizationId: session.organizationId,
        sessionId: session.id,
        gatewayId,
      });
    });

    if (!rotated) {
      return Result.err("invalid");
    }

    return Result.ok({
      accessToken: rotated.token,
      accessTokenExpiresAt: rotated.expiresAt.toISOString(),
      refreshToken: nextRefreshToken,
      refreshTokenExpiresAt: refreshTokenExpiresAt.toISOString(),
      userId: session.userId,
      organizationId: session.organizationId,
    });
  },

  async revoke(
    input: DesktopSessionRevokeInput
  ): Promise<Result<true, DesktopSessionRevokeError>> {
    const now = input.now ?? new Date();
    const current = await withDb((db) =>
      db.desktopRefreshToken.findUnique({
        where: { tokenHash: hashToken(input.refreshToken) },
        include: { session: true },
      })
    );
    if (!current) {
      return Result.ok(true);
    }

    const session = current.session;
    const pop = verifyDesktopSessionPop({
      request: input.request,
      boundPublicKeyPem: session.boundPublicKey,
      expectedGatewayId: session.gatewayId,
      now,
    });
    if (!pop.ok) {
      return Result.err("pop_failed");
    }

    await withDb.tx(async (tx) => {
      await tx.desktopRefreshToken.updateMany({
        where: { sessionId: session.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.desktopSession.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: now },
      });
    });

    return Result.ok(true);
  },
};

type DeviceSessionExchangeRow = {
  id: string;
  status: string;
  expiresAt: Date;
  userId: string | null;
  organizationId: string | null;
  onboardingAttemptId: string | null;
  gatewayId: string;
  gatewayPublicKeyPem: string;
  machineName: string;
  platform: string;
  desktopVersion: string;
};

const DEVICE_SESSION_EXCHANGE_SELECT = {
  id: true,
  status: true,
  expiresAt: true,
  userId: true,
  organizationId: true,
  onboardingAttemptId: true,
  gatewayId: true,
  gatewayPublicKeyPem: true,
  machineName: true,
  platform: true,
  desktopVersion: true,
} as const satisfies Record<keyof DeviceSessionExchangeRow, true>;
