import "server-only";

import { randomBytes } from "node:crypto";
import type { DesktopAuthorizeMintResult } from "@repo/api/src/types/desktop-authorize";
import { isAllowedDesktopLoopbackRedirectUri } from "@repo/api/src/types/desktop-loopback-redirect";
import { Result } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import {
  type DesktopSessionTokens,
  issueDesktopSessionCredentials,
} from "@/app/desktop/session/service";
import { verifyDesktopSessionPop } from "@/lib/auth/desktop-session-pop";
import {
  isSupportedPkceMethod,
  isValidS256CodeChallenge,
  verifyPkceS256,
} from "@/lib/auth/pkce";
import { hashToken } from "@/lib/auth/token-hash";

export const DESKTOP_AUTHORIZATION_CODE_TTL_MS = 60 * 1000;

export type DesktopAuthorizeMintInput = {
  userId: string;
  organizationId: string;
  gatewayId: string;
  gatewayPublicKeyPem: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  redirectUri: string;
  now?: Date;
};

export type DesktopAuthorizeMintError = "invalid_request";

export type DesktopAuthorizeRedeemInput = {
  code: string;
  codeVerifier: string;
  gatewayId: string;
  redirectUri: string;
  request: Request;
  now?: Date;
};

export type DesktopAuthorizeRedeemError = "invalid" | "pop_failed";

function generateAuthorizationCode(): string {
  return randomBytes(32).toString("base64url");
}

export const desktopAuthorizeService = {
  async mint(
    input: DesktopAuthorizeMintInput
  ): Promise<Result<DesktopAuthorizeMintResult, DesktopAuthorizeMintError>> {
    if (
      !(
        isSupportedPkceMethod(input.codeChallengeMethod) &&
        isValidS256CodeChallenge(input.codeChallenge) &&
        isAllowedDesktopLoopbackRedirectUri(input.redirectUri)
      )
    ) {
      return Result.err("invalid_request");
    }

    const now = input.now ?? new Date();
    const code = generateAuthorizationCode();
    const expiresAt = new Date(
      now.getTime() + DESKTOP_AUTHORIZATION_CODE_TTL_MS
    );

    await withDb.tx(async (tx) => {
      await tx.desktopAuthorizationCode.deleteMany({
        where: { expiresAt: { lte: now } },
      });
      await tx.desktopAuthorizationCode.create({
        data: {
          codeHash: hashToken(code),
          userId: input.userId,
          organizationId: input.organizationId,
          gatewayId: input.gatewayId,
          boundPublicKey: input.gatewayPublicKeyPem,
          codeChallenge: input.codeChallenge,
          redirectUri: input.redirectUri,
          expiresAt,
        },
        select: { id: true },
      });
    });

    return Result.ok({ code, expiresAt: expiresAt.toISOString() });
  },

  async redeem(
    input: DesktopAuthorizeRedeemInput
  ): Promise<Result<DesktopSessionTokens, DesktopAuthorizeRedeemError>> {
    const now = input.now ?? new Date();
    const code = await withDb((db) =>
      db.desktopAuthorizationCode.findUnique({
        where: { codeHash: hashToken(input.code) },
        select: AUTHORIZATION_CODE_REDEEM_SELECT,
      })
    );

    if (
      !code ||
      code.redeemedAt ||
      code.expiresAt <= now ||
      code.gatewayId !== input.gatewayId ||
      code.redirectUri !== input.redirectUri ||
      !verifyPkceS256(input.codeVerifier, code.codeChallenge)
    ) {
      return Result.err("invalid");
    }

    const pop = verifyDesktopSessionPop({
      request: input.request,
      boundPublicKeyPem: code.boundPublicKey,
      expectedGatewayId: code.gatewayId,
      now,
    });
    if (!pop.ok) {
      log.warn("desktop_authorize_redeem_pop_rejected", {
        codeId: code.id,
        gatewayId: code.gatewayId,
        reason: pop.reason,
      });
      return Result.err("pop_failed");
    }

    const activeAccount = await withDb((db) =>
      db.user.findFirst({
        where: {
          id: code.userId,
          active: true,
          organizationId: code.organizationId,
          organization: { active: true },
        },
        select: { id: true },
      })
    );
    if (!activeAccount) {
      return Result.err("invalid");
    }

    const tokens = await withDb.tx(async (tx) => {
      const claimed = await tx.desktopAuthorizationCode.updateMany({
        where: { id: code.id, redeemedAt: null, expiresAt: { gt: now } },
        data: { redeemedAt: now },
      });
      if (claimed.count !== 1) {
        return null;
      }
      return await issueDesktopSessionCredentials({
        userId: code.userId,
        organizationId: code.organizationId,
        gatewayId: code.gatewayId,
        boundPublicKey: code.boundPublicKey,
        metadata: {},
        now,
      });
    });

    if (!tokens) {
      return Result.err("invalid");
    }

    return Result.ok(tokens);
  },
};

type AuthorizationCodeRedeemRow = {
  id: string;
  userId: string;
  organizationId: string;
  gatewayId: string;
  boundPublicKey: string;
  codeChallenge: string;
  redirectUri: string;
  expiresAt: Date;
  redeemedAt: Date | null;
};

const AUTHORIZATION_CODE_REDEEM_SELECT = {
  id: true,
  userId: true,
  organizationId: true,
  gatewayId: true,
  boundPublicKey: true,
  codeChallenge: true,
  redirectUri: true,
  expiresAt: true,
  redeemedAt: true,
} as const satisfies Record<keyof AuthorizationCodeRedeemRow, true>;
