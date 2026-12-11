"use client";

import { useOrganization as useOrganizationRecord } from "@repo/app/organizations/hooks/use-organizations";
import { useCurrentUser } from "@repo/app/users/hooks/use-users";

export function useActiveOrganizationRecordName(
  clerkOrganizationId: string | null
): string | null {
  const currentUser = useCurrentUser({
    enabled: clerkOrganizationId !== null,
  });
  const organizationId = currentUser.data?.organizationId ?? "";
  const { data: organization } = useOrganizationRecord(organizationId, {
    enabled: clerkOrganizationId !== null && organizationId !== "",
  });
  if (!organization || organization.clerkId !== clerkOrganizationId) {
    return null;
  }
  return organization.name;
}
