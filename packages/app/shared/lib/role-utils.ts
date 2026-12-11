import {
  isOrgAdminRole,
  OrgAdminRole,
} from "@repo/api/src/types/org-admin-role";

export function isAdminRole(role: string | undefined): boolean {
  return !!role && isOrgAdminRole(role);
}

type ClerkRoleCheck = (params: { role: string }) => boolean;

export function hasAdminRole(has: ClerkRoleCheck): boolean {
  return Object.values(OrgAdminRole).some((role) => has({ role }));
}
