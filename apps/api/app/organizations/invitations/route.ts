import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { InviteMembersResponse } from "@repo/api/src/types/onboarding";
import type { PendingInvitationsPage } from "@repo/api/src/types/organization-members";
import { SettingsCommandCapability } from "@repo/api/src/types/settings-command";
import { SettingsDomainId } from "@repo/api/src/types/settings-domain";
import { requireSettingsCommand } from "@/lib/auth/settings-command";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  errorResponse,
  notFoundResponse,
  parseBody,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { clerkFailureResponse } from "../clerk-error-mapping";
import { organizationsService } from "../service";
import {
  inviteMembersValidator,
  organizationListQueryValidator,
} from "../validators";
import { invitationAdminService } from "./invitation-admin-service";
import { recordInvitationReceipt } from "./invitation-receipt";
import { invitationsService } from "./service";

export const GET = withAnyAuth<
  PendingInvitationsPage,
  "/organizations/invitations"
>(async ({ clerkOrgId }, request) => {
  const { params, errorResponse: parseError } = parseQueryParams(
    request,
    organizationListQueryValidator
  );
  if (parseError) {
    return parseError;
  }

  const result = await invitationAdminService.listPendingInvitations({
    clerkOrgId,
    limit: params.limit,
    offset: params.offset,
  });

  if (!result.ok) {
    return clerkFailureResponse(result.error, {
      entity: "Organization",
      message: "Failed to list organization invitations",
    });
  }

  return successResponse(result.value);
});

export const POST = withAnyAuth<
  InviteMembersResponse,
  "/organizations/invitations"
>(
  withOperationReceipts(
    OperationKind.OrganizationWrite,
    async ({ clerkOrgId, user }, request, _params, receipts) => {
      try {
        const { body, errorResponse: parseError } = await parseBody(
          request,
          inviteMembersValidator
        );
        if (parseError || !body) {
          return parseError;
        }

        const organization = await organizationsService.findById(
          user.organizationId
        );
        if (!organization) {
          return notFoundResponse("Organization");
        }

        const denial = await requireSettingsCommand({
          clerkOrgId,
          clerkUserId: user.clerkId,
          domain: SettingsDomainId.Members,
          capability: SettingsCommandCapability.Admin,
        });
        if (denial) {
          return denial;
        }

        const response = await invitationsService.inviteMembers({
          organizationId: user.organizationId,
          clerkOrgId,
          inviterClerkUserId: user.clerkId,
          inviterUserId: user.id,
          emailAddresses: body.emailAddresses,
          role: body.role,
        });
        await recordInvitationReceipt(response, receipts);

        return successResponse(withOperationReceipt(response, receipts));
      } catch (error) {
        return errorResponse("Failed to send invitations", error);
      }
    }
  )
);
