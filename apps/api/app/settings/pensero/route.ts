import type {
  PenseroCredentialInfoResponse,
  RemovePenseroCredentialResponse,
  SetPenseroCredentialRequest,
} from "@repo/api/src/types/pensero-integration";
import { PenseroRouteErrorCode } from "@repo/api/src/types/pensero-integration";
import { SettingsCommandCapability } from "@repo/api/src/types/settings-command";
import { SettingsDomainId } from "@repo/api/src/types/settings-domain";
import { requireSettingsCommand } from "@/lib/auth/settings-command";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { withAuth } from "@/lib/auth/with-auth";
import {
  deleteResponse,
  errorResponse,
  forbiddenResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import {
  type PenseroCredentialInfo,
  penseroIntegrationService,
} from "../pensero-integration-service";
import { isPenseroIntegrationRolloutEnabled } from "./pensero-rollout-feature";
import { setPenseroCredentialValidator } from "./validators";

function toResponse(
  info: PenseroCredentialInfo
): PenseroCredentialInfoResponse {
  return {
    isSet: info.isSet,
    lastFour: info.lastFour,
    baseUrl: info.baseUrl,
    teamIdentifiers: info.teamIdentifiers,
    setAt: info.setAt ? info.setAt.toISOString() : null,
  };
}

export const GET = withAnyAuth<
  PenseroCredentialInfoResponse,
  "/settings/pensero"
>(async ({ user }) => {
  try {
    const info = await penseroIntegrationService.getOrgCredentialInfo(
      user.organizationId
    );
    return successResponse(toResponse(info));
  } catch (error) {
    return errorResponse("Failed to fetch Pensero credential info", error);
  }
});

export const PUT = withAuth<PenseroCredentialInfoResponse, "/settings/pensero">(
  async ({ user, clerkOrgId, clerkUserId }, request) => {
    try {
      const denial = await requireSettingsCommand({
        clerkOrgId,
        clerkUserId,
        domain: SettingsDomainId.Connections,
        capability: SettingsCommandCapability.Admin,
      });
      if (denial) {
        return denial;
      }

      if (
        !(await isPenseroIntegrationRolloutEnabled({
          clerkUserId,
          userId: user.id,
        }))
      ) {
        return forbiddenResponse({
          code: PenseroRouteErrorCode.RolloutDisabled,
        });
      }

      const { body, errorResponse: parseFailure } = await parseBody(
        request,
        setPenseroCredentialValidator
      );
      if (parseFailure) {
        return parseFailure;
      }

      const credential: SetPenseroCredentialRequest = {
        token: body.token,
        baseUrl: body.baseUrl,
        teamIdentifiers: body.teamIdentifiers,
      };

      const info = await penseroIntegrationService.setOrgCredential(
        user.organizationId,
        credential
      );

      return successResponse(toResponse(info));
    } catch (error) {
      return errorResponse("Failed to save Pensero credential", error);
    }
  }
);

export const DELETE = withAuth<
  RemovePenseroCredentialResponse,
  "/settings/pensero"
>(async ({ user, clerkOrgId, clerkUserId }) => {
  try {
    const denial = await requireSettingsCommand({
      clerkOrgId,
      clerkUserId,
      domain: SettingsDomainId.Connections,
      capability: SettingsCommandCapability.Admin,
    });
    if (denial) {
      return denial;
    }

    await penseroIntegrationService.removeOrgCredential(user.organizationId);
    return deleteResponse();
  } catch (error) {
    return errorResponse("Failed to remove Pensero credential", error);
  }
});
