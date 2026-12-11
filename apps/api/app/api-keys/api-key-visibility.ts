import {
  isOrgAdminRole,
  OrgAdminRole,
} from "@repo/api/src/types/org-admin-role";

export const ApiKeyVisibility = {
  Organization: "organization",
  Own: "own",
} as const;
export type ApiKeyVisibility =
  (typeof ApiKeyVisibility)[keyof typeof ApiKeyVisibility];

const API_KEY_VISIBILITY_BY_ORG_ADMIN_ROLE: Record<
  OrgAdminRole,
  ApiKeyVisibility
> = {
  [OrgAdminRole.Admin]: ApiKeyVisibility.Organization,
  [OrgAdminRole.Owner]: ApiKeyVisibility.Organization,
};

export function apiKeyVisibilityForOrgRole(
  orgRole: string | undefined
): ApiKeyVisibility {
  if (orgRole === undefined || !isOrgAdminRole(orgRole)) {
    return ApiKeyVisibility.Own;
  }
  return API_KEY_VISIBILITY_BY_ORG_ADMIN_ROLE[orgRole];
}
