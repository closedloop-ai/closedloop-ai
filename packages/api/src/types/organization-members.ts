import { OrganizationRole } from "./organization-role.ts";

/**
 * @file organization-members.ts
 * @description The wire contract of the Settings Members panel (ISS-9083):
 * organization memberships and pending invitations as this API reports them,
 * plus the codes it answers a failed one with.
 *
 * Members-specific by decision, not by omission. ISS-8378 handed the question
 * of a generic `SettingsDomainState<TData>` forward, and one consumer is not
 * enough to shape a generic envelope — the second Settings panel is what will
 * decide whether these shapes generalise or fork.
 *
 * FOUR PROVIDER FACTS THESE SHAPES DELIBERATELY DO NOT PAPER OVER. Each one
 * is a place where a tidier type would report something Clerk never said:
 *
 * 1. `role` is an OPEN string. `OrganizationMembershipRole` is
 *    `OrganizationCustomRoleKey`, so an instance can carry roles this product
 *    has never heard of. A read passes the value through verbatim and keeps the
 *    row; {@link isOrganizationRole} is how a consumer asks whether it is one of
 *    ours. Coercing an unknown role to Member would report a permission level
 *    the provider did not grant, and dropping the row would hide a member.
 * 2. `status` is OPTIONAL on the provider's invitation, so it is optional here.
 *    A list filtered to pending is not licence to stamp the field — a fabricated
 *    `"pending"` is indistinguishable from a measured one.
 * 3. `userId` and the identity fields are NULLABLE, because the provider's
 *    `publicUserData` is. See {@link OrganizationMemberSummary.userId}.
 * 4. TIMESTAMPS are NULLABLE. Clerk emits epoch milliseconds and the mappers
 *    convert at the boundary, so no consumer has to know the provider's units —
 *    but a value that is not a representable instant has no ISO spelling, and
 *    the row reports `null` there rather than a 1970 timestamp. See
 *    {@link OrganizationMemberSummary.createdAt}.
 */

export type OrganizationMemberSummary = {
  userId: string | null;
  identifier: string | null;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string | null;
  role: string;
  createdAt: string | null;
};

export type OrganizationMembersPage = {
  members: OrganizationMemberSummary[];
  total: number;
  hasMore: boolean;
  source?: OrganizationMembersSource;
};

export type PendingInvitationSummary = {
  invitationId: string;
  emailAddress: string;
  role: string;
  status?: string;
  createdAt: string | null;
  updatedAt: string | null;
  expiresAt: string | null;
};

export type PendingInvitationsPage = {
  invitations: PendingInvitationSummary[];
  total: number;
  hasMore: boolean;
};

export type ResendInvitationResponse = {
  invitation: PendingInvitationSummary;
  revokedInvitationId: string;
};

export type ChangeMemberRoleResponse = {
  member: OrganizationMemberSummary;
};

export type RemoveMemberResponse = {
  removed: true;
  userId: string;
};

export const OrganizationMembersErrorCode = {
  ProviderUnavailable: "provider_unavailable",
} as const;

export type OrganizationMembersErrorCode =
  (typeof OrganizationMembersErrorCode)[keyof typeof OrganizationMembersErrorCode];

export const ORGANIZATION_MEMBERS_PAGE_LIMIT_DEFAULT = 50;

export const ORGANIZATION_MEMBERS_PAGE_LIMIT_MAX = 100;

export const ORGANIZATION_MEMBERS_OFFSET_MAX = 10_000;

const ORGANIZATION_ROLES: ReadonlySet<string> = new Set<string>(
  Object.values(OrganizationRole)
);

export function isOrganizationRole(value: string): value is OrganizationRole {
  return ORGANIZATION_ROLES.has(value);
}

export const OrganizationMembersSource = {
  Clerk: "clerk",
  Seeded: "seeded",
} as const;

export type OrganizationMembersSource =
  (typeof OrganizationMembersSource)[keyof typeof OrganizationMembersSource];
