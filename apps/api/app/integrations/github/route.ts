import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type {
  DisconnectGitHubResponse,
  GitHubIntegrationStatus,
} from "@repo/api/src/types/github";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  recordNoOpUnlessRecorded,
  recordOrganizationWrite,
} from "@/lib/organization-write-receipt";
import { successResponse } from "@/lib/route-utils";
import { githubService } from "./service";

export const GET = withAnyAuth<GitHubIntegrationStatus, "/integrations/github">(
  async ({ user }) => {
    const result = await githubService.getIntegrationStatus(
      user.organizationId,
      user.id
    );
    return successResponse(result);
  }
);

export const DELETE = withAnyAuth<
  DisconnectGitHubResponse,
  "/integrations/github"
>(
  withOperationReceipts(
    OperationKind.OrganizationWrite,
    async ({ user }, _request, _params, receipts) => {
      await githubService.disconnectInstallation(
        user.organizationId,
        recordOrganizationWrite(receipts)
      );
      await recordNoOpUnlessRecorded(receipts);
      return successResponse(
        withOperationReceipt({ disconnected: true }, receipts)
      );
    }
  ),
  { requiredScopes: ["delete"] }
);
