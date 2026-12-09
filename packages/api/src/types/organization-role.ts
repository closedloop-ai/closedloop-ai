import { OrgInviteRole } from "./onboarding.ts";
import { OrgAdminRole } from "./org-admin-role.ts";

export const OrganizationRole = {
  Member: OrgInviteRole.Member,
  Admin: OrgAdminRole.Admin,
  Owner: OrgAdminRole.Owner,
} as const;

export type OrganizationRole =
  (typeof OrganizationRole)[keyof typeof OrganizationRole];
