export const OrgAdminRole = {
  Admin: "org:admin",
  Owner: "org:owner",
} as const;
export type OrgAdminRole = (typeof OrgAdminRole)[keyof typeof OrgAdminRole];

const ORG_ADMIN_ROLES: ReadonlySet<string> = new Set<string>(
  Object.values(OrgAdminRole)
);

export function isOrgAdminRole(role: string): role is OrgAdminRole {
  return ORG_ADMIN_ROLES.has(role);
}
