import {
  getInitials,
  getUserDisplayName,
  getUserInitials,
} from "@repo/app/shared/lib/user-utils";
import type { useUser } from "@repo/auth/client";

export type ClerkUser = NonNullable<ReturnType<typeof useUser>["user"]>;
export type ClerkExternalAccount = ClerkUser["externalAccounts"][number];

export type ProfileIdentity = {
  displayName: string;
  initials: string;
  imageUrl: string | null;
  primaryEmail: string | null;
  passwordEnabled: boolean;
  deleteSelfEnabled: boolean;
};

export function profileIdentityFromUser(user: ClerkUser): ProfileIdentity {
  const primaryEmail = user.primaryEmailAddress?.emailAddress ?? null;
  const displayName = getUserDisplayName({
    firstName: user.firstName,
    lastName: user.lastName,
    email: primaryEmail ?? undefined,
  });

  return {
    displayName,
    initials:
      getUserInitials(user.firstName, user.lastName) ||
      getInitials(displayName),
    imageUrl: user.imageUrl || null,
    primaryEmail,
    passwordEnabled: user.passwordEnabled,
    deleteSelfEnabled: user.deleteSelfEnabled,
  };
}
