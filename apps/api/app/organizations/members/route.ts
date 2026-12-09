import type { OrganizationMembersPage } from "@repo/api/src/types/organization-members";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { parseQueryParams, successResponse } from "@/lib/route-utils";
import { clerkFailureResponse } from "../clerk-error-mapping";
import { organizationListQueryValidator } from "../validators";
import { organizationMembersService } from "./service";

export const GET = withAnyAuth<
  OrganizationMembersPage,
  "/organizations/members"
>(async ({ clerkOrgId }, request) => {
  const { params, errorResponse: parseError } = parseQueryParams(
    request,
    organizationListQueryValidator
  );
  if (parseError) {
    return parseError;
  }

  const result = await organizationMembersService.listMembers({
    clerkOrgId,
    limit: params.limit,
    offset: params.offset,
  });

  if (!result.ok) {
    return clerkFailureResponse(result.error, {
      entity: "Organization",
      message: "Failed to list organization members",
    });
  }

  return successResponse(result.value);
});
