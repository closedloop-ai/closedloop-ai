import { SettingsDomainFailureReason } from "@repo/api/src/types/settings-domain";
import type { SettingsViewModel } from "@repo/api/src/types/settings-view-model";
import { SettingsViewModelStatus } from "@repo/api/src/types/settings-view-model";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  errorResponse,
  serviceUnavailableResponse,
  successResponse,
} from "@/lib/route-utils";
import { buildSettingsViewModel } from "./settings-view-model-service";

export const GET = withAnyAuth<SettingsViewModel, "/settings/view-model">(
  async ({ clerkOrgId, clerkUserId, orgRole }) => {
    try {
      const viewModel = await buildSettingsViewModel({
        clerkOrgId,
        clerkUserId,
        sessionRole: orgRole,
      });
      if (viewModel.status === SettingsViewModelStatus.Error) {
        return serviceUnavailableResponse(
          "Could not read the actor's organization membership",
          { code: SettingsDomainFailureReason.RoleUnresolved }
        );
      }
      return successResponse(viewModel);
    } catch (error) {
      return errorResponse("Failed to build the Settings view model", error);
    }
  }
);
