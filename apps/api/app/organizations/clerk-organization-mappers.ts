import "server-only";

import type {
  OrganizationMemberSummary,
  PendingInvitationSummary,
} from "@repo/api/src/types/organization-members";
import type {
  ClerkOrganizationInvitation,
  ClerkOrganizationMembership,
} from "@/lib/auth/clerk-service";

export function clerkEpochToIso(epochMilliseconds: number): string | null {
  if (!Number.isFinite(epochMilliseconds)) {
    return null;
  }

  const date = new Date(epochMilliseconds);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return date.toISOString();
}

export function toOrganizationMemberSummary(
  membership: ClerkOrganizationMembership
): OrganizationMemberSummary {
  return {
    userId: membership.userId,
    identifier: membership.identifier,
    firstName: membership.firstName,
    lastName: membership.lastName,
    imageUrl: membership.imageUrl,
    role: membership.role,
    createdAt: clerkEpochToIso(membership.createdAt),
  };
}

/**
 * One Clerk invitation as the invitation list reports it.
 *
 * `status` is spread conditionally, so an invitation the provider reported no
 * status for carries no `status` key. The list is filtered to pending, and that
 * filter is NOT licence to stamp the field: a fabricated `"pending"` is
 * indistinguishable from a measured one.
 */
export function toPendingInvitationSummary(
  invitation: ClerkOrganizationInvitation
): PendingInvitationSummary {
  return {
    invitationId: invitation.id,
    emailAddress: invitation.emailAddress,
    role: invitation.role,
    ...(invitation.status !== undefined && { status: invitation.status }),
    createdAt: clerkEpochToIso(invitation.createdAt),
    updatedAt: clerkEpochToIso(invitation.updatedAt),
    expiresAt: clerkEpochToIso(invitation.expiresAt),
  };
}
