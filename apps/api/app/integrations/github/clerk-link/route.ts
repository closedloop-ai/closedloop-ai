import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { GitHubClerkLinkSyncResponse } from "@repo/api/src/types/github";
import { GITHUB_CLERK_RELINK_ATTEMPTED_PARAM } from "@repo/api/src/types/github-clerk-link";
import { waitUntil } from "@vercel/functions";
import { syncClerkLinkedIdentity } from "@/app/integrations/github/clerk-link-service";
import { runPostConnectObservedSync } from "@/app/integrations/github/post-connect-sync-service";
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

export const maxDuration = 300;

export const POST = withAnyAuth<
  GitHubClerkLinkSyncResponse,
  "/integrations/github/clerk-link"
>(
  withOperationReceipts(
    OperationKind.OrganizationWrite,
    async ({ user }, request, _params, receipts) => {
      const result = await syncClerkLinkedIdentity({
        organizationId: user.organizationId,
        userId: user.id,
        relinkAttempted: new URL(request.url).searchParams.has(
          GITHUB_CLERK_RELINK_ATTEMPTED_PARAM
        ),
        recordRegistryWrite: recordOrganizationWrite(receipts),
      });
      if (result.linked) {
        await recordNoOpUnlessRecorded(receipts);
        waitUntil(
          runPostConnectObservedSync({ organizationId: user.organizationId })
        );
      }
      return successResponse(withOperationReceipt(result, receipts));
    }
  )
);
