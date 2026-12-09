import type { SessionFrustrationSettingResponse } from "@repo/api/src/types/settings";
import { SettingsCommandCapability } from "@repo/api/src/types/settings-command";
import { SettingsDomainId } from "@repo/api/src/types/settings-domain";
import { z } from "zod";
import {
  getSettingsCommandDecision,
  settingsCommandDenialReason,
  settingsCommandDenialResponse,
} from "@/lib/auth/settings-command";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { withAuth } from "@/lib/auth/with-auth";
import {
  OrgAdminGate,
  reportOrgAdminDenial,
} from "@/lib/observability/admin-denial-telemetry";
import { errorResponse, parseBody, successResponse } from "@/lib/route-utils";
import { frustrationSettingService } from "../frustration-setting-service";

const frustrationSettingValidator = z.object({
  calculateSessionFrustration: z.boolean(),
});

export const GET = withAnyAuth<
  SessionFrustrationSettingResponse,
  "/settings/frustration"
>(async ({ user }) => {
  try {
    const calculateSessionFrustration =
      await frustrationSettingService.isFrustrationEnabled(user.organizationId);
    return successResponse({ calculateSessionFrustration });
  } catch (error) {
    return errorResponse("Failed to fetch frustration setting", error);
  }
});

export const PUT = withAuth<
  SessionFrustrationSettingResponse,
  "/settings/frustration"
>(async ({ user, clerkOrgId, clerkUserId }, request) => {
  try {
    const decision = await getSettingsCommandDecision({
      clerkOrgId,
      clerkUserId,
      domain: SettingsDomainId.Sync,
      capability: SettingsCommandCapability.Admin,
    });
    if (!decision.allowed) {
      reportOrgAdminDenial({
        clerkOrgId,
        clerkUserId,
        gate: OrgAdminGate.FrustrationSetting,
        reason: settingsCommandDenialReason(decision.code),
      });
      return settingsCommandDenialResponse(decision.code);
    }

    const { body, errorResponse: parseError } = await parseBody(
      request,
      frustrationSettingValidator
    );
    if (parseError || !body) {
      return parseError;
    }

    await frustrationSettingService.setFrustrationEnabled(
      user.organizationId,
      body.calculateSessionFrustration
    );
    return successResponse({
      calculateSessionFrustration: body.calculateSessionFrustration,
    });
  } catch (error) {
    return errorResponse("Failed to set frustration setting", error);
  }
});
